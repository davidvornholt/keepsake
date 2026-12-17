import { Effect } from 'effect';
import { Command } from 'effect/cli';
import {
  countOldEdits,
  upgradeOldEdits,
} from '../features/edit/old-records.ts';
import {
  countOldMarks,
  retireOldMarks,
} from '../features/light-table/marks.ts';
import {
  adoptOldPublication,
  countOldPublication,
  settleOldPublication,
} from '../shared/adoption.ts';
import { listAlbums, type NamedAlbum } from '../shared/immich.ts';
import {
  exclusively,
  withAlbum,
  withChoice,
  withUploads,
} from '../shared/lock.ts';
import {
  type OpenShoot,
  openShoot,
  type ShootFiles,
  shootFiles,
  shootNames,
} from '../shared/store.ts';
import { flag } from './command-inputs.ts';
import { emit } from './output.ts';

// Saved shoots can still hold records of shapes from before, which some
// readers still understand. This brings them to the current shape on this
// machine, and says what is left of them, so those readers can go once no
// installation has any.

const oldRecordsOf = Effect.fn('oldRecordsOf')(function* (files: ShootFiles) {
  return {
    ...(yield* countOldPublication(files)),
    marksOfOldKinds: yield* countOldMarks(files),
    ...(yield* countOldEdits(files)),
  };
});

type OldRecords = Effect.Success<ReturnType<typeof oldRecordsOf>>;

/** Only the kinds of which some are left. */
const leftOf = (records: Partial<OldRecords>) =>
  Object.fromEntries(
    Object.entries(records).filter(([, count]) => (count ?? 0) > 0),
  );

const hasOldPublication = (old: Partial<OldRecords>) =>
  (old.publicationWithoutAlbumId ?? 0) +
    (old.publicationNotTakenOn ?? 0) +
    (old.uploadsWithoutAdded ?? 0) >
  0;

/** Changes a shoot's publication while nothing else uses the shoot or its album. */
const withPublication =
  <E1, R1, E2, R2>(
    files: ShootFiles,
    albums: Effect.Effect<ReadonlyArray<NamedAlbum>, E1, R1>,
    change: (
      open: OpenShoot,
      albums: ReadonlyArray<NamedAlbum>,
    ) => Effect.Effect<void, E2, R2>,
  ) =>
  (open: OpenShoot) =>
    Effect.flatMap(albums, (all) => change(open, all)).pipe(
      withAlbum(files),
      withUploads(files),
      withChoice(files),
    );

export const migrate = Command.make(
  'migrate',
  {
    check: flag('check', 'Only count what is left, and change nothing'),
  },
  ({ check }) =>
    Effect.gen(function* () {
      const names = yield* shootNames;
      const old = new Map<string, Partial<OldRecords>>();
      for (const name of names) {
        old.set(name, leftOf(yield* oldRecordsOf(yield* shootFiles(name))));
      }
      if (check) {
        const left = Object.fromEntries(
          [...old].filter(([, kinds]) => Object.keys(kinds).length > 0),
        );
        return yield* emit({ left });
      }
      const albums = yield* Effect.cached(listAlbums);
      const busy = new Set<string>();
      /** Runs a step on each shoot that needs it, while no command works on it. */
      const eachShoot = <E, R>(
        needs: (old: Partial<OldRecords>) => boolean,
        step: (files: ShootFiles, open: OpenShoot) => Effect.Effect<void, E, R>,
      ) =>
        Effect.forEach(
          names.filter((name) => needs(old.get(name) ?? {})),
          (name) =>
            Effect.gen(function* () {
              const files = yield* shootFiles(name);
              yield* Effect.flatMap(openShoot(name), (open) =>
                step(files, open),
              ).pipe(exclusively(files));
            }).pipe(
              Effect.catchTag('ShootBusy', () =>
                Effect.sync(() => busy.add(name)),
              ),
            ),
          { discard: true },
        );
      // Every album is settled before anything is taken on, since a shoot
      // whose album is unknown counts for every album.
      yield* eachShoot(
        (kinds) => Object.keys(kinds).length > 0,
        (files, open) =>
          Effect.gen(function* () {
            yield* upgradeOldEdits(files);
            yield* retireOldMarks(files);
            if (hasOldPublication(yield* countOldPublication(files))) {
              yield* settleOldPublication(open).pipe(
                withAlbum(files),
                withUploads(files),
                withChoice(files),
              );
            }
          }),
      );
      yield* eachShoot(hasOldPublication, (files, open) =>
        withPublication(files, albums, adoptOldPublication)(open),
      );
      const left: Record<string, Record<string, number>> = {};
      for (const name of names) {
        const kinds = leftOf(yield* oldRecordsOf(yield* shootFiles(name)));
        if (Object.keys(kinds).length > 0) {
          left[name] = kinds;
        }
      }
      yield* emit({ busy: [...busy], left });
    }),
).pipe(
  Command.withDescription(
    'Bring the records that older versions of keepsake saved for every shoot on this machine to the current shape, keeping what they meant, and list by shoot what is left of them. It asks Immich about the albums and never a model. Run it again after it stopped or found a shoot busy. A publication can stay old while Immich has no single album of its name, or while its album shared by someone else is missing.',
  ),
);
