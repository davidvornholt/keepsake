import { Effect, FileSystem, Option, Path, Schema } from 'effect';
import { StoreFailed } from '../../shared/errors/errors.ts';
import { withPhoto } from '../../shared/lock.ts';
import {
  exists,
  type OpenShoot,
  readJson,
  type ShootFiles,
  writeJson,
} from '../../shared/store.ts';
import { wishIn, writeWish } from '../../shared/wishes.ts';
import { emptied } from './wishes.ts';

// A new edit of a photo that has a finished photo is made beside it, in
// `start-over`, or in `correction` for a change to all of the photo, finished
// photo and record included, and only then moved in. So the finished photo
// stays when the new edit fails or stops.

type PhotoFiles = ReturnType<ShootFiles['edit']>;

/** Where a new edit is made beside the finished photo. */
type Room = 'startOver' | 'correction';
const rooms: ReadonlyArray<Room> = ['startOver', 'correction'];

const Names = Schema.Array(Schema.String);

const failed =
  (what: string) =>
  ({ message }: { readonly message: string }) =>
    new StoreFailed({ message: `Could not ${what}: ${message}` });

/** Makes room for a new edit beside the finished photo, with its wish. */
export const besideFinished = Effect.fn('besideFinished')(function* (
  files: PhotoFiles,
  wish: string | null,
) {
  const fs = yield* FileSystem.FileSystem;
  const { directory, wish: wishFile } = files.startOver;
  const wanted = wish ?? (yield* wishIn(files.wish));
  yield* emptied(directory, []);
  // Also while empty, so that the command run again knows to go on there.
  yield* fs
    .makeDirectory(directory, { recursive: true })
    .pipe(Effect.mapError(failed(`make ${directory}`)));
  if (wanted !== null) {
    yield* writeWish(wishFile, wanted);
  }
});

/**
 * Moves a done edit in, in place of the one there was. It notes first what it
 * moves, so that it goes on where it stopped without taking what it moved in
 * for what is left of the old edit. The finished photo and its record come
 * last, after what the page shows beside them.
 */
const moveIn = Effect.fn('moveIn')(function* (files: PhotoFiles, which: Room) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const room = files[which];
  const noted = yield* readJson(Names, room.movingIn);
  const names = Option.isSome(noted)
    ? noted.value
    : (yield* fs
        .readDirectory(room.directory)
        .pipe(Effect.mapError(failed(`read ${room.directory}`))))
        // Not what a write that stopped left.
        .filter((name) => !name.startsWith('.'));
  if (Option.isNone(noted)) {
    yield* writeJson(Names, room.movingIn, names);
  }
  const inPlace = (name: string) => path.join(files.directory, name);
  // A change in the works was about the photo that is replaced.
  yield* emptied(files.directory, [
    files.camera,
    files.crop,
    files.input,
    files.final,
    files.record,
    files.earlier,
    files.anew,
    room.directory,
    ...names.map(inPlace),
  ]);
  const last = [files.final, files.record].map((file) => path.basename(file));
  const ordered = [
    ...names.filter((name) => !last.includes(name)),
    ...last.filter((name) => names.includes(name)),
  ];
  for (const name of ordered) {
    const from = path.join(room.directory, name);
    if (yield* exists(from)) {
      yield* fs
        .rename(from, inPlace(name))
        .pipe(Effect.mapError(failed(`move ${from}`)));
    }
  }
  // Out of the way at once, as an empty `start-over` would be an edit that
  // goes on. What a stop leaves of it goes with the next edit moved in.
  const done = path.join(
    files.directory,
    `.${path.basename(room.directory)}-done`,
  );
  yield* fs
    .rename(room.directory, done)
    .pipe(Effect.mapError(failed(`move ${room.directory}`)));
  yield* fs
    .remove(done, { recursive: true })
    .pipe(Effect.mapError(failed(`remove ${done}`)));
});

/** Moves a done edit of a photo in. */
export const movedIn = (open: OpenShoot, photo: string, which: Room) =>
  moveIn(open.files.edit(photo), which).pipe(withPhoto(open.files, photo));

/** Goes on with moving an edit in, if that stopped. */
export const doneMovingIn = Effect.fn('doneMovingIn')(function* (
  open: OpenShoot,
  photo: string,
) {
  for (const which of rooms) {
    if (yield* exists(open.files.edit(photo)[which].movingIn)) {
      yield* movedIn(open, photo, which);
    }
  }
});
