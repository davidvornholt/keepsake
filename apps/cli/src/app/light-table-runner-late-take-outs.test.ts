import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  spyOn,
} from 'bun:test';
import { join } from 'node:path';
import { BunServices } from '@effect/platform-bun';
import { ConfigProvider, Duration, Effect } from 'effect';
import { takenOut } from '../features/light-table/mark-answers.ts';
import { withChoice } from '../shared/lock.ts';
import { shootFiles } from '../shared/store.ts';
import { choose, inImmich, publishLisbon, settled } from './choice-fixtures.ts';
import { fake, setUp, shootFile, tearDown } from './command-fixtures.ts';
import { fakeTools } from './fake-tools.ts';
import { handOver, whileServing } from './light-table-fixtures.ts';
import {
  answeredOf,
  keepsakeInProcess,
  markB,
  publishedBefore,
  restingOf,
} from './runner-fixtures.ts';

// A take-out that comes after the page's runner planned a step, while
// another command holds the choice, waits, and the runner's step then
// begins before the page does it: the photo still isn't edited or published.

setDefaultTimeout(60_000);
beforeEach(() => setUp(spyOn));
afterEach(tearDown);

/** Runs `meanwhile` while this process holds the choice, as a command would. */
const holdingTheChoice = (meanwhile: () => Promise<unknown>) =>
  Effect.runPromise(
    Effect.flatMap(shootFiles('lisbon'), (files) =>
      withChoice(files)(Effect.promise(meanwhile)),
    ).pipe(
      Effect.provide(BunServices.layer),
      Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromDotEnvContents(
            `HOME=${fake.home}\nXDG_DATA_HOME=${join(fake.home, 'data')}`,
          ),
        ),
      ),
    ),
  );

/**
 * Takes the photo out on the page just before the runner's step of this
 * kind begins, while the choice is held, so the take-out waits. Gives the
 * uploads of the photo's finished file from then on.
 */
const takeOutBefore = (
  photo: string,
  step: 'edit' | 'publish',
  kind: '--mark' | '--order',
) => {
  let address = '';
  let from: number | null = null;
  keepsakeInProcess(async (args) => {
    if (from === null && args[0] === step && args.includes(kind)) {
      from = fakeTools.runs.length;
      await holdingTheChoice(() => choose(address, { photo, wants: 'out' }));
    }
  });
  return {
    serve: (served: string) => {
      address = served;
    },
    uploads: () =>
      fakeTools.runs
        .slice(from ?? fakeTools.runs.length)
        .filter(
          ({ command, args }) =>
            command === 'photos' &&
            args[0] === 'upload' &&
            args.some((arg) => arg.endsWith(`${photo}-keepsake.jpg`)),
        ),
    hasTakenOut: () => from !== null,
  };
};

/**
 * Like `takeOutBefore`, but Immich refuses to take the photo out, so it
 * stays in the album. Immich lets it go again once the runner's step comes
 * again, so that the step can replace the photo. With `isEarly`, the
 * take-out fails before the server hears what came of the first step.
 */
const refusedTakeOutBefore = (
  photo: string,
  step: 'edit' | 'publish',
  isEarly: boolean,
) => {
  let address = '';
  let refused: string | null = null;
  let hasSettled = !isEarly;
  const isStep = (args: ReadonlyArray<string>) =>
    args[0] === step && args.includes('--mark');
  const before = async (args: ReadonlyArray<string>): Promise<undefined> => {
    if (!isStep(args)) {
      return;
    }
    if (refused === null) {
      refused =
        fakeTools.albums[0]?.assets.find(({ fileName }) =>
          fileName.startsWith(`${photo}-`),
        )?.id ?? '';
      fakeTools.refused.add(refused);
      await holdingTheChoice(() => choose(address, { photo, wants: 'out' }));
    } else {
      fakeTools.refused.delete(refused);
    }
  };
  keepsakeInProcess(before, async (args) => {
    if (!hasSettled && isStep(args)) {
      hasSettled = true;
      await settled(address);
    }
  });
  return {
    serve: (served: string) => {
      address = served;
    },
    /** The upload of the photo that was in the album before. */
    original: () => refused ?? '',
  };
};

// The page tries again what waits only after the runner's publish began.
const settlingPause = Duration.seconds(3);

describe('a photo of an order taken out just before its publish', () => {
  it('isn’t put into the album', async () => {
    await publishLisbon();
    const race = takeOutBefore('A2', 'publish', '--order');
    await whileServing(
      async (address) => {
        race.serve(address);
        await choose(address, { photo: 'A2', wants: 'in' });
        await handOver(address, { dollars: 5, album: ['A2'] });
        return restingOf(address);
      },
      { settlingPause },
    );
    expect(race.hasTakenOut()).toBe(true);
    expect(race.uploads()).toEqual([]);
    expect(inImmich()).not.toContain('A2');
  });
});

describe('a marked photo taken out just before its change is published', () => {
  it('isn’t published, and the mark says why', async () => {
    await publishLisbon();
    // The change is uploaded, which the fake image model's pictures aren't.
    await publishedBefore('B');
    const race = takeOutBefore('B', 'publish', '--mark');
    const [mark] = await whileServing(
      async (address) => {
        race.serve(address);
        await markB(address);
        await handOver(address, { dollars: 5 });
        const answered = await answeredOf(address);
        await restingOf(address);
        return answered;
      },
      { settlingPause },
    );
    expect(race.hasTakenOut()).toBe(true);
    expect(race.uploads()).toEqual([]);
    expect(mark.answer).toMatchObject({
      outcome: 'not-done',
      note: 'It was changed, but you took the photo out meanwhile, so it isn’t in the album.',
    });
  });
});

describe('a marked photo taken out just before its change is made', () => {
  it('isn’t edited, and the mark says why', async () => {
    await publishLisbon();
    const before = await Bun.file(shootFile('edits', 'B', 'edit.json')).text();
    const race = takeOutBefore('B', 'edit', '--mark');
    const [mark] = await whileServing(
      async (address) => {
        race.serve(address);
        await markB(address);
        await handOver(address, { dollars: 5 });
        const answered = await answeredOf(address);
        await restingOf(address);
        return answered;
      },
      { settlingPause },
    );
    expect(race.hasTakenOut()).toBe(true);
    expect(mark.answer).toMatchObject({ outcome: 'not-done', note: takenOut });
    expect(await Bun.file(shootFile('edits', 'B', 'edit.json')).text()).toBe(
      before,
    );
  });
});

describe('a marked photo whose take-out Immich refuses while the runner works on it', () => {
  const cases = [
    ['edit', false],
    ['edit', true],
    ['publish', false],
    ['publish', true],
  ] as const;
  for (const [step, isEarly] of cases) {
    const when = isEarly ? 'before its result was noted' : 'after it';
    it(`is changed in the album when it was refused during the ${step}, ${when}`, async () => {
      await publishLisbon();
      await publishedBefore('B');
      const race = refusedTakeOutBefore('B', step, isEarly);
      const [[mark], choices] = await whileServing(
        async (address) => {
          race.serve(address);
          await markB(address);
          await handOver(address, { dollars: 5 });
          const answered = await answeredOf(address);
          await restingOf(address);
          return [answered, await settled(address)] as const;
        },
        { settlingPause },
      );
      expect(mark.answer).toMatchObject({ outcome: 'done' });
      expect(choices).toMatchObject([{ photo: 'B', wants: 'out' }]);
      expect(choices[0]?.failed).toContain('did not take B out');
      // The upload it replaced is in the trash, and the new one in the album.
      expect(fakeTools.trashed).toEqual([race.original()]);
      expect(inImmich()).toContain('B');
    });
  }
});
