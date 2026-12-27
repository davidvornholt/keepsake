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

/**
 * Of these replaced uploads, those that Immich shows in an album where they
 * don't wait for the trash. The owner put them there, so they would disappear
 * from it.
 */
export const inOtherAlbums = Effect.fn('inOtherAlbums')(function* (
  publication: Publication,
  assets: ReadonlyArray<string>,
) {
  if (assets.length === 0) {
    return [];
  }
  const records = albumsOf(publication);
  const isWaitingIn = (albumId: string, asset: string) =>
    records.some(
      (record) =>
        record.albumId === albumId &&
        record.photos.some(({ replaced }) => replaced?.includes(asset)),
    );
  const showing = yield* albumsShowing(assets);
  return assets.flatMap((asset): ReadonlyArray<InOtherAlbums> => {
    const albums = (showing.get(asset) ?? []).filter(
      ({ id }) => !isWaitingIn(id, asset),
    );
    return albums.length === 0
      ? []
      : [{ asset, albums: albums.map(({ name }) => name) }];
  });
});

/**
 * Forgets the replaced uploads that the output of a command named, which
 * happens only once it was printed. They are in the trash, so no album waits
 * for them to leave, and one the owner restores stays.
 */
const forgetOutdated = Effect.fn('forgetOutdated')(function* (
  open: OpenShoot,
  named: ReadonlyArray<string>,
) {
  const publication = yield* readPublication(open);
  if (publication !== null && named.length > 0) {
    const withoutNamed = (photos: ReadonlyArray<PublishedPhoto>) =>
      photos.map((photo) =>
        photo.replaced === undefined
          ? photo
          : {
              ...photo,
              replaced: photo.replaced.filter(
                (asset) => !named.includes(asset),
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
 * Those that stay for another album are told apart. They stay noted, so they
 * go to the trash once no other album shows them.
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
  if (publication === null) {
    return { outdated, kept: [], trashFailed: null };
  }
  return yield* inOtherAlbums(publication, outdated).pipe(
    Effect.map((kept) => ({
      outdated: outdated.filter(
        (asset) => !kept.some((one) => one.asset === asset),
      ),
      kept,
      trashFailed: null,
    })),
    // Without knowing the albums, none may go to the trash.
    Effect.catch(({ message }) =>
      Effect.succeed({ outdated, kept: [], trashFailed: message }),
    ),
  );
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
    const told = yield* Effect.gen(function* () {
      const { outdated, kept, trashFailed } = yield* stillOutdated(
        open,
        candidates,
      );
      return {
        outdated,
        inOtherAlbums: kept,
        trashFailed: trashFailed ?? (yield* trashed(outdated)),
      };
    }).pipe(withUploads(open.files));
    yield* tell(told);
    if (told.trashFailed === null) {
      yield* forgetOutdated(open, told.outdated);
    }
  }).pipe(withChoice(open.files));
