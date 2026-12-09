import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { Effect, Fiber } from 'effect';
import {
  credentialsPath,
  editLisbon,
  failureOf,
  judge,
  pickLisbon,
  setUp,
  shootFile,
  shootJson,
  start,
  tearDown,
} from './command-fixtures.ts';
import { fakeModels, vertexAnswer } from './fake-models.ts';
import { fakeTools } from './fake-tools.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const nanoBanana = 'vertex/gemini-nano-banana-3';

/** Waits until `done` holds, or two seconds at the most. */
const until = (done: () => boolean, tries = 100): Promise<void> =>
  done() || tries === 0
    ? Promise.resolve()
    : Bun.sleep(20).then(() => until(done, tries - 1));

describe('the level of an image model', () => {
  it('draws as carefully as the name says', async () => {
    await pickLisbon();
    await editLisbon(
      'B',
      '--image-model',
      'openai/gpt-image-2.6-sunburst@medium',
    );
    expect(fakeModels.edits[0]?.level).toBe('medium');
    expect(await shootJson('edits', 'B', 'edit.json')).toMatchObject({
      model: 'openai/gpt-image-2.6-sunburst@medium',
    });
  });

  it('draws as carefully as it can unless told otherwise', async () => {
    await pickLisbon();
    await editLisbon('B', '--image-model', 'openai/gpt-image-2.6-sunburst');
    expect(fakeModels.edits[0]?.level).toBe('xhigh');
  });

  it('refuses a level the provider doesn’t have', async () => {
    await pickLisbon();
    const failure = await failureOf(
      'edit',
      'lisbon',
      'B',
      '--image-model',
      `${nanoBanana}@xhigh`,
    );
    expect(failure._tag).toBe('InvalidInput');
    expect(failure.message).toContain('minimal, medium, high');
  });

  it('refuses a name with more than one level', async () => {
    await pickLisbon();
    const failure = await failureOf(
      'edit',
      'lisbon',
      'B',
      '--image-model',
      `${nanoBanana}@medium@high`,
    );
    expect(failure._tag).toBe('InvalidInput');
    expect(fakeModels.edits).toHaveLength(0);
  });
});

describe('Gemini on Vertex AI', () => {
  it('asks once for each version, in the nearest shape', async () => {
    await pickLisbon();
    const result = await editLisbon(
      'B',
      '--image-model',
      `${nanoBanana}@medium`,
    );
    expect(result).toMatchObject({ edited: 1, failed: [] });
    expect(fakeModels.edits).toHaveLength(2);
    expect(fakeModels.edits[0]).toMatchObject({
      model: 'gemini-nano-banana-3',
      size: '3:2 4K',
      level: 'medium',
    });
  });

  it('thinks at the medium level unless told otherwise', async () => {
    await pickLisbon();
    await editLisbon('B', '--image-model', nanoBanana);
    expect(fakeModels.edits[0]?.level).toBe('medium');
  });

  it('keeps the camera’s picture of a photo it refuses', async () => {
    await pickLisbon();
    fakeModels.editAnswer = () =>
      Response.json({ candidates: [{ finishReason: 'IMAGE_SAFETY' }] });
    const result = await editLisbon('B', '--image-model', nanoBanana);
    expect(result.keptFromCamera).toEqual([
      { photo: 'B', reason: expect.stringContaining('IMAGE_SAFETY') },
    ]);
  });

  it('keeps the camera’s picture of a photo whose prompt is blocked', async () => {
    await pickLisbon();
    fakeModels.editAnswer = () =>
      Response.json({ promptFeedback: { blockReason: 'MODEL_ARMOR' } });
    const result = await editLisbon('B', '--image-model', nanoBanana);
    expect(result.keptFromCamera).toEqual([
      { photo: 'B', reason: expect.stringContaining('MODEL_ARMOR') },
    ]);
  });

  it('keeps a version although another can’t be read', async () => {
    await pickLisbon();
    let answers = 0;
    fakeModels.editAnswer = () => {
      answers += 1;
      return vertexAnswer(answers === 1 ? 'a png' : 'not a png');
    };
    const result = await editLisbon('B', '--image-model', nanoBanana);
    expect(result).toMatchObject({ edited: 1, failed: [] });
  });

  it('says how to sign in with the project', async () => {
    await pickLisbon();
    const { vertex: _, ...others } = JSON.parse(
      await readFile(credentialsPath(), 'utf8'),
    );
    await writeFile(credentialsPath(), JSON.stringify(others), { mode: 0o600 });
    const failure = await failureOf(
      'edit',
      'lisbon',
      'B',
      '--image-model',
      nanoBanana,
      '--review-model',
      judge,
    );
    expect(failure._tag).toBe('NotSignedIn');
    expect(failure.message).toContain('keepsake login vertex --project');
  });

  it('is used only to edit photos', async () => {
    await pickLisbon();
    const failure = await failureOf(
      'edit',
      'lisbon',
      'B',
      '--review-model',
      nanoBanana,
    );
    expect(failure.message).toContain('only to edit photos');
  });
});

describe('Gemini on Vertex AI, when an edit stopped', () => {
  it('keeps a version that arrived when it is stopped before the other one', async () => {
    await pickLisbon();
    let answers = 0;
    fakeModels.editAnswer = () => {
      answers += 1;
      // The second request waits, as one does that Vertex keeps answering 429.
      return answers === 1
        ? vertexAnswer()
        : new Promise<Response>(() => undefined);
    };
    const editing = start(
      'edit',
      'lisbon',
      'B',
      '--image-model',
      nanoBanana,
      '--review-model',
      judge,
    );
    const first = shootFile('edits', 'B', 'version-1.png');
    await until(() => existsSync(first));
    await Effect.runPromise(Fiber.interrupt(editing));
    expect(existsSync(first)).toBe(true);
    fakeModels.editAnswer = undefined;
    const asked = fakeModels.edits.length;
    const result = await editLisbon('B', '--image-model', nanoBanana);
    expect(result).toMatchObject({ edited: 1, failed: [] });
    expect(fakeModels.edits.length - asked).toBe(1);
  });

  it('cuts a version back from the frame another image model made it in', async () => {
    // A panorama, edited at 3840 by 640.
    fakeTools.cameraSize = '7008 1168';
    await pickLisbon();
    // An earlier command saved both versions in GPT-Image's frame, 3 times as
    // wide as high, and stopped before it cut them back.
    const versions = [1, 2].map((number) =>
      shootFile('edits', 'B', `version-${number}.png`),
    );
    await Promise.all(
      versions.map((version) => Bun.write(version, 'a png#size=3840 1280')),
    );
    await editLisbon('B', '--image-model', nanoBanana);
    expect(fakeModels.edits).toHaveLength(0);
    const cut = fakeTools.runs.find(
      ({ args }) => args[0] === versions[0] && args.includes('-extent'),
    );
    expect(cut?.args).toEqual(
      expect.arrayContaining(['3840x1280!', '3840x640+0+320']),
    );
  });
});

describe('what Gemini on Vertex AI costs', () => {
  it('counts its thinking at the price of thinking', async () => {
    await pickLisbon();
    const result = await editLisbon('B', '--image-model', nanoBanana);
    // 2300 tokens in at $1.50, 3780 out at $30 and 2000 thinking at $7.50
    // for each of two versions.
    expect(result.models[nanoBanana]?.dollars).toBeCloseTo(0.2637, 4);
  });

  it('counts a version at its most when its answer doesn’t say what it used', async () => {
    await pickLisbon();
    fakeModels.editAnswer = () =>
      Response.json({
        candidates: [
          { content: { parts: [{ inlineData: { data: btoa('a png') } }] } },
        ],
        usageMetadata: {},
      });
    const result = await editLisbon('B', '--image-model', nanoBanana);
    // At least 65,536 thinking tokens at $7.50 for each of two versions.
    expect(result.models[nanoBanana]?.dollars).toBeGreaterThan(0.98);
  });

  it('asks for nothing when the budget doesn’t cover the longest thinking', async () => {
    await pickLisbon();
    const result = await editLisbon(
      'B',
      '--image-model',
      nanoBanana,
      '--budget',
      '0.25',
    );
    expect(fakeModels.edits).toHaveLength(0);
    expect(result.overBudget).toEqual(['B']);
  });
});
