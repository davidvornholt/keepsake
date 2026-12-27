import type {
  Publication,
  PublishedPhoto,
  SendingPhoto,
} from '../../shared/domain.ts';
import type { NamedAlbum } from '../../shared/immich.ts';
import {
  albumsOf,
  listed,
  madeFor,
  type Upload,
  uploadsOf,
  withUploads,
} from '../../shared/publication.ts';
import { outdatedOf } from './outdated.ts';

// What keepsake notes of a publish as it goes, so a publish that stopped
// half-way knows what it put into the album.

/**
 * The publication with the upload of a photo's finished file that Immich
 * took, so that a publish that stops before the rest of the photo is sent
 * knows the upload, and whether it may take it back out of the album, and
 * the asset as keepsake's when Immich made it. An earlier upload that stayed
 * in the album stays noted before it, until a version is published whole.
 */
export const withSending = (
  publication: Publication,
  sending: SendingPhoto,
  isMade: boolean,
): Publication => {
  const made = madeFor(publication);
  if (isMade) {
    made.add(sending.asset);
  }
  return {
    ...withUploads(publication, publication.albumId, (uploads) => ({
      ...uploads,
      sending: [
        ...(uploads.sending ?? []).filter(
          ({ photo, asset, added }) =>
            photo !== sending.photo || (asset !== sending.asset && added),
        ),
        sending,
      ],
    })),
    ...(made.size === 0 ? {} : { made: [...made] }),
  };
};

/**
 * The publication with uploads that failed publishes left in the album noted
 * as out of it, as when a publish takes its own back out, so a later version
 * doesn't replace them: their favorite marks couldn't go over to it.
 */
export const withOut = (
  publication: Publication,
  isOut: (asset: string) => boolean,
): Publication =>
  withUploads(publication, publication.albumId, (uploads) => ({
    ...uploads,
    sending: uploads.sending?.map((one) =>
      isOut(one.asset) ? { ...one, added: false } : one,
    ),
  }));

/**
 * The other uploads of a photo that the album may have: the one published or
 * taken on, and those of publishes that failed half-way.
 */
export const otherVersions = (
  publication: Publication,
  photo: string,
  asset: string,
): ReadonlyArray<Upload> =>
  uploadsOf(publication).filter(
    (one) => one.photo === photo && one.asset !== asset,
  );

/**
 * The publication with a photo's upload in it, and those it replaced, which
 * are outdated if keepsake made them and put them there.
 */
export const withSent = (
  publication: Publication,
  sentPhoto: Omit<PublishedPhoto, 'replaced' | 'found'>,
): Publication => {
  const { photo: name, asset } = sentPhoto;
  const others = ({ photo }: { readonly photo: string }) => photo !== name;
  const before = publication.photos.find(({ photo }) => photo === name);
  // An upload the shoot put there stays noted, so taking the photo out takes
  // it out too. Only one keepsake made waits there for the trash.
  const versions = otherVersions(publication, name, asset);
  const versionsThat = (isAdded: boolean) =>
    versions.flatMap((one) => (one.added === isAdded ? [one.asset] : []));
  const earlier = versionsThat(true);
  const replaced = new Set([...(before?.replaced ?? []), ...earlier]);
  replaced.delete(asset);
  const found = new Set([...(before?.found ?? []), ...versionsThat(false)]);
  for (const own of [asset, ...replaced]) {
    found.delete(own);
  }
  const done: PublishedPhoto = {
    ...sentPhoto,
    replaced: [...replaced],
    ...(found.size === 0 ? {} : { found: [...found] }),
  };
  const sent = withUploads(
    {
      ...publication,
      photos: [...publication.photos.filter(others), done],
    },
    publication.albumId,
    ({ sending, adopted }) => ({
      sending: sending?.filter(others),
      adopted: adopted?.filter(others),
    }),
  );
  return {
    ...sent,
    outdated: outdatedOf({
      ...sent,
      outdated: [...(sent.outdated ?? []), ...earlier],
    }),
  };
};

/** The album keepsake publishes to, and whether it is the account's own. */
export type Destination = {
  readonly id: string;
  readonly name: string;
  readonly owned: boolean | undefined;
};

/**
 * The publication keepsake goes on with for the album it publishes to. It
 * forgets the albums of the account's own that are gone, which were deleted,
 * so what they showed is not in use anymore.
 */
export const publicationFor = (
  before: Publication | null,
  album: Destination,
  albums: ReadonlyArray<NamedAlbum>,
): Publication => {
  const records = albumsOf(before);
  const isDeleted = (albumId: string, owned: boolean | undefined) =>
    owned === true && !albums.some(({ id }) => id === albumId);
  const current = records.find(({ albumId }) => albumId === album.id);
  return {
    album: album.name,
    albumId: album.id,
    ...(album.owned === undefined ? {} : { owned: album.owned }),
    photos: current?.photos ?? [],
    ...listed({ sending: current?.sending, adopted: current?.adopted }),
    ...(before?.made === undefined ? {} : { made: before.made }),
    outdated: before?.outdated ?? [],
    elsewhere: records.flatMap(
      ({ album: name, albumId, owned, photos, sending, adopted }) =>
        albumId === album.id || isDeleted(albumId, owned)
          ? []
          : [
              {
                album: name,
                albumId,
                ...(owned === undefined ? {} : { owned }),
                photos,
                ...listed({ sending, adopted }),
              },
            ],
    ),
  };
};
