import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync } from 'node:fs';
import { Effect, Fiber } from 'effect';
import {
  editLisbon,
  judge,
  pickLisbon,
  setUp,
  shootFile,
  shootJson,
  start,
  tearDown,
} from './command-fixtures.ts';
import { assessment, fakeModels, vertexAnswer } from './fake-models.ts';
import { fakeTools } from './fake-tools.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const nanoBanana = 'vertex/gemini-nano-banana-3';

/** Waits until `done` holds, or two seconds at the most. */
const until = (done: () => boolean, tries = 100): Promise<void> =>
  done() || tries === 0
    ? Promise.resolve()
    : Bun.sleep(20).then(() => until(done, tries - 1));

const versionFile = (number: number) =>
  shootFile('edits', 'B', `version-${number}.png`);

/** Answers the first requests, and lets the others wait, as Vertex's 429s do. */
const answeringFirst = (count: number) => {
  let answers = 0;
  fakeModels.editAnswer = () => {
    answers += 1;
    return answers <= count
      ? vertexAnswer()
      : new Promise<Response>(() => undefined);
  };
};

const editing = (...args: ReadonlyArray<string>) =>
  start(
    'edit',
    'lisbon',
    'B',
    '--image-model',
    nanoBanana,
    '--review-model',
    judge,
    ...args,
  );

const stop = (fiber: ReturnType<typeof start>) =>
  Effect.runPromise(Fiber.interrupt(fiber));

describe('an edit with Nano Banana that was stopped', () => {
  it('keeps a version that arrived before the other one', async () => {
    await pickLisbon();
    answeringFirst(1);
    const stopped = editing();
    await until(() => existsSync(versionFile(1)));
    await stop(stopped);
    expect(existsSync(versionFile(1))).toBe(true);
    fakeModels.editAnswer = undefined;
    const asked = fakeModels.edits.length;
    const result = await editLisbon('B', '--image-model', nanoBanana);
    expect(result).toMatchObject({ edited: 1, failed: [] });
    expect(fakeModels.edits.length - asked).toBe(1);
  });

  it('keeps a version that was being scaled when it was stopped', async () => {
    await pickLisbon();
    answeringFirst(1);
    const scaling = Promise.withResolvers<void>();
    const scaled = Promise.withResolvers<void>();
    fakeTools.pause = ({ args }) => {
      if (args.at(-1) !== 'png:-') {
        return;
      }
      scaling.resolve();
      return scaled.promise;
    };
    const stopped = editing();
    await scaling.promise;
    const stopping = stop(stopped);
    scaled.resolve();
    await stopping;
    expect(existsSync(versionFile(1))).toBe(true);
  });

  it('keeps the versions it saved for an attempt when it goes on with fewer', async () => {
    await pickLisbon();
    answeringFirst(2);
    const stopped = editing('--versions', '3');
    await until(() => existsSync(versionFile(2)));
    await stop(stopped);
    fakeModels.editAnswer = undefined;
    // Each version of the first attempt has a fault, so a second one is made.
    fakeModels.answers.assessment = {
      assessments: [1, 2].map((number) =>
        assessment(number, { withoutErrors: false }),
      ),
    };
    const asked = fakeModels.edits.length;
    await editLisbon('B', '--image-model', nanoBanana, '--versions', '1');
    expect(await shootJson('edits', 'B', 'attempt-1.json')).toEqual([1, 2]);
    expect(await shootJson('edits', 'B', 'attempt-2.json')).toEqual([3]);
    expect(fakeModels.edits.length - asked).toBe(1);
  });

  it('keeps every version it saved for an attempt, also past one it couldn’t', async () => {
    await pickLisbon();
    // An earlier command of three versions saved the first and the third.
    await Promise.all(
      [1, 3].map((number) => Bun.write(versionFile(number), 'a png')),
    );
    fakeModels.answers.assessment = {
      assessments: [1, 3].map((number) =>
        assessment(number, { withoutErrors: false }),
      ),
    };
    await editLisbon('B', '--image-model', nanoBanana, '--versions', '1');
    expect(await shootJson('edits', 'B', 'attempt-1.json')).toEqual([1, 3]);
    expect(await shootJson('edits', 'B', 'attempt-2.json')).toEqual([4]);
  });
});

describe('an edit that goes on with another image model', () => {
  it('sends a picture of the size the image model it goes on with makes', async () => {
    // The picture written for Nano Banana is found as large as it was made.
    fakeTools.cameraSize = '4992 3328';
    await pickLisbon();
    const sizesWritten = () =>
      fakeTools.runs.flatMap(({ args }) => {
        const resize = args.indexOf('-resize');
        return resize > 0 && args.at(-1)?.includes('/edits/B/') === true
          ? [args[resize + 1]]
          : [];
      });
    answeringFirst(0);
    const stopped = editing();
    await until(() => fakeModels.edits.length > 0);
    await stop(stopped);
    expect(sizesWritten()).toEqual(['4992x3328!']);
    fakeModels.editAnswer = undefined;
    await editLisbon('B', '--image-model', 'openai/gpt-image-2.6-sunburst');
    expect(sizesWritten().slice(0, 2)).toEqual(['4992x3328!', '3520x2352!']);
  });

  it('scales a version that was saved for an image model with other sizes', async () => {
    fakeTools.cameraSize = '4672 4672';
    await pickLisbon();
    const versions = [versionFile(1), versionFile(2)];
    await Promise.all(
      versions.map((version) => Bun.write(version, 'a png#size=2880 2880')),
    );
    await editLisbon('B', '--image-model', nanoBanana);
    expect(fakeModels.edits).toHaveLength(0);
    for (const version of versions) {
      const scaled = fakeTools.runs.find(
        ({ args }) =>
          args[0] === version && args.at(-1)?.endsWith('png') === true,
      );
      expect(scaled?.args).toContain('4096x4096!');
    }
  });

  it('cuts a version back from the frame another image model made it in', async () => {
    // A panorama, edited at 5440 by 907.
    fakeTools.cameraSize = '7008 1168';
    await pickLisbon();
    // An earlier command saved both versions in GPT-Image's frame, 3 times as
    // wide as high, and stopped before it cut them back.
    const versions = [versionFile(1), versionFile(2)];
    await Promise.all(
      versions.map((version) => Bun.write(version, 'a png#size=3840 1280')),
    );
    await editLisbon('B', '--image-model', nanoBanana);
    expect(fakeModels.edits).toHaveLength(0);
    const cut = fakeTools.runs.find(
      ({ args }) => args[0] === versions[0] && args.includes('-extent'),
    );
    expect(cut?.args).toEqual(
      expect.arrayContaining(['5440x1813!', '5440x907+0+453']),
    );
  });
});
