import { Effect, Option, Path } from 'effect';
import {
  Album,
  Publication,
  type PublishedPhoto,
  type SendingPhoto,
} from './domain.ts';
import {
  type Asset,
  albumAssets,
  albumNameKey,
  albumsNamed,
  listAlbums,
  type NamedAlbum,
} from './immich.ts';
import { withAlbum, withAlbumName } from './lock.ts';
import {
  type AlbumRecord,
  isAnyOtherAlbumUnknown,
  readPublication,
  uploadsOf,
  uploadsOfOthers,
  withUploads,
} from './publication.ts';
import {
  type OpenShoot,
  readJson,
  type ShootFiles,
  writeJson,
} from './store.ts';

// Publishes from before keepsake noted every upload found the shoot's photos
// in the album by their file's name, and `album.json` kept what they found.
// Those uploads are taken on once, by the same name, where nothing else in
// the album may be the photo; after that, nothing is found by name, so a
// photo taken out of the album stays out.

/**
 * The record with the uploads `album.json` named by their file's name taken
 * on, noted in the shoot's publication together with that it was done. An
 * upload is taken on when it is in the album now as `<photo>-keepsake.jpg`,
 * the shoot has that photo, and no other shoot published a photo of that
 * name, or that upload, to the album.
 */
export const adoptNamed = Effect.fn('adoptNamed')(function* (
  open: OpenShoot,
  record: AlbumRecord,
  {
    albumId,
    assets,
    before,
  }: {
    readonly albumId: string;
    /** What the album has in Immich now. */
    readonly assets: ReadonlyArray<Asset>;
    /** What `album.json` said the album had. */
    readonly before: Album | null;
  },
) {
  const published = yield* readPublication(open);
  if (
    published === null ||
    published.namesAdopted === true ||
    published.albumId !== albumId
  ) {
    return record;
  }
  const path = yield* Path.Path;
  const known = uploadsOf(record);
  const isKnown = ({ photo, asset }: { photo: string; asset: string }) =>
    known.some((one) => one.photo === photo || one.asset === asset);
  const fileOf = new Map(assets.map(({ id, fileName }) => [id, fileName]));
  const named = (before?.id === albumId ? before.photos : []).filter(
    (one) =>
      !isKnown(one) &&
      open.photos.has(one.photo) &&
      fileOf.get(one.asset) === path.basename(open.files.edit(one.photo).final),
  );
  const others = named.length === 0 ? null : yield* uploadsOfOthers(open);
  const adopted = [
    ...(record.adopted ?? []),
    ...named.flatMap(({ photo, asset }) =>
      others?.hasPhoto(albumId, photo) === true ||
      others?.inAlbum(albumId, asset) === true
        ? []
        : [{ photo, asset }],
    ),
  ];
  yield* writeJson(Publication, open.files.publication, {
    ...withUploads(published, albumId, ({ sending }) => ({
      sending,
      adopted,
    })),
    namesAdopted: true,
  });
  return { ...record, adopted };
});

/**
 * Takes on what `album.json` named of the album the shoot published to last,
 * before a publish to another album forgets what it read of it. Nothing is
 * taken on of an album that is gone.
 */
export const adoptBeforeLeaving = (
  open: OpenShoot,
  albums: ReadonlyArray<NamedAlbum>,
) =>
  Effect.gen(function* () {
    const published = yield* readPublication(open);
    const albumId = published?.albumId;
    if (
      published === null ||
      albumId === undefined ||
      published.namesAdopted === true ||
      !albums.some(({ id }) => id === albumId)
    ) {
      return;
    }
    const before = Option.getOrNull(yield* readJson(Album, open.files.album));
    const assets = yield* albumAssets(albumId);
    yield* adoptNamed(open, published, { albumId, assets, before });
  }).pipe(withAlbum(open.files));

// `keepsake migrate` writes out what the readers above and in
// `publication.ts` take a publication from before to mean, so that they can
// go once no installation has such a record.

type Uploads = {
  readonly photos: ReadonlyArray<PublishedPhoto>;
  readonly sending?: ReadonlyArray<SendingPhoto> | undefined;
};

const uploadsWithoutAdded = ({ photos, sending }: Uploads) =>
  [...photos, ...(sending ?? [])].filter(({ added }) => added === undefined)
    .length;

/** What of the shoot's publication, as it is saved, is of a shape from before. */
export const countOldPublication = Effect.fn('countOldPublication')(function* (
  files: ShootFiles,
) {
  const published = Option.getOrNull(
    yield* readJson(Publication, files.publication),
  );
  return published === null
    ? {
        publicationWithoutAlbumId: 0,
        publicationNotTakenOn: 0,
        uploadsWithoutAdded: 0,
      }
    : {
        publicationWithoutAlbumId: published.albumId === undefined ? 1 : 0,
        publicationNotTakenOn: published.namesAdopted === true ? 0 : 1,
        uploadsWithoutAdded: [published, ...(published.elsewhere ?? [])]
          .map(uploadsWithoutAdded)
          .reduce((sum, count) => sum + count, 0),
      };
});

/** Notes as put there an upload from before keepsake noted whether it was. */
const withAdded = <U extends { readonly added?: boolean | undefined }>(
  uploads: ReadonlyArray<U>,
) =>
  uploads.map((one) =>
    one.added === undefined ? { ...one, added: true } : one,
  );

const allAdded = <R extends Uploads>(record: R): R => ({
  ...record,
  photos: withAdded(record.photos),
  ...(record.sending === undefined
    ? {}
    : { sending: withAdded(record.sending) }),
});

/**
 * Notes the album's id as `readPublication` reads it, or as the one album of
 * its name in Immich, and every upload without the flag as put there. The
 * album is looked for while no publish looks for or makes one of its name,
 * as a publish does. A record whose album keepsake can't tell keeps it
 * unknown. Run it while the shoot, its choice, the uploads and its album
 * are held.
 */
export const settleOldPublication = Effect.fn('settleOldPublication')(
  function* (open: OpenShoot) {
    const read = yield* readPublication(open);
    const counts = yield* countOldPublication(open.files);
    if (
      read === null ||
      counts.publicationWithoutAlbumId + counts.uploadsWithoutAdded === 0
    ) {
      return;
    }
    yield* Effect.gen(function* () {
      const named =
        read.albumId === undefined
          ? albumsNamed(yield* listAlbums, read.album)
          : [];
      const albumId =
        read.albumId ?? (named.length === 1 ? named[0]?.id : undefined);
      yield* writeJson(Publication, open.files.publication, {
        ...allAdded(read),
        ...(albumId === undefined ? {} : { albumId }),
        ...(read.elsewhere === undefined
          ? {}
          : { elsewhere: read.elsewhere.map(allAdded) }),
      });
    }).pipe(withAlbumName(open.files, albumNameKey(read.album)));
  },
);

/**
 * Takes on the uploads `album.json` named as `adoptNamed` does, from what the
 * album has in Immich now, once every publication's album is settled. It
 * waits while the album is unknown, while another shoot's album is, since
 * that shoot's uploads then count for every album, and while the album is
 * missing from Immich without being the account's own, as its owner may
 * share it again. An own album that is gone has nothing to take on. Run it
 * while the shoot, its choice, the uploads and its album are held.
 */
export const adoptOldPublication = Effect.fn('adoptOldPublication')(function* (
  open: OpenShoot,
  albums: ReadonlyArray<NamedAlbum>,
) {
  const published = yield* readPublication(open);
  const albumId = published?.albumId;
  if (
    published === null ||
    published.namesAdopted === true ||
    albumId === undefined ||
    (yield* isAnyOtherAlbumUnknown(open))
  ) {
    return;
  }
  if (!albums.some(({ id }) => id === albumId)) {
    if (published.owned === true) {
      yield* writeJson(Publication, open.files.publication, {
        ...published,
        namesAdopted: true,
      });
    }
    return;
  }
  const before = Option.getOrNull(yield* readJson(Album, open.files.album));
  const assets = yield* albumAssets(albumId);
  yield* adoptNamed(open, published, { albumId, assets, before });
});
