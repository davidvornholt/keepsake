import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import {
  editLisbon,
  failureOf,
  pickLisbon,
  setUp,
  shootJson,
  tearDown,
} from './command-fixtures.ts';
import { fakeModels } from './fake-models.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const nanoBanana = 'vertex/gemini-nano-banana-3';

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
    await editLisbon('B');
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

  it('thinks long unless told otherwise', async () => {
    await pickLisbon();
    await editLisbon('B', '--image-model', nanoBanana);
    expect(fakeModels.edits[0]?.level).toBe('high');
  });

  it('counts its thinking at the price of thinking', async () => {
    await pickLisbon();
    const result = await editLisbon('B', '--image-model', nanoBanana);
    // 2300 tokens in at $1.50, 3780 out at $30 and 2000 thinking at $7.50
    // for each of two versions.
    expect(result.models[nanoBanana]?.dollars).toBeCloseTo(0.2637, 4);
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
