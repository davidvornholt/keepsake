import { Effect, FileSystem, Option } from 'effect';
import { readAlbum, refreshAlbum } from '../../shared/album.ts';
import {
  Album,
  Publication,
  type PublishedPhoto,
  type SendingPhoto,
} from '../../shared/domain.ts';
import {
  InvalidInput,
  StepMissing,
  StoreFailed,
} from '../../shared/errors/errors.ts';
import {
  albumAssets,
  albumNameKey,
  createAlbum,
  ensureTag,
  isOwnAlbum,
  listAlbums,
  markFavorite,
  type NamedAlbum,
  signedInUser,
  stackPhotos,
  tagPhoto,
  uploadInto,
  uploadPhoto,
} from '../../shared/immich.ts';
import {
  withAlbum,
  withAlbumName,
  withChoice,
  withPhoto,
  withUploads,
} from '../../shared/lock.ts';
import { photoNamed } from '../../shared/photo-names.ts';
import { inSteps } from '../../shared/progress.ts';
import {
  type AlbumRecord,
  albumsOf,
  isPutInto,
  readPublication,
  type Upload,
  uploadsOf,
} from '../../shared/publication.ts';
import { isOutOf, readAllRemoved } from '../../shared/standing.ts';
import {
  digestOf,
  exists,
  type OpenShoot,
  readJson,
  readPicks,
  writeJson,
} from '../../shared/store.ts';
import { takeOutEarlier } from './earlier-versions.ts';
import { outdatedOf } from './outdated.ts';
import {
  type Destination,
  otherVersions,
  publicationFor,
  withOut,
  withSending,
  withSent,
} from './record.ts';
import { rollBack, type Sending } from './take-back.ts';
import {
  albumOfName,
  bringBackNamed,
  type Target,
  targetOf,
} from './target.ts';

/** Marks every photo keepsake put into the library. */
const tag = 'keepsake';

/** A photo that is finished, and what was published of it. */
type Job = {
  readonly photo: string;
  readonly digest: string;
  readonly before: PublishedPhoto | undefined;
};

/** The photos named, or those that were picked and not taken out since. */
const photosToSend = Effect.fn('photosToSend')(function* (
  open: OpenShoot,
  names: ReadonlyArray<string>,
  target: Target,
) {
  if (names.length > 0) {
    const photos = yield* Effect.forEach(names, (name) =>
      photoNamed(open, name),
    );
    return photos.map(({ id }) => id);
  }
  const { picks } = yield* readPicks(open.files, open.shoot.name);
  const removed = new Set(
    (yield* readAllRemoved(open))
      .filter(isOutOf(target.id))
      .map(({ photo }) => photo),
  );
  return picks.map(({ photo }) => photo).filter((photo) => !removed.has(photo));
});

const isFinished = (open: OpenShoot, photo: string) =>
  Effect.gen(function* () {
    const files = open.files.edit(photo);
    return (yield* exists(files.record)) && (yield* exists(files.final));
  });

/**
 * The finished photos to publish. Photos named must all be finished, so
 * nothing is published of a list that can't be published whole.
 */
const jobs = Effect.fn('jobs')(function* (
  open: OpenShoot,
  names: ReadonlyArray<string>,
  target: Target,
  record: AlbumRecord | undefined,
) {
  const photos = yield* photosToSend(open, names, target);
  const finished = yield* Effect.filter(photos, (photo) =>
    isFinished(open, photo),
  );
  const unfinished = photos.filter((photo) => !finished.includes(photo));
  const { name } = open.shoot;
  if (finished.length === 0 || (names.length > 0 && unfinished.length > 0)) {
    return yield* new StepMissing({
      message: `${names.length === 0 ? `No photo of ${name} is` : `${unfinished.join(', ')} ${unfinished.length === 1 ? 'isn’t' : 'aren’t'}`} finished yet, so nothing was published. Run \`keepsake edit ${[name, ...(names.length > 0 ? unfinished : [])].join(' ')}\` first.`,
    });
  }
  return yield* Effect.forEach(finished, (photo) =>
    Effect.map(
      digestOf(open.files.edit(photo).final),
      (digest): Job => ({
        photo,
        digest,
        before: record?.photos.find((one) => one.photo === photo),
      }),
    ),
  );
});

/**
 * Gives a photo's upload the favorite mark of any it replaces, as Immich has
 * it now. Under the album's lock, so a favorite the page marks meanwhile
 * counts.
 */
const carryFavorite = (
  open: OpenShoot,
  album: string,
  earlier: ReadonlyArray<Upload>,
  asset: string,
) =>
  Effect.gen(function* () {
    const replaced = new Set(earlier.map((one) => one.asset));
    const assets = yield* albumAssets(album);
    if (assets.some(({ id, favorite }) => replaced.has(id) && favorite)) {
      yield* markFavorite(asset, true);
    }
  }).pipe(withAlbum(open.files));

const send = Effect.fn('send')(function* (
  open: OpenShoot,
  job: Job,
  sending: Sending,
) {
  const { album, note } = sending;
  const { photo, digest } = job;
  const files = open.files.edit(photo);
  const upload = yield* uploadInto(files.final, album);
  const { asset } = upload;
  const noted = yield* readPublication(open);
  // Immich says whether this upload put the file into the album. One that it
  // found there is the shoot's when the shoot put it there before, also as
  // another photo with the same file, and otherwise the owner's or another
  // shoot's.
  const sent: SendingPhoto = {
    photo,
    asset,
    added: upload.added || isPutInto(noted, album, asset),
  };
  // What this photo put there, also in an attempt that stopped, goes back out,
  // unless another photo with the same file is there as that upload.
  const putBy = (noted === null ? [] : uploadsOf(noted)).filter(
    (one) => one.asset === asset && one.added,
  );
  const isTakenBack =
    upload.added ||
    (putBy.every((one) => one.photo === photo) &&
      (noted?.sending ?? []).some(
        (one) => one.photo === photo && one.asset === asset && one.added,
      ));
  yield* note((publication) => withSending(publication, sent, upload.created));
  const earlier = noted === null ? [] : otherVersions(noted, photo, asset);
  const cameraAsset = yield* Effect.gen(function* () {
    const camera = yield* uploadPhoto(files.camera);
    yield* stackPhotos(asset, camera);
    yield* tagPhoto(tag, asset);
    if (earlier.length > 0) {
      yield* carryFavorite(open, album, earlier, asset);
    }
    return camera;
  }).pipe(
    // Rolling back fails with what failed, and says what stays.
    Effect.tapError((error) =>
      isTakenBack ? rollBack(open, sent, sending, error.message) : Effect.void,
    ),
  );
  return { photo, asset, cameraAsset, digest, added: sent.added };
});

/**
 * Lets a photo that is in the album as published replace the versions that
 * failed publishes left there, as nothing is sent when its finished file is
 * the published one again.
 */
const replaceLeft = Effect.fn('replaceLeft')(function* (
  open: OpenShoot,
  publication: Publication,
  published: PublishedPhoto,
) {
  const { photo, asset } = published;
  const left = otherVersions(publication, photo, asset).filter(
    ({ added }) => added,
  );
  if (left.length === 0) {
    return publication;
  }
  return yield* Effect.gen(function* () {
    yield* carryFavorite(open, publication.albumId, left, asset);
    const replaced = withSent(publication, published);
    yield* writeJson(Publication, open.files.publication, replaced);
    return replaced;
  }).pipe(withUploads(open.files));
});

/**
 * The publication without the versions failed publishes left in the album
 * that the owner has taken out of it in Immich since.
 */
const withoutGone = Effect.fn('withoutGone')(function* (
  publication: Publication,
) {
  if (publication.sending?.some(({ added }) => added) !== true) {
    return publication;
  }
  const assets = yield* albumAssets(publication.albumId);
  const there = new Set(assets.map(({ id }) => id));
  return withOut(publication, (asset) => !there.has(asset));
});

/** An album that is in Immich, and whether it is the account's own. */
const existing = (album: NamedAlbum) =>
  Effect.map(
    signedInUser,
    (user): Destination => ({
      id: album.id,
      name: album.name,
      owned: isOwnAlbum(album, user),
    }),
  );

/**
 * The album to publish to, made if it is new and may be made. A new album of
 * a name is looked for again and made while no other publish does that for
 * the name, so shoots of one title that publish at once share one album.
 */
const destinationOf = Effect.fn('destinationOf')(function* (
  open: OpenShoot,
  target: Target,
  makesAlbum: boolean,
) {
  if (target.id === undefined && !makesAlbum) {
    return yield* new InvalidInput({
      message: `${target.name} is no longer in Immich, so nothing was published.`,
    });
  }
  if (target.id === undefined) {
    const { name, lookup } = target;
    return yield* Effect.gen(function* () {
      const found =
        lookup === null
          ? undefined
          : yield* albumOfName(yield* listAlbums, name, lookup);
      if (found !== undefined) {
        return yield* existing(found);
      }
      const made = yield* createAlbum(name);
      return { id: made.id, name: made.name, owned: true };
    }).pipe(withAlbumName(open.files, albumNameKey(name)));
  }
  return yield* existing(target);
});

/**
 * What keepsake published to the target album, if it did, and what the album
 * has in Immich now.
 */
const albumNow = Effect.fn('albumNow')(function* (
  open: OpenShoot,
  before: Publication | null,
  target: Target,
) {
  const records = albumsOf(before);
  const record = records.find(({ albumId }) => albumId === target.id);
  return record === undefined
    ? null
    : yield* refreshAlbum(open, record, record === records[0]);
});

/**
 * Notes the album before anything is uploaded, so that a publish that stopped
 * after it made the album finds the album by its id when run again, rather
 * than make another one. What keepsake read of another album is forgotten, so
 * nothing calls that album's photos published or marks them as favorites
 * until this one is read.
 */
const switchTo = (open: OpenShoot, publication: Publication) =>
  Effect.gen(function* () {
    // Forgotten first, so a failed removal leaves the old album current.
    const read = Option.getOrNull(yield* readJson(Album, open.files.album));
    if (read !== null && read.id !== publication.albumId) {
      const fs = yield* FileSystem.FileSystem;
      yield* fs
        .remove(open.files.album, { force: true })
        .pipe(Effect.mapError(({ message }) => new StoreFailed({ message })));
    }
    yield* writeJson(Publication, open.files.publication, publication);
  }).pipe(withAlbum(open.files));

const publishNow = Effect.fn('publish')(function* (
  open: OpenShoot,
  names: ReadonlyArray<string>,
  chosenAlbum: Option.Option<string>,
  makesAlbum: boolean,
) {
  const { name } = open.shoot;
  const albums = yield* listAlbums;
  const before = yield* readPublication(open);
  const target = yield* targetOf(open, before, chosenAlbum, albums);
  const there = yield* albumNow(open, before, target);
  const inAlbum = new Map(there?.photos.map((one) => [one.photo, one.asset]));
  const record = albumsOf(before).find(({ albumId }) => albumId === target.id);
  const ready = yield* jobs(open, names, target, record);
  // The album may have only a version that a failed publish left there.
  const isThere = ({ photo, digest, before: earlier }: Job) =>
    earlier?.digest === digest && inAlbum.get(photo) === earlier.asset;
  const todo = ready.filter((job) => !isThere(job));
  const album = yield* destinationOf(open, target, makesAlbum);
  // Replaced uploads stay noted until a command has named them, also after
  // one that fails half-way, so none is left in the album untold.
  let publication = yield* withoutGone(publicationFor(before, album, albums));
  yield* switchTo(open, publication);
  yield* ensureTag(tag);
  // One at a time, and noted right away, so nothing is uploaded twice, and
  // no other shoot trashes an upload before this one named it.
  const sent = yield* inSteps('publish', todo, 1, (job) =>
    Effect.gen(function* () {
      const done = yield* send(open, job, {
        album: album.id,
        note: (change) => {
          publication = change(publication);
          return writeJson(Publication, open.files.publication, publication);
        },
      });
      publication = withSent(publication, done);
      yield* writeJson(Publication, open.files.publication, publication);
      return done;
    }).pipe(withUploads(open.files)),
  );
  for (const { before: published } of ready.filter(isThere)) {
    if (published !== undefined) {
      publication = yield* replaceLeft(open, publication, published);
    }
  }
  publication = { ...publication, outdated: outdatedOf(publication) };
  yield* writeJson(Publication, open.files.publication, publication);
  if (names.length > 0) {
    yield* bringBackNamed(
      open,
      new Set(ready.map(({ photo }) => photo)),
      album.id,
    );
  }
  yield* readAlbum(open);
  return {
    shoot: name,
    album: { id: album.id, name: album.name },
    published: sent.length,
    alreadyThere: ready.length - todo.length,
    /**
     * Earlier versions, which keepsake leaves in the library. The command
     * forgets them with `forgetOutdated` once it has printed them.
     */
    outdated: publication.outdated ?? [],
  };
});

/**
 * Uploads the picked photos, or those named, to an album in Immich, and says
 * which earlier versions of any photo the album still shows.
 */
export const publish = (
  open: OpenShoot,
  names: ReadonlyArray<string>,
  chosenAlbum: Option.Option<string>,
) =>
  Effect.gen(function* () {
    const published = yield* publishNow(open, names, chosenAlbum, true);
    return { ...published, stillInAlbum: yield* takeOutEarlier(open) };
  }).pipe(withChoice(open.files));

/**
 * Uploads a photo to the album keepsake published to, if that is still in
 * Immich. Says whether it was: no album is made in its place.
 */
export const publishToAlbum = (open: OpenShoot, photo: string) =>
  Effect.gen(function* () {
    const albums = yield* listAlbums;
    const before = yield* readPublication(open);
    if (!albums.some(({ id }) => id === before?.albumId)) {
      return false;
    }
    yield* publishNow(open, [photo], Option.none(), false).pipe(
      withPhoto(open.files, photo),
    );
    return true;
  }).pipe(withChoice(open.files));
