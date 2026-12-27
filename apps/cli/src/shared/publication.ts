import { Effect, Option } from 'effect';
import {
  type AdoptedPhoto,
  Publication,
  type PublishedPhoto,
  type SendingPhoto,
} from './domain.ts';
import {
  type OpenShoot,
  readJson,
  type ShootFiles,
  shootFiles,
  shootNames,
} from './store.ts';

const readPublicationOf = (files: ShootFiles) =>
  Effect.map(readJson(Publication, files.publication), Option.getOrNull);

/** What keepsake published of the shoot. */
export const readPublication = (open: OpenShoot) =>
  readPublicationOf(open.files);

/** What keepsake published to one album. */
export type AlbumRecord = {
  readonly album: string;
  readonly albumId: string;
  readonly owned?: boolean | undefined;
  readonly photos: ReadonlyArray<PublishedPhoto>;
  readonly sending?: ReadonlyArray<SendingPhoto> | undefined;
  readonly adopted?: ReadonlyArray<AdoptedPhoto> | undefined;
};

/** What went to each album keepsake knows of, the last one first. */
export const albumsOf = (
  published: Publication | null,
): ReadonlyArray<AlbumRecord> =>
  published === null
    ? []
    : [
        {
          album: published.album,
          albumId: published.albumId,
          owned: published.owned,
          photos: published.photos,
          sending: published.sending,
          adopted: published.adopted,
        },
        ...(published.elsewhere ?? []),
      ];

/** An upload of a photo, and whether the shoot put it into the album. */
export type Upload = {
  readonly photo: string;
  readonly asset: string;
  readonly added: boolean;
};

/** An upload taken on, which counts as put there by the shoot. */
export const takenOn = (one: AdoptedPhoto): Upload => ({ ...one, added: true });

/** The uploads keepsake knows to be photos of the album, and which ones. */
export const uploadsOf = (record: AlbumRecord): ReadonlyArray<Upload> => [
  ...record.photos,
  ...(record.adopted ?? []).map(takenOn),
  ...(record.sending ?? []),
];

/**
 * The assets keepsake made for the shoot, in any album, which alone it may
 * call outdated. Uploads from before it noted them count as the owner's.
 */
export const madeFor = (published: Publication | null) =>
  new Set(published?.made ?? []);

/** Whether the shoot put the asset into this album, as some photo of it. */
export const isPutInto = (
  published: Publication | null,
  albumId: string,
  asset: string,
) =>
  albumsOf(published).some(
    (record) =>
      record.albumId === albumId &&
      uploadsOf(record).some((one) => one.asset === asset && one.added),
  );

/** The uploads an album had before the shoot sent them, which stay in it. */
const foundIn = (record: AlbumRecord) =>
  record.photos.flatMap(({ found }) => found ?? []);

/** The camera's originals that keepsake stacked the photos on. */
const camerasOf = (record: AlbumRecord) =>
  record.photos.map(({ cameraAsset }) => cameraAsset);

/**
 * The uploads that are a photo of some album now, which are not outdated, the
 * camera's originals of those, as Immich has a file once, and the uploads an
 * album had before the shoot sent them, which stay in it.
 */
export const assetsInUse = (published: Publication) =>
  new Set(
    albumsOf(published).flatMap((record) => [
      ...uploadsOf(record).map(({ asset }) => asset),
      ...camerasOf(record),
      ...foundIn(record),
    ]),
  );

type Uploads = Pick<AlbumRecord, 'sending' | 'adopted'>;

/** Leaves out a list that is empty, as records without it have none. */
export const listed = ({ sending, adopted }: Uploads): Uploads => ({
  ...(sending === undefined || sending.length === 0 ? {} : { sending }),
  ...(adopted === undefined || adopted.length === 0 ? {} : { adopted }),
});

/**
 * Changes what is noted of the uploads still on their way to one album, or
 * taken on in it, as the album may be the current one or an earlier one.
 */
export const withUploads = (
  publication: Publication,
  albumId: string,
  change: (uploads: Uploads) => Uploads,
): Publication => {
  const changed = <R extends Uploads>(record: R) => {
    const { sending, adopted, ...rest } = record;
    return { ...rest, ...listed(change({ sending, adopted })) };
  };
  if (publication.albumId === albumId) {
    return changed(publication);
  }
  return {
    ...publication,
    elsewhere: (publication.elsewhere ?? []).map((record) =>
      record.albumId === albumId ? changed(record) : record,
    ),
  };
};

/** Adds to a set kept under a key. */
const addTo = <K>(
  sets: Map<K, Set<string>>,
  key: K,
  values: ReadonlyArray<string>,
) => {
  const set = sets.get(key) ?? new Set<string>();
  for (const value of values) {
    set.add(value);
  }
  sets.set(key, set);
};

/**
 * What the other shoots published, by album, since shoots of one place share
 * an album and Immich keeps a file only once.
 */
export const uploadsOfOthers = Effect.fn('uploadsOfOthers')(function* (
  open: OpenShoot,
) {
  const names = (yield* shootNames).filter((name) => name !== open.shoot.name);
  const records = yield* Effect.forEach(names, (name) =>
    Effect.flatMap(shootFiles(name), (files) =>
      Effect.map(readPublicationOf(files), albumsOf),
    ),
  );
  const assets = new Map<string, Set<string>>();
  // The camera's originals are in no album, but may be the same file.
  const cameras = new Set(records.flat().flatMap(camerasOf));
  const found = new Set(records.flat().flatMap(foundIn));
  for (const record of records.flat()) {
    const uploads = uploadsOf(record);
    addTo(assets, record.albumId, [
      ...uploads.map(({ asset }) => asset),
      ...record.photos.flatMap(({ replaced }) => replaced ?? []),
    ]);
  }
  return {
    /** Whether another shoot published the upload in this album. */
    inAlbum: (albumId: string, asset: string) =>
      assets.get(albumId)?.has(asset) === true,
    /**
     * Whether another shoot published the upload in any album, found it in
     * one, or stacked a photo on it as the camera's original.
     */
    anywhere: (asset: string) =>
      cameras.has(asset) ||
      found.has(asset) ||
      [...assets.values()].some((set) => set.has(asset)),
  };
});
