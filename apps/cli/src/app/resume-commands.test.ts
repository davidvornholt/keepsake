import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync, rmSync } from 'node:fs';
import {
  asked,
  editLisbon,
  judge,
  pickLisbon,
  runOk,
  setUp,
  shootFile,
  tearDown,
} from './command-fixtures.ts';
import { assessment, fakeModels } from './fake-models.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const failing = () => new Response(null, { status: 400 });
const rejected = {
  assessments: [assessment(1, { sameMoment: false, notes: 'Two heads.' })],
};

describe('keepsake edit, after it was stopped', () => {
  it('makes the versions that weren’t saved', async () => {
    await pickLisbon();
    fakeModels.answers.assessment = failing;
    expect((await editLisbon('B')).failed).toHaveLength(1);
    // As if it had been stopped after the first of the two.
    const second = shootFile('edits', 'B', 'version-2.png');
    rmSync(second);
    rmSync(shootFile('edits', 'B', 'attempt-1.json'), { force: true });
    fakeModels.answers.assessment = undefined;
    expect((await editLisbon('B')).edited).toBe(1);
    // One request for each version, and one more for the second.
    expect(fakeModels.edits).toHaveLength(3);
    expect(existsSync(second)).toBe(true);
  });

  it('asks for the versions that weren’t saved only within the budget', async () => {
    await pickLisbon();
    fakeModels.answers.assessment = failing;
    expect((await editLisbon('B')).failed).toHaveLength(1);
    rmSync(shootFile('edits', 'B', 'version-2.png'));
    rmSync(shootFile('edits', 'B', 'attempt-1.json'), { force: true });
    fakeModels.answers.assessment = undefined;
    const result = await editLisbon('B', '--budget', '0.01');
    expect(result.overBudget).toEqual(['B']);
    // Only the first time's request for each version.
    expect(fakeModels.edits).toHaveLength(2);
  });

  it('keeps each attempt’s versions when it makes another number', async () => {
    await pickLisbon();
    fakeModels.answers.assessment = () =>
      asked('assessment').length === 2 ? failing() : rejected;
    expect((await editLisbon('B', '--versions', '1')).failed).toHaveLength(1);
    expect(fakeModels.edits).toHaveLength(2);
    fakeModels.answers.assessment = { assessments: [assessment(1)] };
    expect((await editLisbon('B', '--versions', '2')).edited).toBe(1);
    expect(fakeModels.edits).toHaveLength(2);
    // The first attempt's review was kept, so only the second is asked again.
    expect(asked('assessment')).toHaveLength(3);
  });
});

describe('keepsake edit, starting over after it was stopped', () => {
  it('goes on with the same command and starts anew with a later one', async () => {
    await pickLisbon();
    await editLisbon('B');
    fakeModels.answers.assessment = failing;
    expect((await editLisbon('B', '--again')).failed).toHaveLength(1);
    // Each edit asks once for each of the two versions.
    expect(fakeModels.edits).toHaveLength(4);
    fakeModels.answers.assessment = undefined;
    expect((await editLisbon('B', '--again')).edited).toBe(1);
    expect(fakeModels.edits).toHaveLength(4);
    await editLisbon('B', '--again');
    expect(fakeModels.edits).toHaveLength(6);
  });

  // Azure's model makes both versions in one request.
  it.each([
    ['--image-model', 'azure/gpt-image-2.5-flare', 1],
    ['--review-model', 'openai/gpt-6-astra', 2],
  ])(
    'starts anew when the command names another model with %s',
    async (flag, model, requests) => {
      await pickLisbon();
      await editLisbon('B');
      fakeModels.answers.assessment = failing;
      expect((await editLisbon('B', '--again')).failed).toHaveLength(1);
      // Each edit asks once for each of the two versions.
      expect(fakeModels.edits).toHaveLength(4);
      fakeModels.answers.assessment = undefined;
      const others = { '--review-model': judge, [flag]: model };
      await runOk(
        'edit',
        'lisbon',
        'B',
        '--again',
        ...Object.entries(others).flat(),
      );
      expect(fakeModels.edits).toHaveLength(4 + requests);
    },
  );

  // A finished photo stays while it is started over, so only a first edit
  // leaves a plain edit something to finish.
  it('starts anew once a plain edit finished what it left', async () => {
    await pickLisbon();
    fakeModels.answers.assessment = failing;
    expect((await editLisbon('B', '--again')).failed).toHaveLength(1);
    // Each edit asks once for each of the two versions.
    expect(fakeModels.edits).toHaveLength(2);
    fakeModels.answers.assessment = undefined;
    expect((await editLisbon('B')).edited).toBe(1);
    expect(fakeModels.edits).toHaveLength(2);
    expect((await editLisbon('B', '--again')).edited).toBe(1);
    expect(fakeModels.edits).toHaveLength(4);
  });

  it('goes on with a first edit with a wish', async () => {
    await pickLisbon();
    fakeModels.answers.assessment = failing;
    expect((await editLisbon('B', '--wish', 'Warmer')).failed).toHaveLength(1);
    fakeModels.answers.assessment = undefined;
    expect((await editLisbon('B', '--wish', 'Warmer')).edited).toBe(1);
    // Only the first time's request for each version.
    expect(fakeModels.edits).toHaveLength(2);
  });

  it('doesn’t start over the photos it finished', async () => {
    await pickLisbon();
    await editLisbon();
    const before = asked('assessment').length;
    fakeModels.answers.assessment = () =>
      asked('assessment').length === before + 2
        ? failing()
        : { assessments: [assessment(1)] };
    expect((await editLisbon('--again')).failed).toHaveLength(1);
    // Two edits of three photos, with a request for each of two versions.
    expect(fakeModels.edits).toHaveLength(12);
    fakeModels.answers.assessment = undefined;
    expect((await editLisbon('--again')).edited).toBe(3);
    expect(fakeModels.edits).toHaveLength(12);
  });
});
