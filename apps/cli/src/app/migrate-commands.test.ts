import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { publishLisbon } from './choice-fixtures.ts';
import {
  failureOf,
  runOk,
  setUp,
  shootFile,
  shootJson,
  tearDown,
} from './command-fixtures.ts';
import { fakeTools } from './fake-tools.ts';
import { whileHeld } from './lock-fixtures.ts';
import { handedOver, mark } from './mark-fixtures.ts';
import { editLater, laterFile, laterFinal } from './shared-album-fixtures.ts';

// Made-up records in the shapes older versions of keepsake saved.

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

/**
 * Makes the shoot's publication one from before keepsake kept the album's
 * id, noted every upload, what it made and whether it put an upload there:
 * it notes only
 * A1, and `album.json` names B and C by their file.
 */
const publicationFromBefore = async () => {
  const {
    namesAdopted: _,
    albumId: _id,
    made: _made,
    ...publication
  } = await shootJson('publication.json');
  await writeFile(
    shootFile('publication.json'),
    JSON.stringify({
      ...publication,
      photos: publication.photos
        .filter(({ photo }: { readonly photo: string }) => photo === 'A1')
        .map(({ added: _a, ...photo }: Record<string, unknown>) => photo),
    }),
  );
};

/** Makes the later shoot's publication name no album, nor its album.json. */
const laterWithoutAlbum = async () => {
  const { albumId: _, ...later } = JSON.parse(
    await readFile(laterFile('publication.json'), 'utf8'),
  );
  await writeFile(laterFile('publication.json'), JSON.stringify(later));
  await rm(laterFile('album.json'));
};

const photosCalls = () =>
  fakeTools.runs.filter(({ command }) => command === 'photos');

describe('keepsake migrate, with a publication from before', () => {
  it('notes the album, takes on what album.json named and notes uploads as put there', async () => {
    await publishLisbon();
    await publicationFromBefore();
    expect(await runOk('migrate', '--check')).toEqual({
      left: {
        lisbon: {
          publicationWithoutAlbumId: 1,
          publicationNotTakenOn: 1,
          uploadsWithoutAdded: 1,
        },
      },
    });
    expect(await runOk('migrate')).toEqual({ busy: [], left: {} });
    const publication = await shootJson('publication.json');
    expect(publication).toMatchObject({
      albumId: 'album-1',
      namesAdopted: true,
      photos: [expect.objectContaining({ photo: 'A1', added: true })],
      adopted: [
        { photo: 'B', asset: 'asset-3' },
        { photo: 'C', asset: 'asset-5' },
      ],
    });
    // What it took on doesn't count as made by keepsake.
    expect(publication.made).toBeUndefined();
    const migrated = await readFile(shootFile('publication.json'), 'utf8');
    fakeTools.runs = [];
    expect(await runOk('migrate')).toEqual({ busy: [], left: {} });
    expect(await readFile(shootFile('publication.json'), 'utf8')).toBe(
      migrated,
    );
    expect(photosCalls()).toEqual([]);
  });

  it('changes nothing and asks Immich nothing with --check', async () => {
    await publishLisbon();
    await publicationFromBefore();
    const before = await readFile(shootFile('publication.json'), 'utf8');
    fakeTools.runs = [];
    await runOk('migrate', '--check');
    expect(await readFile(shootFile('publication.json'), 'utf8')).toBe(before);
    expect(photosCalls()).toEqual([]);
  });

  it('goes on where it stopped while Immich was away', async () => {
    await publishLisbon();
    await publicationFromBefore();
    fakeTools.broken.add('album-1');
    await failureOf('migrate');
    const halfWay = await shootJson('publication.json');
    expect(halfWay.albumId).toBe('album-1');
    expect(halfWay.namesAdopted).toBeUndefined();
    expect(halfWay.adopted).toBeUndefined();
    fakeTools.broken.clear();
    expect(await runOk('migrate')).toEqual({ busy: [], left: {} });
    expect((await shootJson('publication.json')).adopted).toHaveLength(2);
  });

  it('takes on nothing of an own album that is gone', async () => {
    await publishLisbon();
    await publicationFromBefore();
    fakeTools.albums = [];
    expect(await runOk('migrate')).toEqual({ busy: [], left: {} });
    const publication = await shootJson('publication.json');
    expect(publication.namesAdopted).toBe(true);
    expect(publication.adopted).toBeUndefined();
  });

  it('leaves a shoot that another command holds for the next run', async () => {
    await publishLisbon();
    await publicationFromBefore();
    const result = await whileHeld(() => runOk('migrate'));
    expect(result).toEqual({
      busy: ['lisbon'],
      left: {
        lisbon: {
          publicationWithoutAlbumId: 1,
          publicationNotTakenOn: 1,
          uploadsWithoutAdded: 1,
        },
      },
    });
    expect(await runOk('migrate')).toEqual({ busy: [], left: {} });
  });
});

describe('keepsake migrate, with albums it can’t tell yet', () => {
  it('waits for a shared album that is missing, as it may be shared again', async () => {
    await publishLisbon();
    await publicationFromBefore();
    const { owned: _, ...publication } = await shootJson('publication.json');
    await writeFile(shootFile('publication.json'), JSON.stringify(publication));
    const shared = fakeTools.albums;
    fakeTools.albums = [];
    expect(await runOk('migrate')).toEqual({
      busy: [],
      left: { lisbon: { publicationNotTakenOn: 1 } },
    });
    fakeTools.albums = shared;
    expect(await runOk('migrate')).toEqual({ busy: [], left: {} });
    expect((await shootJson('publication.json')).adopted).toHaveLength(2);
  });

  it('takes on what another shoot published elsewhere, once that shoot’s album is known', async () => {
    await publishLisbon();
    await editLater((photo) => Bun.write(laterFinal(photo), `later ${photo}`));
    await runOk('publish', 'later', 'C', '--album', 'Elsewhere');
    // The later shoot's record names no album, so its C counts for every
    // album until its album is known.
    await laterWithoutAlbum();
    await publicationFromBefore();
    const held = await whileHeld(() => runOk('migrate'), 'later');
    expect(held.busy).toEqual(['later']);
    expect(held.left.lisbon).toEqual({ publicationNotTakenOn: 1 });
    expect(await runOk('migrate')).toEqual({ busy: [], left: {} });
    expect((await shootJson('publication.json')).adopted).toEqual([
      { photo: 'B', asset: 'asset-3' },
      { photo: 'C', asset: 'asset-5' },
    ]);
  });

  it('looks for each album when it settles it, as another may have come meanwhile', async () => {
    await publishLisbon();
    await editLater((photo) => Bun.write(laterFinal(photo), `later ${photo}`));
    await runOk('publish', 'later', 'C');
    await laterWithoutAlbum();
    await publicationFromBefore();
    await rm(shootFile('album.json'));
    // Once the first shoot looked, a publish makes another album of the name.
    fakeTools.late = ({ command, args }) => {
      const [album] = fakeTools.albums;
      if (
        command === 'photos' &&
        args[0] === 'albums' &&
        args[1] === 'list' &&
        album !== undefined &&
        fakeTools.albums.length === 1
      ) {
        fakeTools.albums.push({ ...album, id: 'album-2', assets: [] });
      }
    };
    const { left } = await runOk('migrate');
    const albumIds = [
      (await shootJson('publication.json')).albumId,
      JSON.parse(await readFile(laterFile('publication.json'), 'utf8')).albumId,
    ];
    expect(albumIds.toSorted()).toEqual(['album-1', undefined]);
    expect(
      [left.lisbon, left.later].filter(
        (kinds) => kinds?.publicationWithoutAlbumId === 1,
      ),
    ).toHaveLength(1);
  });

  it('leaves the album unknown where Immich has no single album of its name', async () => {
    await publishLisbon();
    await publicationFromBefore();
    await rm(shootFile('album.json'));
    const [album] = fakeTools.albums;
    if (album !== undefined) {
      fakeTools.albums.push({ ...album, id: 'album-2', assets: [] });
    }
    expect(await runOk('migrate')).toEqual({
      busy: [],
      // Taken on once a publish finds the album.
      left: {
        lisbon: { publicationWithoutAlbumId: 1, publicationNotTakenOn: 1 },
      },
    });
    const publication = await shootJson('publication.json');
    expect(publication.albumId).toBeUndefined();
    expect(publication.photos[0].added).toBe(true);
  });
});

describe('keepsake migrate, with marks of kinds from before', () => {
  it('moves marks the page acted on out of the marks, and keeps their hand-overs', async () => {
    await publishLisbon();
    await mark('out1', { kind: 'take-out' });
    await mark('edit1', { kind: 'change' });
    await mark('edit2');
    const handOver = await readFile(shootFile('hand-overs', 'for-out1.json'));
    expect(await runOk('migrate')).toEqual({ busy: [], left: {} });
    expect(existsSync(shootFile('marks', 'out1.json'))).toBe(false);
    expect(await shootJson('retired-marks', 'out1.json')).toMatchObject({
      id: 'out1',
      kind: 'take-out',
    });
    expect(await readFile(shootFile('hand-overs', 'for-out1.json'))).toEqual(
      handOver,
    );
    const { marks } = await runOk('marks', 'lisbon', '--all');
    expect(marks.map(({ id }: { readonly id: string }) => id)).toEqual([
      'edit1',
      'edit2',
    ]);
  });

  it('keeps marks that are not handed over yet, and their hand-overs', async () => {
    await publishLisbon();
    await mark('in1', { kind: 'put-in', handedOverAt: null });
    await handedOver('later', { marks: ['in1'] });
    expect(await runOk('migrate', '--check')).toEqual({
      left: { lisbon: { marksOfOldKinds: 1 } },
    });
    await runOk('migrate');
    expect(await shootJson('retired-marks', 'in1.json')).toMatchObject({
      kind: 'put-in',
    });
    expect((await shootJson('hand-overs', 'later.json')).marks).toEqual([
      'in1',
    ]);
  });
});

const fault = {
  box: { left: 0.1, top: 0.1, right: 0.2, bottom: 0.2 },
  what: 'A melted hand',
  kind: 'people',
  serious: true,
  rightInOriginal: true,
};

describe('keepsake migrate, with edits and inspections from before', () => {
  it('notes what the edit took out, apart from what was on a face', async () => {
    await publishLisbon();
    const { removed: _, ...record } = await shootJson(
      'edits',
      'A1',
      'edit.json',
    );
    await writeFile(
      shootFile('edits', 'A1', 'edit.json'),
      JSON.stringify({ ...record, version: 'ai' }),
    );
    const chair = {
      what: 'a chair',
      box: { left: 0.6, top: 0.6, right: 0.8, bottom: 0.8 },
    };
    const glasses = {
      what: 'glasses',
      box: { left: 0.1, top: 0.1, right: 0.2, bottom: 0.2 },
    };
    await writeFile(
      shootFile('edits', 'A1', 'removals.json'),
      JSON.stringify([chair, glasses]),
    );
    await writeFile(
      shootFile('edits', 'A1', 'people.json'),
      JSON.stringify([
        {
          face: { left: 0.05, top: 0.05, right: 0.25, bottom: 0.25 },
          outline: [],
        },
      ]),
    );
    expect(await runOk('migrate', '--check')).toEqual({
      left: { lisbon: { editsWithoutRemoved: 1 } },
    });
    await runOk('migrate');
    expect(await shootJson('edits', 'A1', 'edit.json')).toEqual({
      ...record,
      version: 'ai',
      removed: [chair],
    });
  });

  it('notes that the original has none of the faults that were not asked about', async () => {
    await publishLisbon();
    await writeFile(
      shootFile('edits', 'A1', 'version-7-faults.json'),
      JSON.stringify({
        found: [fault],
        left: [{ ...fault, inOriginal: true }],
      }),
    );
    await writeFile(
      shootFile('edits', 'A1', 'version-7-inspection-0.json'),
      JSON.stringify([fault]),
    );
    await Bun.write(
      shootFile('edits', 'B', 'correction', 'version-2-inspection-1.json'),
      JSON.stringify([fault]),
    );
    expect(await runOk('migrate', '--check')).toEqual({
      left: { lisbon: { inspectionsWithoutInOriginal: 3 } },
    });
    await runOk('migrate');
    expect(await shootJson('edits', 'A1', 'version-7-faults.json')).toEqual({
      found: [{ ...fault, inOriginal: false }],
      left: [{ ...fault, inOriginal: true }],
    });
    expect(
      await shootJson('edits', 'A1', 'version-7-inspection-0.json'),
    ).toEqual([{ ...fault, inOriginal: false }]);
    expect(
      await shootJson(
        'edits',
        'B',
        'correction',
        'version-2-inspection-1.json',
      ),
    ).toEqual([{ ...fault, inOriginal: false }]);
  });
});
