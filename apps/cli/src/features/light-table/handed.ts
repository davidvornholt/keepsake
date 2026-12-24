import { Effect, FileSystem, Option } from 'effect';
import { StoreFailed } from '../../shared/errors/errors.ts';
import { SpendingRecord, totalDollars } from '../../shared/spending-record.ts';
import { readJson, type ShootFiles, writeJson } from '../../shared/store.ts';
import { HandOverRecord, type Mark } from './schemas.ts';

// What the owner handed over: a file for each time, written in one go.

export const modelForPhoto = (
  { imageModel, orderedWishes }: HandOverRecord,
  photo: string | undefined,
) =>
  photo !== undefined && orderedWishes?.photos.includes(photo)
    ? orderedWishes.imageModel
    : imageModel;

/** The id of the hand-over that pays for the edit of a photo that came with this one. */
export const payerOf = (
  { id, orderedWishes }: HandOverRecord,
  photo: string,
) => (orderedWishes?.photos.includes(photo) ? orderedWishes.handOver : id);

const extension = '.json';

const storeFailed = (error: { readonly message: string }) =>
  new StoreFailed({
    message: `Could not use what was handed over: ${error.message}`,
  });

const fileOf = (files: ShootFiles, id: string) =>
  `${files.handOvers}/${id}${extension}`;

/**
 * What was spent on a hand-over so far, as the edits given its id noted it
 * while they spent it.
 */
export const spentOn = (files: ShootFiles, id: string) =>
  Effect.map(readJson(SpendingRecord, files.handOverSpending(id)), (record) =>
    Option.match(record, { onNone: () => 0, onSome: totalDollars }),
  );

const readNames = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readDirectory(directory).pipe(
      Effect.catchReason('PlatformError', 'NotFound', () =>
        Effect.succeed([] as Array<string>),
      ),
      Effect.mapError(storeFailed),
    );
  });

/** Everything handed over, oldest first. */
export const readHandOvers = Effect.fn('readHandOvers')(function* (
  files: ShootFiles,
) {
  const names = yield* readNames(files.handOvers);
  const found = yield* Effect.forEach(
    names.filter((name) => name.endsWith(extension) && !name.startsWith('.')),
    (name) => readJson(HandOverRecord, `${files.handOvers}/${name}`),
    { concurrency: 'unbounded' },
  );
  return found
    .flatMap(Option.toArray)
    .toSorted((left, right) => left.at.localeCompare(right.at));
});

export const saveHandOver = (files: ShootFiles, record: HandOverRecord) =>
  writeJson(HandOverRecord, fileOf(files, record.id), record);

/**
 * The hand-over a mark came with, or the one that pays for its edit, such as
 * the order of a photo whose first edit it wishes for.
 */
export const handOverOf = (
  files: ShootFiles,
  mark: Mark,
  { isPaying }: { readonly isPaying: boolean } = { isPaying: false },
) =>
  Effect.map(readHandOvers(files), (records) => {
    const record = records.find(({ marks }) => marks.includes(mark.id));
    if (record === undefined) {
      return '';
    }
    return isPaying ? payerOf(record, mark.photo) : record.id;
  });
