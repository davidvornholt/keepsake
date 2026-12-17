import { Effect, FileSystem, Option, Path, Schema } from 'effect';
import { EditRecord } from '../../shared/domain.ts';
import { editFiles } from '../../shared/edit-files.ts';
import { StoreFailed } from '../../shared/errors/errors.ts';
import { removedBy } from '../../shared/removed.ts';
import { readJson, type ShootFiles, writeJson } from '../../shared/store.ts';
import { Inspection } from './flawless.ts';
import { Fault } from './inspect.ts';

// Edits and inspections saved before keepsake noted what an edit took out of
// its photo, and whether the original has a fault too, rewritten with what
// their readers take them to mean, so that those readers can go.

const storeFailed = (path: string) => (error: { readonly message: string }) =>
  new StoreFailed({ message: `Could not use ${path}: ${error.message}` });

const faultsFile = /^version-\d+-faults\.json$/u;
const inspectionFile = /^version-\d+-inspection-\d+\.json$/u;

/** Only whether the keys are there, whatever else a record holds. */
const NotedRemoved = Schema.Struct({
  removed: Schema.optionalKey(Schema.Unknown),
});
const NotedFault = Schema.Struct({
  inOriginal: Schema.optionalKey(Schema.Unknown),
});
const NotedFaults = Schema.Array(NotedFault);
const NotedInspection = Schema.Struct({
  found: NotedFaults,
  left: Schema.NullOr(NotedFaults),
});

const isOld = (faults: ReadonlyArray<typeof NotedFault.Type>) =>
  faults.some(({ inOriginal }) => inOriginal === undefined);

const namesIn = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readDirectory(directory).pipe(
      Effect.catchReason('PlatformError', 'NotFound', () =>
        Effect.succeed([] as Array<string>),
      ),
      Effect.mapError(storeFailed(directory)),
    );
  });

/** The folders of the shoot's edits and of their corrections. */
const editFolders = Effect.fn('editFolders')(function* (files: ShootFiles) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folders = yield* Effect.forEach(
    (yield* namesIn(files.edits)).filter((name) => !name.startsWith('.')),
    (name) =>
      Effect.gen(function* () {
        const folder = path.join(files.edits, name);
        const info = yield* fs
          .stat(folder)
          .pipe(Effect.mapError(storeFailed(folder)));
        if (info.type !== 'Directory') {
          return [];
        }
        const correction = path.join(folder, 'correction');
        return (yield* fs
          .exists(correction)
          .pipe(Effect.mapError(storeFailed(correction))))
          ? [folder, correction]
          : [folder];
      }),
  );
  return folders.flat();
});

/** The records of an edit folder that are of a shape from before. */
const oldIn = Effect.fn('oldIn')(function* (folder: string) {
  const path = yield* Path.Path;
  const files = editFiles(path, folder, '');
  const record = yield* readJson(NotedRemoved, files.record);
  const names = yield* namesIn(folder);
  const faults = yield* Effect.forEach(
    names.filter((name) => faultsFile.test(name)),
    (name) =>
      Effect.map(
        readJson(NotedInspection, path.join(folder, name)),
        Option.flatMap(({ found, left }) =>
          isOld([...found, ...(left ?? [])])
            ? Option.some(path.join(folder, name))
            : Option.none(),
        ),
      ),
  );
  const inspections = yield* Effect.forEach(
    names.filter((name) => inspectionFile.test(name)),
    (name) =>
      Effect.map(
        readJson(NotedFaults, path.join(folder, name)),
        Option.flatMap((found) =>
          isOld(found) ? Option.some(path.join(folder, name)) : Option.none(),
        ),
      ),
  );
  return {
    files,
    isRecordOld: Option.match(record, {
      onNone: () => false,
      onSome: ({ removed }) => removed === undefined,
    }),
    faults: faults.flatMap(Option.toArray),
    inspections: inspections.flatMap(Option.toArray),
  };
});

/** How many edits and inspections of the shoot are of a shape from before. */
export const countOldEdits = Effect.fn('countOldEdits')(function* (
  files: ShootFiles,
) {
  const found = yield* Effect.forEach(yield* editFolders(files), oldIn);
  return {
    editsWithoutRemoved: found.filter(({ isRecordOld }) => isRecordOld).length,
    inspectionsWithoutInOriginal: found.reduce(
      (sum, { faults, inspections }) =>
        sum + faults.length + inspections.length,
      0,
    ),
  };
});

/** Writes a file again as the schema reads it, with its defaults filled in. */
const rewritten = <S extends Schema.Constraint>(schema: S, file: string) =>
  Effect.gen(function* () {
    const value = yield* readJson(schema, file);
    if (Option.isSome(value)) {
      yield* writeJson(schema, file, value.value);
    }
  });

/**
 * Notes in each edit what it took out, as `removedBy` works it out for an
 * edit from before, and in each inspection that the original doesn't have
 * a fault that it wasn't asked about. Run it while the shoot is held, since
 * `edit` writes these.
 */
export const upgradeOldEdits = Effect.fn('upgradeOldEdits')(function* (
  shoot: ShootFiles,
) {
  for (const folder of yield* editFolders(shoot)) {
    const { files, isRecordOld, faults, inspections } = yield* oldIn(folder);
    const record = isRecordOld
      ? yield* readJson(EditRecord, files.record)
      : Option.none();
    if (Option.isSome(record)) {
      yield* writeJson(EditRecord, files.record, {
        ...record.value,
        removed: yield* removedBy(record.value, files),
      });
    }
    yield* Effect.forEach(faults, (file) => rewritten(Inspection, file));
    yield* Effect.forEach(inspections, (file) =>
      rewritten(Schema.Array(Fault), file),
    );
  }
});
