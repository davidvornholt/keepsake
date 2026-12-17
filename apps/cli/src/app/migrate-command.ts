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
  countOldPublication,
  upgradeOldPublication,
} from '../shared/adoption.ts';
import { listAlbums } from '../shared/immich.ts';
import {
  exclusively,
  withAlbum,
  withChoice,
  withUploads,
} from '../shared/lock.ts';
import {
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

/** How many records of each shape from before the shoot has. */
const oldRecordsOf = Effect.fn('oldRecordsOf')(function* (files: ShootFiles) {
  return {
    ...(yield* countOldPublication(files)),
    marksOfOldKinds: yield* countOldMarks(files),
    ...(yield* countOldEdits(files)),
  };
});

type OldRecords = Effect.Success<ReturnType<typeof oldRecordsOf>>;

/** Only the kinds of which some are left. */
const leftOf = (records: OldRecords) =>
  Object.fromEntries(Object.entries(records).filter(([, count]) => count > 0));

const upgrade = (
  name: string,
  /** Asked once, and only once a shoot needs it. */
  albums: typeof listAlbums,
) =>
  Effect.gen(function* () {
    const files = yield* shootFiles(name);
    return yield* Effect.gen(function* () {
      const open = yield* openShoot(name);
      yield* upgradeOldEdits(files);
      yield* retireOldMarks(files);
      const {
        publicationWithoutAlbumId,
        publicationNotTakenOn,
        uploadsWithoutAdded,
      } = yield* countOldPublication(files);
      if (
        publicationWithoutAlbumId +
          publicationNotTakenOn +
          uploadsWithoutAdded >
        0
      ) {
        yield* Effect.flatMap(albums, (all) =>
          upgradeOldPublication(open, all),
        ).pipe(withAlbum(files), withUploads(files), withChoice(files));
      }
    }).pipe(exclusively(files));
  });

export const migrate = Command.make(
  'migrate',
  {
    check: flag('check', 'Only count what is left, and change nothing'),
  },
  ({ check }) =>
    Effect.gen(function* () {
      const names = yield* shootNames;
      const albums = yield* Effect.cached(listAlbums);
      const busy: Array<string> = [];
      const left: Record<string, Record<string, number>> = {};
      for (const name of names) {
        const files = yield* shootFiles(name);
        const old = leftOf(yield* oldRecordsOf(files));
        if (!check && Object.keys(old).length > 0) {
          yield* upgrade(name, albums).pipe(
            Effect.catchTag('ShootBusy', () =>
              Effect.sync(() => busy.push(name)),
            ),
          );
        }
        const now = check ? old : leftOf(yield* oldRecordsOf(files));
        if (Object.keys(now).length > 0) {
          left[name] = now;
        }
      }
      yield* emit(check ? { left } : { busy, left });
    }),
).pipe(
  Command.withDescription(
    'Bring the records that older versions of keepsake saved for every shoot on this machine to the current shape, keeping what they meant, and list by shoot what is left of them. It asks Immich about the albums and never a model. Run it again after it stopped or found a shoot busy. A publication can keep no album id when Immich has no single album of its name.',
  ),
);
