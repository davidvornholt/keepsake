import { Effect } from 'effect';
import { Publication, type PublishedPhoto } from '../../shared/domain.ts';
import { albumsShowing, trashPhotos } from '../../shared/immich.ts';
import { withChoice, withUploads } from '../../shared/lock.ts';
import {
  albumsOf,
  assetsInUse,
  madeFor,
  readPublication,
  uploadsOfOthers,
} from '../../shared/publication.ts';
import { type OpenShoot, writeJson } from '../../shared/store.ts';

/**
 * The upload of a photo that a new one replaced and that is a photo of no
 * album keepsake knows of, as Immich gives a file that it has the same id.
 * Only an asset keepsake made counts: another may be the owner's.
 */
export const outdatedOf = (publication: Publication) => {
  const inUse = assetsInUse(publication);
  const made = madeFor(publication);
  return (publication.outdated ?? []).filter(
    (asset) => made.has(asset) && !inUse.has(asset),
  );
};

/** A replaced upload that stays, and the names of the albums it stays for. */
type InOtherAlbums = {
  readonly asset: string;
  readonly albums: ReadonlyArray<string>;
};

/** How many uploads are looked up in Immich at once. */
const lookups = 4;

/**
 * Tells apart which of these replaced uploads may go to the trash, and which
 * Immich shows in an album where they don't wait for it: the owner put them
 * there, so they would disappear from it. Each is looked up by itself, so one
 * that is gone from Immich doesn't keep the others from the trash.
 */
export const sortOutdated = Effect.fn('sortOutdated')(function* (
  publication: Publication,
  assets: ReadonlyArray<string>,
) {
  const records = albumsOf(publication);
  const isWaitingIn = (albumId: string, asset: string) =>
    records.some(
      (record) =>
        record.albumId === albumId &&
        record.photos.some(({ replaced }) => replaced?.includes(asset)),
    );
  const looked = yield* Effect.forEach(
    assets,
    (asset) =>
      albumsShowing(asset).pipe(
        Effect.map((showing) => ({
          asset,
          albums: showing.flatMap(({ id, name }) =>
            isWaitingIn(id, asset) ? [] : [name],
          ),
          because: null,
        })),
        Effect.catch(({ message }) =>
          Effect.succeed({ asset, albums: [], because: message }),
        ),
      ),
    { concurrency: lookups },
  );
  return {
    forTrash: looked.flatMap(({ asset, albums, because }) =>
      because === null && albums.length === 0 ? [asset] : [],
    ),
    inOtherAlbums: looked.flatMap(
      ({ asset, albums }): ReadonlyArray<InOtherAlbums> =>
        albums.length === 0 ? [] : [{ asset, albums }],
    ),
    /** Those Immich didn't tell the albums of, which stay for now. */
    unknown: looked.flatMap(({ asset, because }) =>
      because === null ? [] : [{ asset, because }],
    ),
  };
});

/**
 * Forgets the replaced uploads that the output of a command named, which
 * happens only once it was printed. No album waits for those in the trash to
 * leave, and one the owner restores stays. Those kept for another album are
 * the owner's from then on, and leave only the albums they were replaced in.
 */
const forgetOutdated = Effect.fn('forgetOutdated')(function* (
  open: OpenShoot,
  inTrash: ReadonlyArray<string>,
  kept: ReadonlyArray<string>,
) {
  const publication = yield* readPublication(open);
  const named = [...inTrash, ...kept];
  if (publication !== null && named.length > 0) {
    const withoutNamed = (photos: ReadonlyArray<PublishedPhoto>) =>
      photos.map((photo) =>
        photo.replaced === undefined
          ? photo
          : {
              ...photo,
              replaced: photo.replaced.filter(
                (asset) => !inTrash.includes(asset),
              ),
            },
      );
    yield* writeJson(Publication, open.files.publication, {
      ...publication,
      photos: withoutNamed(publication.photos),
      ...(publication.elsewhere === undefined
        ? {}
        : {
            elsewhere: publication.elsewhere.map((record) => ({
              ...record,
              photos: withoutNamed(record.photos),
            })),
          }),
      outdated: (publication.outdated ?? []).filter(
        (asset) => !named.includes(asset),
      ),
    });
  }
});

/**
 * Of these replaced uploads, those still noted and in no album keepsake knows
 * of, as a publish since may have brought one back, and no other shoot's.
 */
const stillOutdated = Effect.fn('stillOutdated')(function* (
  open: OpenShoot,
  candidates: ReadonlyArray<string>,
) {
  const publication = yield* readPublication(open);
  const noted = new Set(publication === null ? [] : outdatedOf(publication));
  // One that another shoot's photo is stays, and is told once it isn't.
  const others = yield* uploadsOfOthers(open);
  const outdated = candidates.filter(
    (asset) => noted.has(asset) && !others.anywhere(asset),
  );
  return publication === null
    ? { forTrash: [], inOtherAlbums: [], unknown: [] }
    : yield* sortOutdated(publication, outdated);
});

/** What became of the replaced uploads. */
export type Told = {
  readonly outdated: ReadonlyArray<string>;
  readonly inOtherAlbums: ReadonlyArray<InOtherAlbums>;
  readonly trashFailed: string | null;
};

/** Why the uploads couldn't go to the trash, or null once they are there. */
const trashed = (assets: ReadonlyArray<string>) =>
  assets.length === 0
    ? Effect.succeed(null)
    : trashPhotos(assets).pipe(
        Effect.as(null),
        Effect.catch(({ message }) => Effect.succeed(message)),
      );

/**
 * Moves the replaced uploads that are still outdated to Immich's trash, since
 * the owner asked for the better photo and not for two, tells of them, and
 * forgets them once told. Those the trash didn't take stay noted, so the next
 * publish tries again. Run it on the shoot it holds, so no publish changes
 * them in between; it holds the choice too, so the page publishes nothing
 * meanwhile.
 */
export const tellOutdated = <E, R>(
  open: OpenShoot,
  candidates: ReadonlyArray<string>,
  tell: (told: Told) => Effect.Effect<void, E, R>,
) =>
  Effect.gen(function* () {
    // While no shoot uploads, so none gets one of these as its own between
    // the look and the trash.
    const { forTrash, inOtherAlbums, unknown, failed } = yield* Effect.gen(
      function* () {
        const still = yield* stillOutdated(open, candidates);
        return { ...still, failed: yield* trashed(still.forTrash) };
      },
    ).pipe(withUploads(open.files));
    const reasons = [
      ...(failed === null ? [] : [failed]),
      ...unknown.map(({ asset, because }) => `${asset} stays: ${because}`),
    ];
    yield* tell({
      outdated: [...forTrash, ...unknown.map(({ asset }) => asset)],
      inOtherAlbums,
      trashFailed: reasons.length === 0 ? null : reasons.join('\n'),
    });
    yield* forgetOutdated(
      open,
      failed === null ? forTrash : [],
      inOtherAlbums.map(({ asset }) => asset),
    );
  }).pipe(withChoice(open.files));
