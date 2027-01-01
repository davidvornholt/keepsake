import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { createHash } from 'node:crypto';
import { copyFile, readFile } from 'node:fs/promises';
import {
  choose,
  failCameraUploadOf,
  publishLisbon,
  settled,
} from './choice-fixtures.ts';
import {
  editLisbon,
  failureOf,
  pickLisbon,
  runOk,
  setUp,
  shootFile,
  tearDown,
} from './command-fixtures.ts';
import { fakeTools } from './fake-tools.ts';
import { whileServing } from './light-table-fixtures.ts';

// What stays in an album when Immich takes a photo's finished file and then
// fails at the rest of it.

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const assetsOf = (album: string) =>
  (fakeTools.albums.find(({ id }) => id === album)?.assets ?? []).map(
    ({ id }) => id,
  );

const finalOf = (photo: string) =>
  shootFile('edits', photo, `${photo}-keepsake.jpg`);

const own = 'asset-own';

/**
 * Publishes the shoot into an album that had A1's finished file, after a
 * first try that Immich took only A1's finished file of.
 */
const publishOverOwn = async () => {
  await pickLisbon();
  await editLisbon();
  const bytes = await readFile(finalOf('A1'));
  fakeTools.library.push({
    id: own,
    file: '/camera/IMG_0001.jpg',
    checksum: createHash('sha1').update(bytes).digest('hex'),
  });
  fakeTools.albums.push({
    id: 'album-own',
    name: 'Holidays',
    assets: [
      { id: own, fileName: 'IMG_0001.jpg', favorite: false, trashed: false },
    ],
  });
  failCameraUploadOf('A1');
  await failureOf('publish', 'lisbon', '--album', 'Holidays');
  const afterFailure = assetsOf('album-own');
  fakeTools.pause = undefined;
  fakeTools.late = undefined;
  return { afterFailure, again: await runOk('publish', 'lisbon') };
};

describe('a photo Immich took only part of', () => {
  it('leaves what the album had of the same file, once it is replaced', async () => {
    const { afterFailure, again } = await publishOverOwn();
    expect(afterFailure).toContain(own);
    expect(again).toMatchObject({ album: { id: 'album-own' }, published: 3 });
    await Bun.write(finalOf('A1'), 'another A1');
    const edited = await runOk('publish', 'lisbon', 'A1');
    expect(edited).toMatchObject({ published: 1, outdated: [] });
    expect(assetsOf('album-own')).toContain(own);
  });

  it('leaves what the album had of the same file, once it is taken out', async () => {
    const { afterFailure, again } = await publishOverOwn();
    expect(afterFailure).toContain(own);
    expect(again).toMatchObject({ album: { id: 'album-own' }, published: 3 });
    await runOk('take-out', 'lisbon', 'A1', '--because', 'It is blurred.');
    expect(assetsOf('album-own')).toContain(own);
    await Bun.write(finalOf('A1'), 'another A1');
    const edited = await runOk('publish', 'lisbon', 'A1');
    expect(edited).toMatchObject({ published: 1, outdated: [] });
    expect(assetsOf('album-own')).toContain(own);
  });

  it('leaves the upload of a photo published before it', async () => {
    await pickLisbon();
    await editLisbon();
    await copyFile(finalOf('A1'), finalOf('B'));
    failCameraUploadOf('B');
    await failureOf('publish', 'lisbon');
    expect(assetsOf('album-1')).toContain('asset-1');
  });

  it('leaves the upload of a photo published before it, each time', async () => {
    await pickLisbon();
    await editLisbon();
    await copyFile(finalOf('A1'), finalOf('B'));
    failCameraUploadOf('B');
    await failureOf('publish', 'lisbon');
    await failureOf('publish', 'lisbon');
    expect(assetsOf('album-1')).toContain('asset-1');
  });

  it('says so when it can’t be taken back out', async () => {
    await publishLisbon();
    await editLisbon('A2');
    // The upload of A2, the first after those publish sent.
    const asset = 'asset-7';
    failCameraUploadOf('A2', () => fakeTools.refused.add(asset));
    const [choice] = await whileServing(async (address) => {
      await choose(address, { photo: 'A2', wants: 'in' });
      return settled(address);
    });
    expect(choice?.failed).toContain(`${asset} is still in the album`);
    expect(assetsOf('album-1')).toContain(asset);
  });
});

/**
 * Publishes a version of B that Immich takes into the album and then neither
 * tags nor takes back out.
 */
const leaveB = async (version: string, asset: string) => {
  await Bun.write(finalOf('B'), version);
  fakeTools.pause = ({ args }) => {
    if (args[0] === 'tags' && args.includes(asset)) {
      fakeTools.refused.add(asset);
    }
  };
  await failureOf('publish', 'lisbon');
  fakeTools.pause = undefined;
  fakeTools.refused.clear();
};

const markInImmich = (asset: string) => {
  for (const album of fakeTools.albums) {
    album.assets = album.assets.map((one) =>
      one.id === asset ? { ...one, favorite: true } : one,
    );
  }
};

const removeInImmich = (asset: string) => {
  for (const album of fakeTools.albums) {
    album.assets = album.assets.filter(({ id }) => id !== asset);
  }
};

/** What the album shows, which leaves out what is in the trash. */
const shown = () =>
  (fakeTools.albums[0]?.assets ?? [])
    .filter(({ trashed }) => !trashed)
    .map(({ id, favorite }) => (favorite ? `${id} favorite` : id));

const because = ['--because', 'It is blurred.'];

// Publishing makes two assets a photo, so B is asset-3.
describe('a version that stayed in the album', () => {
  it('goes to the trash once the next one is published, with its mark', async () => {
    await publishLisbon();
    await leaveB('second B', 'asset-7');
    markInImmich('asset-7');
    await Bun.write(finalOf('B'), 'third B');
    const result = await runOk('publish', 'lisbon');
    expect(result).toMatchObject({
      published: 1,
      outdated: ['asset-3', 'asset-7'],
    });
    expect(fakeTools.trashed).toEqual(['asset-3', 'asset-7']);
    expect(shown()).toEqual(['asset-1', 'asset-5', 'asset-8 favorite']);
  });

  it('stays while no version after it is published whole', async () => {
    await pickLisbon();
    await editLisbon();
    await leaveB('first B', 'asset-3');
    await leaveB('second B', 'asset-5');
    await runOk('publish', 'lisbon', 'C');
    expect(fakeTools.trashed).toEqual([]);
    expect(shown()).toEqual(expect.arrayContaining(['asset-3', 'asset-5']));
    await Bun.write(finalOf('B'), 'third B');
    const result = await runOk('publish', 'lisbon');
    expect(result).toMatchObject({ outdated: ['asset-3', 'asset-5'] });
    expect(shown().filter((asset) => asset !== 'asset-1')).toHaveLength(2);
    expect(shown()).toContain('asset-1');
  });

  it('goes to the trash when the photo is the published one again', async () => {
    await publishLisbon();
    const published = await readFile(finalOf('B'));
    await leaveB('second B', 'asset-7');
    markInImmich('asset-7');
    await Bun.write(finalOf('B'), published);
    const result = await runOk('publish', 'lisbon');
    expect(result).toMatchObject({
      published: 0,
      alreadyThere: 3,
      outdated: ['asset-7'],
    });
    expect(shown()).toEqual(['asset-1', 'asset-3 favorite', 'asset-5']);
  });

  it('isn’t trashed for a published one that left the album', async () => {
    await publishLisbon();
    const published = await readFile(finalOf('B'));
    await leaveB('second B', 'asset-7');
    removeInImmich('asset-3');
    await Bun.write(finalOf('B'), published);
    const result = await runOk('publish', 'lisbon');
    expect(result).toMatchObject({ published: 1, outdated: ['asset-7'] });
    expect(shown()).toEqual(['asset-1', 'asset-5', 'asset-3']);
  });

  it.each([
    ['the same', undefined, 'asset-7'],
    ['the next', 'second A2', 'asset-8'],
  ])(
    'leaves %s version when the page undoes a swap',
    async (_, edited, asset) => {
      await publishLisbon();
      await editLisbon('A2');
      failCameraUploadOf('A2', () => fakeTools.refused.add('asset-7'));
      await failureOf('publish', 'lisbon', 'A2');
      fakeTools.pause = undefined;
      fakeTools.refused.clear();
      if (edited !== undefined) {
        await Bun.write(finalOf('A2'), edited);
      }
      fakeTools.refused.add('asset-1');
      const choices = await whileServing(async (address) => {
        await choose(address, {
          photo: 'A2',
          wants: 'in',
          instead: 'A1',
          because: 'A2 is sharper.',
        });
        return settled(address);
      });
      expect(choices).toHaveLength(2);
      fakeTools.refused.clear();
      await runOk('publish', 'lisbon', 'C');
      expect(shown()).toEqual(['asset-1', 'asset-3', 'asset-5', asset]);
    },
  );

  it.each([
    ['keepsake', () => runOk('take-out', 'lisbon', 'B', ...because)],
    ['the owner in Immich', async () => removeInImmich('asset-7')],
  ])(
    'stays in the library with its mark once %s took it out',
    async (_, takeOut) => {
      await publishLisbon();
      await leaveB('second B', 'asset-7');
      markInImmich('asset-7');
      await takeOut();
      await Bun.write(finalOf('B'), 'third B');
      await runOk('publish', 'lisbon', 'B');
      expect(fakeTools.trashed).toEqual(['asset-3']);
    },
  );

  it('is taken out with the photo', async () => {
    await publishLisbon();
    await leaveB('second B', 'asset-7');
    await leaveB('third B', 'asset-8');
    expect(shown()).toHaveLength(5);
    await runOk('take-out', 'lisbon', 'B', ...because);
    expect(shown()).toEqual(['asset-1', 'asset-5']);
  });
});
