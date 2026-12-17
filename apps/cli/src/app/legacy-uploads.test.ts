import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { createHash } from 'node:crypto';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BunServices } from '@effect/platform-bun';
import { ConfigProvider, Effect } from 'effect';
import { unpublish } from '../features/publish/unpublish.ts';
import type { PublishedPhoto } from '../shared/domain.ts';
import { openShoot } from '../shared/store.ts';
import { publishLisbon } from './choice-fixtures.ts';
import {
  editLisbon,
  fake,
  pickLisbon,
  runOk,
  setUp,
  shootFile,
  shootJson,
  tearDown,
} from './command-fixtures.ts';
import { fakeTools, fakeToolsLayer } from './fake-tools.ts';
import { inImmich } from './shared-album-fixtures.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const because = ['--because', 'It is blurred.'];

/**
 * Makes the shoot's publication one from before keepsake noted every upload:
 * only A1 is noted as published, and the uploads of B and C, which an older
 * publish found by their file's name, are taken on.
 */
const takenOn = async () => {
  const { made: _, ...publication } = await shootJson('publication.json');
  await writeFile(
    shootFile('publication.json'),
    JSON.stringify({
      ...publication,
      photos: publication.photos.filter(
        ({ photo }: { readonly photo: string }) => photo === 'A1',
      ),
      adopted: [
        { photo: 'B', asset: 'asset-3' },
        { photo: 'C', asset: 'asset-5' },
      ],
    }),
  );
};

const finalOf = (photo: string) =>
  shootFile('edits', photo, `${photo}-keepsake.jpg`);

const assetsOf = (album: string) =>
  (fakeTools.albums.find(({ id }) => id === album)?.assets ?? []).map(
    ({ id }) => id,
  );

/**
 * Makes every upload of the publication one from before keepsake noted what
 * it made: every upload counts as put there, and none as made.
 */
const allFromBefore = async (outdated: ReadonlyArray<string>) => {
  const { made: _, ...publication } = await shootJson('publication.json');
  await writeFile(
    shootFile('publication.json'),
    JSON.stringify({
      ...publication,
      photos: publication.photos.map((photo: Record<string, unknown>) => ({
        ...photo,
        added: true,
      })),
      outdated,
    }),
  );
};

describe('keepsake publish, after publishes that noted no owner', () => {
  it('takes out, and calls nothing outdated, what may be the owner’s', async () => {
    await pickLisbon();
    await editLisbon();
    // The owner has A1's finished file in an album already.
    const own = 'asset-own';
    fakeTools.library.push({
      id: own,
      file: '/camera/IMG_0001.jpg',
      checksum: createHash('sha1')
        .update(await readFile(finalOf('A1')))
        .digest('hex'),
    });
    fakeTools.albums.push({
      id: 'album-own',
      name: 'Holidays',
      assets: [
        { id: own, fileName: 'IMG_0001.jpg', favorite: false, trashed: false },
      ],
    });
    await runOk('publish', 'lisbon', '--album', 'Holidays');
    await allFromBefore(['asset-old']);
    await Bun.write(finalOf('A1'), 'another A1');
    const edited = await runOk('publish', 'lisbon', 'A1');
    expect(edited).toMatchObject({ published: 1, outdated: [] });
    expect(assetsOf('album-own')).toContain(own);
    // The owner asked for it to be out of the shoot's album.
    await runOk('take-out', 'lisbon', 'A1', ...because);
    expect(assetsOf('album-own')).not.toContain(own);
    const again = await runOk('publish', 'lisbon');
    expect(again).toMatchObject({ outdated: [] });
  });

  it('keeps what it took on in an album it leaves and comes back to', async () => {
    await publishLisbon();
    await takenOn();
    const first = fakeTools.albums[0]?.name ?? '';
    await runOk('publish', 'lisbon', '--album', 'Second');
    const back = await runOk('publish', 'lisbon', '--album', first);
    expect(back).toMatchObject({
      album: { id: 'album-1' },
      published: 2,
      alreadyThere: 1,
    });
    expect(assetsOf('album-1')).toEqual(['asset-1', 'asset-3', 'asset-5']);
    const { photos } = await shootJson('publication.json');
    expect(photos).toContainEqual(
      expect.objectContaining({ photo: 'B', asset: 'asset-3', added: true }),
    );
    expect(await shootJson('removed.json').catch(() => [])).toEqual([]);
  });
});

describe('keepsake take-out, of an upload taken on', () => {
  it('keeps it out when the shoot is published again', async () => {
    await publishLisbon();
    await takenOn();
    await runOk('take-out', 'lisbon', 'B', ...because);
    expect(inImmich()).not.toContain('asset-3');
    // C, which was taken on, is sent once more to be noted whole.
    const result = await runOk('publish', 'lisbon');
    expect(result).toMatchObject({ published: 1, alreadyThere: 1 });
    expect(inImmich()).not.toContain('asset-3');
    const [removed] = await shootJson('removed.json');
    expect(removed).toMatchObject({ photo: 'B', because: 'It is blurred.' });
  });
});

/** Takes a photo that was just published back out, as the page's undo does. */
const undo = (photo: string, before: PublishedPhoto | undefined) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* unpublish(yield* openShoot('lisbon'), photo, before);
    }).pipe(
      Effect.provide(fakeToolsLayer),
      Effect.provide(BunServices.layer),
      Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromDotEnvContents(
            `HOME=${fake.home}\nXDG_DATA_HOME=${join(fake.home, 'data')}`,
          ),
        ),
      ),
    ),
  );

describe('the page, undoing a publish', () => {
  it('leaves an upload that a photo taken on is too', async () => {
    await publishLisbon();
    await takenOn();
    const { photos } = await shootJson('publication.json');
    // A1 is published again as the same file as B, which was taken on.
    await copyFile(finalOf('B'), finalOf('A1'));
    await runOk('publish', 'lisbon', 'A1');
    await undo(
      'A1',
      photos.find((one: PublishedPhoto) => one.photo === 'A1'),
    );
    expect(assetsOf('album-1')).toContain('asset-3');
    expect((await shootJson('publication.json')).adopted).toContainEqual({
      photo: 'B',
      asset: 'asset-3',
    });
  });
});
