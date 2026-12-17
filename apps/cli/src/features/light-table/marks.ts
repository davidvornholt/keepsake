import { DateTime, Effect, FileSystem, Option, Schema } from 'effect';
import { InvalidInput, StoreFailed } from '../../shared/errors/errors.ts';
import {
  type OpenShoot,
  readJson,
  type ShootFiles,
  writeJson,
} from '../../shared/store.ts';
import { readHandOvers } from './handed.ts';
import { type Mark, type NewMark, SavedMark } from './schemas.ts';

const idPattern = /^[a-z0-9]+$/u;
const idLength = 8;
const extension = '.json';

const now = Effect.map(DateTime.now, DateTime.formatIso);

const fileOf = (files: ShootFiles, id: string) =>
  `${files.marks}/${id}${extension}`;

const storeFailed = (error: { readonly message: string }) =>
  new StoreFailed({ message: `Could not use the marks: ${error.message}` });

/**
 * A mark as it may be saved: marks had a kind once, and those of the kinds
 * that are done on the page now are no longer acted on.
 */
const StoredMark = Schema.Struct({
  ...SavedMark.fields,
  kind: Schema.optionalKey(Schema.String),
});

const isChange = ({ kind }: typeof StoredMark.Type) =>
  kind === undefined || kind === 'change';

/** The marks saved in the shoot's folder of marks, with their files' names. */
const storedMarks = Effect.fn('storedMarks')(function* (files: ShootFiles) {
  const fs = yield* FileSystem.FileSystem;
  const names = yield* fs.readDirectory(files.marks).pipe(
    Effect.catchReason('PlatformError', 'NotFound', () =>
      Effect.succeed([] as Array<string>),
    ),
    Effect.mapError(storeFailed),
  );
  const marks = yield* Effect.forEach(
    names.filter((name) => name.endsWith(extension) && !name.startsWith('.')),
    (name) =>
      Effect.map(readJson(StoredMark, `${files.marks}/${name}`), (mark) =>
        Option.map(mark, (one) => ({ name, mark: one })),
      ),
    { concurrency: 'unbounded' },
  );
  return marks.flatMap(Option.toArray);
});

/**
 * Every mark of a shoot, oldest first. A mark is handed over once a hand-over
 * that names it is saved, and not before.
 */
export const readMarks = Effect.fn('readMarks')(function* (files: ShootFiles) {
  const marks = yield* storedMarks(files);
  const handedAt = new Map(
    (yield* readHandOvers(files)).flatMap(({ at, marks: ids }) =>
      ids.map((id) => [id, at] as const),
    ),
  );
  return (
    marks
      .map(({ mark }) => mark)
      .filter(isChange)
      .map(
        ({ kind: _, ...mark }): Mark => ({
          ...mark,
          handedOverAt: handedAt.get(mark.id) ?? null,
        }),
      )
      // By id where two were made at once, so the order is the same everywhere.
      .toSorted(
        (left, right) =>
          left.madeAt.localeCompare(right.madeAt) ||
          left.id.localeCompare(right.id),
      )
  );
});

/** The saved marks of a kind that isn't acted on any more. */
const ofOldKinds = (files: ShootFiles) =>
  Effect.map(storedMarks(files), (marks) =>
    marks.filter(({ mark }) => !isChange(mark)),
  );

/** How many marks of a kind that isn't acted on any more are among the marks. */
export const countOldMarks = (files: ShootFiles) =>
  Effect.map(ofOldKinds(files), (marks) => marks.length);

/**
 * Moves the marks of a kind that isn't acted on any more out of the marks,
 * to `retiredMarks`, so no reader of marks has to leave them out. The
 * hand-overs that name them stay as they are. The page never writes such a
 * mark, so this may run while it works on the shoot.
 */
export const retireOldMarks = Effect.fn('retireOldMarks')(function* (
  files: ShootFiles,
) {
  const fs = yield* FileSystem.FileSystem;
  const old = yield* ofOldKinds(files);
  if (old.length === 0) {
    return;
  }
  yield* fs
    .makeDirectory(files.retiredMarks, { recursive: true })
    .pipe(Effect.mapError(storeFailed));
  yield* Effect.forEach(old, ({ name }) =>
    fs
      .rename(`${files.marks}/${name}`, `${files.retiredMarks}/${name}`)
      .pipe(Effect.mapError(storeFailed)),
  );
});

export const saveMark = (files: ShootFiles, mark: SavedMark) =>
  writeJson(SavedMark, fileOf(files, mark.id), mark);

const remove = (files: ShootFiles, { id }: Mark) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs
      .remove(fileOf(files, id), { force: true })
      .pipe(Effect.mapError(storeFailed));
  });

/** Marks the owner can still take back. */
export const isOpen = ({ handedOverAt }: Mark): boolean =>
  handedOverAt === null;

/** Marks that are handed over and not answered yet. */
export const isWaiting = ({ handedOverAt, answer }: Mark): boolean =>
  handedOverAt !== null && answer === null;

/** Marks that were answered, and whose photo wasn't looked at since. */
export const isNews = ({ answer, seenAt }: Mark): boolean =>
  answer !== null && seenAt === null;

/** Notes that the owner looked at what came of earlier marks of a photo. */
const seeAll = Effect.fn('seeAll')(function* (
  files: ShootFiles,
  marks: ReadonlyArray<Mark>,
) {
  const seenAt = yield* now;
  yield* Effect.forEach(marks.filter(isNews), (mark) =>
    saveMark(files, { ...mark, seenAt }),
  );
});

/** Makes a mark in place of one that isn't handed over yet. */
export const makeMark = Effect.fn('makeMark')(function* (
  open: OpenShoot,
  wanted: NewMark,
) {
  const { photo, note, boxes } = wanted;
  if (!open.photos.has(photo)) {
    return yield* new InvalidInput({
      message: 'The mark is about a photo the shoot doesn’t have.',
    });
  }
  // keepsake can't know what to change, also where boxes show the place.
  if (note.trim() === '') {
    return yield* new InvalidInput({ message: 'Say what should change.' });
  }
  const all = yield* readMarks(open.files);
  const own = all.filter((one) => one.photo === photo);
  const mark: Mark = {
    id: crypto.randomUUID().replaceAll('-', '').slice(0, idLength),
    photo,
    note: note.trim(),
    boxes,
    madeAt: yield* now,
    handedOverAt: null,
    answer: null,
    seenAt: null,
  };
  yield* saveMark(open.files, mark);
  yield* Effect.forEach(own.filter(isOpen), (one) => remove(open.files, one));
  yield* seeAll(open.files, own);
  return mark;
});

export const markWith = Effect.fn('markWith')(function* (
  files: ShootFiles,
  id: string,
) {
  const mark = idPattern.test(id)
    ? (yield* readMarks(files)).find((one) => one.id === id)
    : undefined;
  if (mark === undefined) {
    return yield* new InvalidInput({ message: `There is no mark ${id}.` });
  }
  return mark;
});

/** Takes back a mark that isn't handed over yet. */
export const takeBack = Effect.fn('takeBack')(function* (
  files: ShootFiles,
  id: string,
) {
  const mark = yield* markWith(files, id);
  if (!isOpen(mark)) {
    return yield* new InvalidInput({
      message: 'The mark is handed over already.',
    });
  }
  yield* remove(files, mark);
});

/**
 * Lets go of what the owner wrote about a photo and didn't hand over, as
 * when the photo went out of the album.
 */
export const withdrawOpen = Effect.fn('withdrawOpen')(function* (
  files: ShootFiles,
  photo: string,
) {
  const open = (yield* readMarks(files)).filter(
    (mark) => mark.photo === photo && isOpen(mark),
  );
  yield* Effect.forEach(open, (mark) => remove(files, mark));
});

/** Notes what came of a mark. */
export const answerMark = Effect.fn('answerMark')(function* (
  files: ShootFiles,
  id: string,
  {
    outcome,
    note,
  }: { readonly outcome: 'done' | 'not-done'; readonly note: string },
) {
  const mark = yield* markWith(files, id);
  if (isOpen(mark)) {
    return yield* new InvalidInput({
      message: `The mark ${id} isn’t handed over yet, so the owner may still change it.`,
    });
  }
  const answered: Mark = {
    ...mark,
    answer: { outcome, note, at: yield* now },
    seenAt: null,
  };
  yield* saveMark(files, answered);
  return answered;
});
