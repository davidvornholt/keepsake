import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  spyOn,
} from 'bun:test';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { publishLisbon } from './choice-fixtures.ts';
import {
  editLisbon,
  judge,
  pickLisbon,
  run,
  setUp,
  shootFile,
  shootJson,
  tearDown,
} from './command-fixtures.ts';
import { fakeModels } from './fake-models.ts';
import { fakeTools } from './fake-tools.ts';
import { handOver, shootOf, whileServing } from './light-table-fixtures.ts';
import {
  answeredOf,
  goOn,
  keepsakeInProcess,
  markB,
  stopOf,
} from './runner-fixtures.ts';

// A server on a slow machine takes a while for an edit.
setDefaultTimeout(30_000);
beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const recordOf = (photo: string) => shootFile('edits', photo, 'edit.json');

/**
 * What is noted about each photo's finished photo, and which file it is: a
 * new one is another file, also with the same pixels.
 */
const finishedOf = (photos: ReadonlyArray<string>) =>
  photos.map((photo) => {
    const final = shootFile('edits', photo, `${photo}-keepsake.jpg`);
    const record = recordOf(photo);
    const file = existsSync(final) ? statSync(final) : null;
    return {
      photo,
      record: existsSync(record) ? readFileSync(record, 'utf8') : null,
      file: file === null ? null : `${file.ino}-${file.mtimeMs}-${file.size}`,
    };
  });

/** Notes B as finished from the camera's own picture. */
const keptFromCamera = async () => {
  const record = JSON.parse(await readFile(recordOf('B'), 'utf8'));
  await writeFile(
    recordOf('B'),
    JSON.stringify({ ...record, version: 'camera' }),
  );
};

/** B as the page shows it. */
const shownB = async (address: string) => {
  const { photos } = await shootOf(address);
  return photos.find(({ id }: { readonly id: string }) => id === 'B');
};

describe('a change to a photo finished from the camera’s own picture', () => {
  it('keeps the finished photo when the change fails', async () => {
    await publishLisbon();
    await keptFromCamera();
    const before = finishedOf(['B']);
    keepsakeInProcess();
    fakeModels.editAnswer = () =>
      Response.json({ error: { message: 'no such model' } }, { status: 404 });
    const [stop, shown] = await whileServing(async (address) => {
      await markB(address, 'Remove the bench');
      await handOver(address, { dollars: 5 });
      return [await stopOf(address), await shownB(address)];
    });
    expect(stop).toMatchObject({ needs: 'retry', photos: ['B'] });
    expect(finishedOf(['B'])).toEqual(before);
    expect(shown.edit).toMatchObject({ isAi: false });
    expect(shown.edit.crop).not.toBeNull();
  });

  it('keeps the finished photo when the money runs out, and replaces it once the owner pays more', async () => {
    await publishLisbon();
    await keptFromCamera();
    const before = finishedOf(['B']);
    keepsakeInProcess();
    const [stop, kept, shown, marks] = await whileServing(async (address) => {
      await markB(address, 'Remove the bench');
      // Enough to start, but not for a request to the image model.
      await handOver(address, { dollars: 0.01 });
      const waiting = await stopOf(address);
      const finished = finishedOf(['B']);
      const page = await shownB(address);
      await goOn(address, waiting.id, 5);
      return [waiting, finished, page, await answeredOf(address)];
    });
    expect(stop).toMatchObject({ needs: 'money', photos: ['B'] });
    expect(kept).toEqual(before);
    expect(shown.edit).toMatchObject({ isAi: false });
    expect(marks[0].answer).toMatchObject({ outcome: 'done' });
    expect(marks[0].answer?.note).toStartWith('Changed: Remove the bench.');
    expect(await shootJson('edits', 'B', 'edit.json')).toMatchObject({
      version: 'ai',
    });
    expect(existsSync(shootFile('edits', 'B', 'start-over'))).toBe(false);
  });
});

describe('keepsake edit --again', () => {
  it('keeps every finished photo when the budget doesn’t cover a new one, and goes on once it does', async () => {
    await pickLisbon();
    await editLisbon();
    const photos = ['A1', 'B', 'C'];
    const before = finishedOf(photos);
    const result = await editLisbon('--again', '--budget', '0.01');
    expect(result.overBudget.toSorted()).toEqual(photos);
    expect(finishedOf(photos)).toEqual(before);
    const asked = fakeModels.asked.length;
    const again = await editLisbon('--again');
    expect(again).toMatchObject({ edited: 3, overBudget: [], failed: [] });
    expect(fakeModels.asked.length).toBeGreaterThan(asked);
    for (const photo of photos) {
      expect(existsSync(shootFile('edits', photo, 'start-over'))).toBe(false);
      expect(existsSync(shootFile('edits', photo, 'crop.json'))).toBe(true);
    }
  });
});

describe('a new edit of a finished photo that stops', () => {
  const box = { left: 0.1, top: 0.4, right: 0.3, bottom: 0.6 };

  it('keeps the finished photo when it stops after the new one is written, and goes on without paying again', async () => {
    await pickLisbon();
    fakeModels.answers.removals = { remove: [{ what: 'the chair', box }] };
    await editLisbon('B');
    const before = finishedOf(['B']);
    // Stops where it looks where the removals went, after the finished
    // photo is written and before its record is.
    let isWritten = false;
    fakeTools.pause = ({ command, args }) => {
      if (
        command === 'exiftool' &&
        args.some((arg) => arg.startsWith('-XMP-dc:Description='))
      ) {
        isWritten = true;
      }
      return isWritten && command === 'magick' && args.includes('rgb:-')
        ? Promise.reject(new Error('stopped'))
        : undefined;
    };
    await expect(
      run('edit', 'lisbon', 'B', '--again', '--review-model', judge),
    ).rejects.toThrow('stopped');
    expect(finishedOf(['B'])).toEqual(before);
    fakeTools.pause = undefined;
    const asked = fakeModels.asked.length;
    const edits = fakeModels.edits.length;
    expect(await editLisbon('B', '--again')).toMatchObject({
      edited: 1,
      failed: [],
    });
    expect(fakeModels.asked).toHaveLength(asked);
    expect(fakeModels.edits).toHaveLength(edits);
    const [after] = finishedOf(['B']);
    expect(after?.file).not.toBe(before[0]?.file);
    expect(existsSync(shootFile('edits', 'B', 'start-over'))).toBe(false);
  });

  it('isn’t made again as a change when it stopped after it was moved in', async () => {
    await pickLisbon();
    await editLisbon();
    await keptFromCamera();
    // What the command notes of itself, as it was before it was done.
    const progress = [
      shootFile('anew.json'),
      shootFile('edits', 'B', 'anew.json'),
    ];
    let going: ReadonlyArray<string> = [];
    fakeTools.pause = ({ command }) => {
      if (
        command === 'exiftool' &&
        going.length === 0 &&
        progress.every(existsSync)
      ) {
        going = progress.map((file) => readFileSync(file, 'utf8'));
      }
    };
    await editLisbon('B', '--wish', 'Warmer');
    fakeTools.pause = undefined;
    for (const [index, file] of progress.entries()) {
      writeFileSync(file, going[index] ?? '');
    }
    const asked = fakeModels.asked.length;
    const edits = fakeModels.edits.length;
    expect(await editLisbon('B', '--wish', 'Warmer')).toMatchObject({
      edited: 1,
      failed: [],
    });
    expect(fakeModels.asked).toHaveLength(asked);
    expect(fakeModels.edits).toHaveLength(edits);
  });
});

describe('a done edit that stopped while it was moved in', () => {
  it('goes on moving a done edit in where that stopped, without what is left of the old one', async () => {
    await pickLisbon();
    await editLisbon('B');
    const edit = (...parts: ReadonlyArray<string>) =>
      shootFile('edits', 'B', ...parts);
    const record = JSON.parse(await readFile(edit('edit.json'), 'utf8'));
    await mkdir(edit('start-over'));
    await mkdir(edit('correction'));
    await writeFile(edit('correction', 'places.json'), '{}');
    await writeFile(edit('attempt-2.json'), '[]');
    await writeFile(edit('start-over', 'B-keepsake.jpg'), 'the new photo');
    await writeFile(
      edit('start-over', 'edit.json'),
      JSON.stringify({ ...record, review: 'The new one.' }),
    );
    await writeFile(
      edit('start-over', 'description.json'),
      JSON.stringify({ description: 'New.' }),
    );
    // One of them was moved in before it stopped, and what an earlier move
    // left of its folder is still there.
    await writeFile(edit('version-9.png'), 'a png');
    await mkdir(edit('.start-over-done'));
    await writeFile(edit('.start-over-done', 'moving-in.json'), '[]');
    await writeFile(
      edit('start-over', 'moving-in.json'),
      JSON.stringify([
        'description.json',
        'version-9.png',
        'B-keepsake.jpg',
        'edit.json',
      ]),
    );
    const asked = fakeModels.asked.length;
    expect(await editLisbon('B')).toMatchObject({ edited: 1 });
    expect(fakeModels.asked).toHaveLength(asked);
    expect(await readFile(edit('B-keepsake.jpg'), 'utf8')).toBe(
      'the new photo',
    );
    expect(await shootJson('edits', 'B', 'edit.json')).toMatchObject({
      review: 'The new one.',
    });
    expect(await shootJson('edits', 'B', 'description.json')).toEqual({
      description: 'New.',
    });
    expect(existsSync(edit('version-9.png'))).toBe(true);
    for (const gone of [
      '.start-over-done',
      'attempt-2.json',
      'version-1.png',
      'correction',
      'start-over',
    ]) {
      expect(existsSync(edit(gone))).toBe(false);
    }
    expect(existsSync(edit('B.jpg'))).toBe(true);
    expect(existsSync(edit('crop.json'))).toBe(true);
  });
});
