import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  spyOn,
} from 'bun:test';
import {
  changedButOut,
  takenOut,
} from '../features/light-table/mark-answers.ts';
import { choose, inImmich, publishLisbon } from './choice-fixtures.ts';
import { setUp, shootFile, tearDown } from './command-fixtures.ts';
import { fakeTools } from './fake-tools.ts';
import { handOver, whileServing } from './light-table-fixtures.ts';
import {
  answeredOf,
  holdingTheChoice,
  keepsakeInProcess,
  markB,
  publishedBefore,
  restingOf,
  settlingPause,
} from './runner-fixtures.ts';

// A take-out that comes after the page's runner planned a step, while
// another command holds the choice, waits, and the runner's step then
// begins before the page does it: the photo still isn't edited or published.

setDefaultTimeout(60_000);
beforeEach(() => setUp(spyOn));
afterEach(tearDown);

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
      note: changedButOut,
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
