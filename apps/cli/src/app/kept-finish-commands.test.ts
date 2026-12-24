import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  spyOn,
} from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { publishLisbon } from './choice-fixtures.ts';
import {
  editLisbon,
  pickLisbon,
  setUp,
  shootFile,
  shootJson,
  tearDown,
} from './command-fixtures.ts';
import { fakeModels } from './fake-models.ts';
import { handOver, shootOf, whileServing } from './light-table-fixtures.ts';
import {
  answeredOf,
  finalDigestOf,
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

/** What is noted about each photo's finished photo, and which file it is. */
const finishedOf = (photos: ReadonlyArray<string>) =>
  Promise.all(
    photos.map(async (photo) => ({
      photo,
      record: existsSync(recordOf(photo))
        ? await readFile(recordOf(photo), 'utf8')
        : null,
      digest: existsSync(shootFile('edits', photo, `${photo}-keepsake.jpg`))
        ? await finalDigestOf(photo)
        : null,
    })),
  );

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
    const before = await finishedOf(['B']);
    keepsakeInProcess();
    fakeModels.editAnswer = () =>
      Response.json({ error: { message: 'no such model' } }, { status: 404 });
    const [stop, shown] = await whileServing(async (address) => {
      await markB(address, 'Remove the bench');
      await handOver(address, { dollars: 5 });
      return [await stopOf(address), await shownB(address)];
    });
    expect(stop).toMatchObject({ needs: 'retry', photos: ['B'] });
    expect(await finishedOf(['B'])).toEqual(before);
    expect(shown.edit).toMatchObject({ isAi: false });
    expect(shown.edit.crop).not.toBeNull();
  });

  it('keeps the finished photo when the money runs out, and replaces it once the owner pays more', async () => {
    await publishLisbon();
    await keptFromCamera();
    const before = await finishedOf(['B']);
    keepsakeInProcess();
    const [stop, kept, shown, marks] = await whileServing(async (address) => {
      await markB(address, 'Remove the bench');
      // Enough to start, but not for a request to the image model.
      await handOver(address, { dollars: 0.01 });
      const waiting = await stopOf(address);
      const finished = await finishedOf(['B']);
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
    const before = await finishedOf(photos);
    const result = await editLisbon('--again', '--budget', '0.01');
    expect(result.overBudget.toSorted()).toEqual(photos);
    expect(await finishedOf(photos)).toEqual(before);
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
