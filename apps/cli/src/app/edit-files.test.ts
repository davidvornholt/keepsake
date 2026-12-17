import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  editLisbon,
  judge,
  photosFolder,
  putPhotos,
  runOk,
  setUp,
  shootFile,
  tearDown,
} from './command-fixtures.ts';
import { fakeModels } from './fake-models.ts';
import { fakeTools } from './fake-tools.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

/** A photo, and another in a folder of the same name. */
const scanNested = async () => {
  fakeTools.files = [
    { file: 'A.ARW', second: 0 },
    { file: 'A/B.ARW', second: 300 },
  ];
  await putPhotos();
  await runOk(
    'scan',
    photosFolder(),
    '--name',
    'lisbon',
    '--title',
    'Lisbon',
    '--about',
    'Lisbon',
  );
  await Bun.write(shootFile('judge.json'), JSON.stringify({ model: judge }));
  await runOk('cull', 'lisbon');
};

/** Every file below a folder, with what is in it. */
const contentsOf = (folder: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .map((name) => join(folder, name))
      .filter((file) => statSync(file).isFile())
      .map((file) => [relative(folder, file), readFileSync(file, 'base64')]),
  );

const filesOf = async (photo: string) =>
  (await runOk('show', 'lisbon', photo)).files;

const folderOf = async (photo: string) =>
  join((await filesOf(photo)).final, '..');

describe('keepsake edit, with a photo in a folder named like another', () => {
  it('keeps the edits of each apart', async () => {
    await scanNested();
    expect((await editLisbon('A', 'A/B')).edited).toBe(2);
    const folder = await folderOf('A/B');
    expect(existsSync(join(folder, 'B-keepsake.jpg'))).toBe(true);
    const before = contentsOf(folder);
    expect(Object.keys(before)).toContain('edit.json');
    await editLisbon('A', '--again');
    expect(contentsOf(folder)).toEqual(before);
    expect(folder.startsWith(`${await folderOf('A')}/`)).toBe(false);
  });

  it('edits a photo once that is named by its path and its name', async () => {
    await scanNested();
    expect((await editLisbon('A/B', 'B')).edited).toBe(1);
    // One request for each of its two versions.
    expect(fakeModels.edits).toHaveLength(2);
  });
});

describe('keepsake edit, with a photo called input', () => {
  it('gives the image model only the cropped photo', async () => {
    fakeTools.files = [{ file: 'input.ARW', second: 0 }];
    await putPhotos();
    await runOk(
      'scan',
      photosFolder(),
      '--name',
      'lisbon',
      '--title',
      'Lisbon',
    );
    await Bun.write(shootFile('judge.json'), JSON.stringify({ model: judge }));
    await runOk('cull', 'lisbon');
    expect((await editLisbon('input')).edited).toBe(1);
    const { camera, input } = await filesOf('input');
    expect(input).not.toBe(camera);
    // Cut out of the camera's picture, without its metadata.
    const cropped = fakeTools.runs.filter(
      ({ command, args }) =>
        command === 'magick' &&
        args[0] === camera &&
        args.includes('-extent') &&
        args.includes('-strip'),
    );
    expect(cropped).toHaveLength(1);
    expect(fakeModels.edits[0]?.picture).toEqual(
      new Uint8Array(readFileSync(input)),
    );
  });
});
