import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  spyOn,
} from 'bun:test';
import { choose, inImmich, publishLisbon, settled } from './choice-fixtures.ts';
import { setUp, tearDown } from './command-fixtures.ts';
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

// Immich refuses a take-out that waited while the page's runner began a step
// for the photo, so the photo stays in the album and is still changed there.

setDefaultTimeout(60_000);
beforeEach(() => setUp(spyOn));
afterEach(tearDown);

/**
 * Takes the photo out on the page just before the runner's step of this
 * kind begins, while the choice is held, so the take-out waits. Immich
 * refuses it, so the photo stays in the album. Immich lets it go again once the runner's step comes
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
      expect(fakeTools.trashed).toEqual([race.original()]);
      expect(inImmich()).toContain('B');
    });
  }
});
