import { Effect } from 'effect';
import { Publication, type PublishedPhoto } from '../../shared/domain.ts';
import { albumAssets, removeFromAlbum } from '../../shared/immich.ts';
import { withUploads } from '../../shared/lock.ts';
import {
  madeFor,
  readPublication,
  uploadsOf,
  uploadsOfOthers,
} from '../../shared/publication.ts';
import { type OpenShoot, writeJson } from '../../shared/store.ts';
import { inOtherAlbums, outdatedOf } from './outdated.ts';

/** An earlier version of a photo that the album still shows, and why. */
type StillInAlbum = {
  readonly photo: string;
  readonly asset: string;
  readonly because: string;
};

const earlierOf = ({ replaced, found }: PublishedPhoto) => [
  ...(replaced ?? []),
  ...(found ?? []),
];

/** Takes uploads out of the album, and gives Immich's reason for each it kept. */
const takenOut = (album: string, assets: ReadonlyArray<string>) =>
  assets.length === 0
    ? Effect.succeed(new Map<string, string>())
    : removeFromAlbum(album, assets).pipe(
        Effect.map(
          (refused) => new Map(refused.map(({ id, reason }) => [id, reason])),
        ),
        // The photos are published, so the publish names what stayed instead
        // of failing.
        Effect.catch(({ message }) =>
          Effect.succeed(new Map(assets.map((asset) => [asset, message]))),
        ),
      );

/**
 * Takes the earlier versions of photos out of the album that can't go to the
 * trash, as another album still shows them, and returns those that stay in it.
 * Only what keepsake made and put there is taken out: another may be the
 * owner's. Those that go to the trash are left to `tellOutdated`. An upload
 * that is out of the album is forgotten, so it stays when the owner puts it
 * back.
 */
export const takeOutEarlier = Effect.fn('takeOutEarlier')(
  function* (open: OpenShoot) {
    const publication = yield* readPublication(open);
    if (
      publication === null ||
      publication.photos.every((one) => earlierOf(one).length === 0)
    ) {
      return [];
    }
    const { albumId } = publication;
    const there = new Set((yield* albumAssets(albumId)).map(({ id }) => id));
    const others = yield* uploadsOfOthers(open);
    // Immich has a file once, so it may be another photo of the album too. The
    // earlier versions of a photo whose last one is gone are all it has there.
    const current = new Set([
      ...uploadsOf(publication).map(({ asset }) => asset),
      ...publication.photos.flatMap((one) =>
        there.has(one.asset) ? [] : earlierOf(one),
      ),
    ]);
    const outdated = outdatedOf(publication).filter(
      (asset) => !others.anywhere(asset),
    );
    // When Immich doesn't say, `tellOutdated` asks again and trashes none.
    const staying = yield* inOtherAlbums(publication, outdated).pipe(
      Effect.orElseSucceed(() => []),
    );
    const forTrash = new Set(outdated);
    for (const { asset } of staying) {
      forTrash.delete(asset);
    }
    const made = madeFor(publication);
    const isEarlier = (asset: string) =>
      there.has(asset) && !current.has(asset) && !forTrash.has(asset);
    const isTakenOut = (asset: string) =>
      isEarlier(asset) && made.has(asset) && !others.inAlbum(albumId, asset);
    const leaving = new Set(
      publication.photos.flatMap(({ replaced }) =>
        (replaced ?? []).filter(isTakenOut),
      ),
    );
    const refused = yield* takenOut(albumId, [...leaving]);
    const isThere = (asset: string) =>
      there.has(asset) && (!leaving.has(asset) || refused.has(asset));
    yield* writeJson(Publication, open.files.publication, {
      ...publication,
      photos: publication.photos.map(({ replaced, found, ...photo }) => ({
        ...photo,
        ...(replaced === undefined
          ? {}
          : { replaced: replaced.filter(isThere) }),
        ...(found === undefined ? {} : { found: found.filter(isThere) }),
      })),
    });
    const reasonOf = (asset: string) => {
      const refusal = refused.get(asset);
      if (refusal !== undefined) {
        return `Immich did not take it out: ${refusal}`;
      }
      return others.inAlbum(albumId, asset)
        ? 'Another shoot published it to this album too.'
        : 'It may be the owner’s own, as keepsake didn’t make it or didn’t put it into the album.';
    };
    return publication.photos.flatMap((one) =>
      earlierOf(one)
        .filter((asset) => isEarlier(asset) && isThere(asset))
        .map(
          (asset): StillInAlbum => ({
            photo: one.photo,
            asset,
            because: reasonOf(asset),
          }),
        ),
    );
  },
  (work, open) => work.pipe(withUploads(open.files)),
);
