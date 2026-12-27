import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { createHash } from 'node:crypto';
import { copyFile, readFile } from 'node:fs/promises';
import { publishLisbon } from './choice-fixtures.ts';
import {
  editLisbon,
  pickLisbon,
  runOk,
  setUp,
  shootFile,
  shootJson,
  tearDown,
} from './command-fixtures.ts';
import { fakeTools } from './fake-tools.ts';
import { editLater, laterFinal } from './shared-album-fixtures.ts';

// What an album shows of a photo's earlier version that can't go to the
// trash once a new one is published to it.

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const assetsOf = (album: string) =>
  (fakeTools.albums.find(({ id }) => id === album)?.assets ?? []).map(
    ({ id }) => id,
  );

const finalOf = (photo: string) =>
  shootFile('edits', photo, `${photo}-keepsake.jpg`);

const editAgain = (photo: string, version = 'another') =>
  Bun.write(finalOf(photo), `${version} ${photo}`);

const publishedOf = async (photo: string) =>
  (await shootJson('publication.json')).photos.find(
    (one: { readonly photo: string }) => one.photo === photo,
  );

/** B's first upload, which both albums show when B is edited again. */
const first = 'asset-3';

const publishToTwo = async () => {
  await publishLisbon();
  await runOk('publish', 'lisbon', '--album', 'Second');
  await editAgain('B');
};

/** The owner takes an upload out of an album in Immich, or puts it in. */
const takeFrom = (id: string, asset: string) => {
  const album = fakeTools.albums.find((one) => one.id === id);
  if (album !== undefined) {
    album.assets = album.assets.filter((one) => one.id !== asset);
  }
};

const putInto = (id: string, asset: string) => {
  takeFrom(id, asset);
  const album = fakeTools.albums.find((one) => one.id === id);
  if (album !== undefined) {
    album.assets = [
      ...album.assets,
      {
        id: asset,
        fileName: 'B-keepsake.jpg',
        favorite: false,
        trashed: false,
      },
    ];
  }
};

const publishFirst = () => runOk('publish', 'lisbon', '--album', 'Lisbon');

/** Puts A1's finished file into the owner's library before keepsake does. */
const ownA1 = async () => {
  await pickLisbon();
  await editLisbon();
  fakeTools.library.push({
    id: 'asset-own',
    file: '/camera/IMG_0001.jpg',
    checksum: createHash('sha1')
      .update(await readFile(finalOf('A1')))
      .digest('hex'),
  });
};

describe('keepsake publish, of a photo whose earlier version another album shows', () => {
  it('takes the earlier version out of the album, not out of the other', async () => {
    await publishToTwo();
    const result = await publishFirst();
    expect(result).toMatchObject({
      published: 1,
      outdated: [],
      stillInAlbum: [],
    });
    expect(assetsOf('album-1')).toHaveLength(3);
    expect(assetsOf('album-1')).not.toContain(first);
    expect(assetsOf('album-2')).toContain(first);
    expect(fakeTools.trashed).toEqual([]);
  });

  it('trashes it once the other album has the new version too', async () => {
    await publishToTwo();
    await publishFirst();
    const result = await runOk('publish', 'lisbon', '--album', 'Second');
    expect(result).toMatchObject({ outdated: [first], stillInAlbum: [] });
    expect(fakeTools.trashed).toEqual([first]);
    expect(assetsOf('album-2')).toHaveLength(4);
  });

  it('names it while Immich doesn’t take it out, and tries again', async () => {
    await publishToTwo();
    fakeTools.refused.add(first);
    const refused = await publishFirst();
    expect(refused.stillInAlbum).toEqual([
      {
        photo: 'B',
        asset: first,
        because: expect.stringContaining('Immich did not take it out'),
      },
    ]);
    expect(assetsOf('album-1')).toContain(first);
    fakeTools.refused.clear();
    expect(await publishFirst()).toMatchObject({
      published: 0,
      stillInAlbum: [],
    });
    expect(assetsOf('album-1')).not.toContain(first);
  });

  it('leaves it there when the owner puts it back', async () => {
    await publishToTwo();
    await publishFirst();
    putInto('album-1', first);
    expect(await publishFirst()).toMatchObject({ stillInAlbum: [] });
    expect(assetsOf('album-1')).toContain(first);
  });
});

describe('keepsake publish, of another photo', () => {
  it('leaves an earlier version that is all the album has of a photo', async () => {
    await publishToTwo();
    fakeTools.refused.add(first);
    await publishFirst();
    fakeTools.refused.clear();
    takeFrom('album-1', (await publishedOf('B')).asset);
    await runOk('publish', 'lisbon', 'A1');
    expect(assetsOf('album-1')).toContain(first);
  });

  it('leaves an earlier version the owner restored from the trash', async () => {
    await publishLisbon();
    await editAgain('B');
    expect(await runOk('publish', 'lisbon')).toMatchObject({
      outdated: [first],
    });
    putInto('album-1', first);
    await runOk('publish', 'lisbon', 'A1');
    expect(assetsOf('album-1')).toContain(first);
  });
});

describe('keepsake publish, of a photo whose earlier version stays in the album', () => {
  it('names one that was in the library before', async () => {
    await ownA1();
    await runOk('publish', 'lisbon');
    await editAgain('A1');
    const result = await runOk('publish', 'lisbon');
    expect(result).toMatchObject({
      outdated: [],
      stillInAlbum: [{ photo: 'A1', asset: 'asset-own' }],
    });
    expect(assetsOf('album-1')).toContain('asset-own');
  });

  it('names one the album had before, until it is gone', async () => {
    await ownA1();
    fakeTools.albums.push({
      id: 'album-own',
      name: 'Holidays',
      assets: [
        {
          id: 'asset-own',
          fileName: 'IMG_0001.jpg',
          favorite: false,
          trashed: false,
        },
      ],
    });
    await runOk('publish', 'lisbon', '--album', 'Holidays');
    await editAgain('A1');
    const stillInAlbum = [{ photo: 'A1', asset: 'asset-own' }];
    expect(await runOk('publish', 'lisbon')).toMatchObject({ stillInAlbum });
    await editAgain('A1', 'a third');
    expect(await runOk('publish', 'lisbon')).toMatchObject({ stillInAlbum });
    takeFrom('album-own', 'asset-own');
    expect(await runOk('publish', 'lisbon')).toMatchObject({
      stillInAlbum: [],
    });
    expect((await publishedOf('A1')).found).toEqual([]);
  });

  it('doesn’t trash one the owner put into another album', async () => {
    await publishLisbon();
    fakeTools.albums.push({ id: 'album-2', name: 'Second', assets: [] });
    putInto('album-2', first);
    await runOk('publish', 'lisbon', '--album', 'Second');
    await editAgain('B');
    expect(await runOk('publish', 'lisbon')).toMatchObject({
      stillInAlbum: [{ photo: 'B', asset: first }],
    });
    expect(await publishFirst()).toMatchObject({
      outdated: [],
      stillInAlbum: [],
    });
    expect(assetsOf('album-1')).not.toContain(first);
    expect(assetsOf('album-2')).toContain(first);
    expect(fakeTools.trashed).toEqual([]);
  });

  it('doesn’t trash one that another shoot found in its album', async () => {
    await publishLisbon();
    fakeTools.albums.push({ id: 'album-2', name: 'Second', assets: [] });
    putInto('album-2', first);
    await editLater((photo) => copyFile(finalOf(photo), laterFinal(photo)));
    await runOk('publish', 'later', '--album', 'Second');
    await Bun.write(laterFinal('B'), 'later B');
    await runOk('publish', 'later');
    await editAgain('B');
    await runOk('publish', 'lisbon');
    expect(assetsOf('album-1')).not.toContain(first);
    expect(assetsOf('album-2')).toContain(first);
    expect(fakeTools.trashed).toEqual([]);
  });

  it('names one that is another shoot’s photo there', async () => {
    await publishLisbon();
    await editLater((photo) => copyFile(finalOf(photo), laterFinal(photo)));
    await runOk('publish', 'later');
    await editAgain('B');
    expect(await runOk('publish', 'lisbon')).toMatchObject({
      outdated: [],
      stillInAlbum: [
        {
          photo: 'B',
          asset: first,
          because: 'Another shoot published it to this album too.',
        },
      ],
    });
    expect(assetsOf('album-1')).toContain(first);
  });

  it('doesn’t name one that is another photo of the shoot now', async () => {
    await pickLisbon();
    await editLisbon();
    await copyFile(finalOf('A1'), finalOf('B'));
    await runOk('publish', 'lisbon');
    await editAgain('B');
    const result = await runOk('publish', 'lisbon');
    expect(result).toMatchObject({ outdated: [], stillInAlbum: [] });
    expect(assetsOf('album-1')).toHaveLength(3);
  });
});

describe('keepsake publish, of a photo whose earlier version the owner put into another album', () => {
  it('keeps one in an album keepsake never published to, and tells it once', async () => {
    await publishLisbon();
    fakeTools.albums.push({ id: 'album-own', name: 'Best of', assets: [] });
    putInto('album-own', first);
    await editAgain('B');
    const kept = {
      outdated: [],
      stillInAlbum: [],
      inOtherAlbums: [{ asset: first, albums: ['Best of'] }],
      trashFailed: null,
    };
    expect(await runOk('publish', 'lisbon')).toMatchObject(kept);
    expect(assetsOf('album-1')).toHaveLength(3);
    expect(assetsOf('album-1')).not.toContain(first);
    expect(await runOk('publish', 'lisbon')).toMatchObject({
      outdated: [],
      inOtherAlbums: [],
    });
    expect(assetsOf('album-own')).toContain(first);
    expect(fakeTools.trashed).toEqual([]);
  });

  it('keeps one the owner put back into an album keepsake published to', async () => {
    await publishToTwo();
    await publishFirst();
    putInto('album-1', first);
    expect(await runOk('publish', 'lisbon', '--album', 'Second')).toMatchObject(
      {
        outdated: [],
        inOtherAlbums: [{ asset: first, albums: ['Lisbon'] }],
      },
    );
    expect(assetsOf('album-1')).toContain(first);
    expect(assetsOf('album-2')).not.toContain(first);
    expect(fakeTools.trashed).toEqual([]);
  });

  it('trashes the others while Immich doesn’t say which albums show one', async () => {
    await publishLisbon();
    await editAgain('A1');
    await editAgain('B');
    const { asset } = await publishedOf('A1');
    fakeTools.killedBy = ({ args }) =>
      args[0] === 'show' && args[1] === first ? 'SIGKILL' : undefined;
    expect(await runOk('publish', 'lisbon')).toMatchObject({
      outdated: [asset, first],
      trashFailed: expect.stringMatching(new RegExp(`^${first} stays: `, 'u')),
    });
    expect(fakeTools.trashed).toEqual([asset]);
    fakeTools.killedBy = undefined;
    expect(await runOk('publish', 'lisbon')).toMatchObject({
      outdated: [first],
      trashFailed: null,
    });
    expect(fakeTools.trashed).toEqual([asset, first]);
  });
});
