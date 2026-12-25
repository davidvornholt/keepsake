import { Effect, Option } from 'effect';
import { EditRecord } from '../../shared/domain.ts';
import { digestOf, readJson, type ShootFiles } from '../../shared/store.ts';
import type { Called } from './calls.ts';
import { forgetOperation, type Step, stopped, versionOf } from './carry-out.ts';
import { type Carrying, type Progress, saveCarrying } from './carrying.ts';
import { handOverOf } from './handed.ts';
import { answerFor, changeUsedUp } from './mark-answers.ts';
import { editOrder, publishOrder } from './order-steps.ts';
import type { Mark } from './schemas.ts';
import {
  busyFor,
  current,
  type Doing,
  type Edited,
  editedIn,
  isBusy,
} from './step-outputs.ts';
import { isStillWanted } from './wanted.ts';

// Carries out one step with a keepsake command, and notes what came of it.

const changedSince =
  'The photo was edited again after this change was made, so it isn’t put into the album. Go on to make the change again.';

/**
 * Whether a command did nothing for a mark as its photo was taken out, or
 * its taking out waited. The plan answers for it once Immich took the photo
 * out, or goes on with the mark when that failed.
 */
const isPhotoTakenOut = (called: Called) =>
  called.kind === 'failed' && called.tag === 'PhotoTakenOut';

/** Whether a photo's finished file is still the one an edit left. */
const isStill = (
  files: ShootFiles,
  { photo, digest }: { readonly photo: string; readonly digest: string },
) =>
  digestOf(files.edit(photo).final).pipe(
    Effect.map((now) => now === digest),
    Effect.orElseSucceed(() => false),
  );

/**
 * The shoot as noted with what came of a mark's edit, which is no more to be
 * read under its operation: another attempt is another edit.
 */
const withEdit = (
  carrying: Carrying,
  mark: Mark,
  edited: Progress['edited'],
  digest: string | null = null,
): Carrying => ({
  ...carrying,
  marks: {
    ...carrying.marks,
    [mark.id]: {
      operation: null,
      before: carrying.marks[mark.id]?.before ?? null,
      edited,
      digest,
      published: false,
    },
  },
});

/** Stops a mark's change for the owner's word, to try it again as a new edit. */
const markStopped = (
  files: ShootFiles,
  carrying: Carrying,
  mark: Mark,
  {
    reason,
    needs,
  }: { readonly reason: string; readonly needs: 'money' | 'retry' },
) =>
  Effect.gen(function* () {
    yield* stopped(files, withEdit(carrying, mark, null), {
      reason,
      needs,
      handOver: yield* handOverOf(files, mark, {
        isPaying: needs === 'money',
      }),
      photos: [mark.photo],
    });
  });

/** Notes what came of a mark's edit, unless another edit came after it. */
const noteEdited = Effect.fn('noteEdited')(function* (
  files: ShootFiles,
  carrying: Carrying,
  mark: Mark,
  edited: Edited,
) {
  const { photo } = mark;
  const made = edited.finished?.find((one) => one.photo === photo);
  if (made !== undefined && !(yield* isStill(files, made))) {
    // Another edit came after it, so it isn't what the owner agreed to.
    yield* markStopped(files, carrying, mark, {
      reason: changedSince,
      needs: 'retry',
    });
    return;
  }
  const after = yield* versionOf(files, photo);
  const record = Option.getOrNull(
    yield* readJson(EditRecord, files.edit(photo).record),
  );
  const answer = answerFor({
    changed:
      after !== null && after !== (carrying.marks[mark.id]?.before ?? null),
    wish: mark.note,
    review: made?.review ?? record?.review ?? null,
    keptBecause:
      edited.keptFromCamera.find((one) => one.photo === photo)?.reason ?? null,
    notDone: edited.notDone.flatMap((one) =>
      one.photo === photo ? [one.what] : [],
    ),
  });
  yield* saveCarrying(
    files,
    withEdit(carrying, mark, answer, made?.digest ?? null),
  );
});

const recordMarkEdit = Effect.fn('recordMarkEdit')(function* (
  name: string,
  mark: Mark,
  called: Called,
) {
  const found = yield* current(name);
  if (found === null) {
    return;
  }
  const { open, carrying } = found;
  const { files } = open;
  const operation = carrying.marks[mark.id]?.operation;
  const edited = yield* editedIn(called);
  const { photo } = mark;
  const failed =
    typeof edited === 'string'
      ? edited
      : edited.failed.find((one) => one.photo === photo)?.reason;
  // `edit --mark` reads the album first, so this knows of a photo taken
  // out, and of one whose taking out waits, even when that failed since.
  const isTakenOut =
    isPhotoTakenOut(called) ||
    (typeof edited !== 'string' && edited.takenOut?.includes(photo) === true);
  if (
    isTakenOut ||
    (failed !== undefined && !(yield* isStillWanted(open, photo)))
  ) {
    yield* saveCarrying(files, withEdit(carrying, mark, null));
  } else if (failed !== undefined) {
    yield* markStopped(files, carrying, mark, {
      reason: `Changing the photo failed: ${failed}`,
      needs: 'retry',
    });
  } else if (typeof edited !== 'string' && edited.overBudget.includes(photo)) {
    // Still to be made with its wish, once the owner pays more.
    yield* markStopped(files, carrying, mark, {
      reason: changeUsedUp,
      needs: 'money',
    });
  } else if (typeof edited !== 'string') {
    yield* noteEdited(files, carrying, mark, edited);
  }
  yield* forgetOperation(files, operation);
});

const recordMarkPublish = Effect.fn('recordMarkPublish')(function* (
  name: string,
  mark: Mark,
  called: Called,
) {
  const found = yield* current(name);
  if (found === null) {
    return;
  }
  const { open, carrying } = found;
  const { files } = open;
  const progress = carrying.marks[mark.id];
  if (called.kind === 'failed' && called.tag === 'PhotoChanged') {
    // Another edit came in between, so it is made again once the owner says.
    yield* markStopped(files, carrying, mark, {
      reason: changedSince,
      needs: 'retry',
    });
    return;
  }
  if (called.kind === 'failed') {
    if (!isPhotoTakenOut(called) && (yield* isStillWanted(open, mark.photo))) {
      yield* stopped(files, carrying, {
        reason: `Putting the changed photo into the album failed: ${called.message}`,
        needs: 'retry',
        handOver: yield* handOverOf(files, mark),
        photos: [mark.photo],
      });
    }
    return;
  }
  if (progress !== undefined) {
    yield* saveCarrying(files, {
      ...carrying,
      toExplain: true,
      marks: { ...carrying.marks, [mark.id]: { ...progress, published: true } },
    });
  }
});

/** Notes that `explain` ran, which stops nothing when it failed. */
const explained = (name: string) =>
  Effect.gen(function* () {
    const found = yield* current(name);
    if (found !== null) {
      yield* saveCarrying(found.open.files, {
        ...found.carrying,
        toExplain: false,
      });
    }
  });

/** Carries out a step that needs a keepsake command. */
export const act = Effect.fn('act')(function* (
  name: string,
  step: Step,
  doing: Doing,
) {
  const { call, writing } = doing;
  const noting = writing.withPermits(1);
  switch (step.kind) {
    case 'editMark': {
      const { mark, budget, operation } = step;
      const called = yield* call([
        'edit',
        name,
        '--mark',
        mark.id,
        '--budget',
        `${budget}`,
        '--image-model',
        step.imageModel,
        '--operation',
        operation,
        '--hand-over',
        step.handOver,
      ]);
      return yield* isBusy(called)
        ? Effect.sleep(busyFor)
        : noting(recordMarkEdit(name, mark, called));
    }
    case 'publishMark': {
      const { mark, digest } = step;
      const called = yield* call([
        'publish',
        name,
        '--mark',
        mark.id,
        ...(digest === null ? [] : ['--digest', digest]),
      ]);
      return yield* isBusy(called)
        ? Effect.sleep(busyFor)
        : noting(recordMarkPublish(name, mark, called));
    }
    case 'editOrder':
      return yield* editOrder(name, step, doing);
    case 'publishOrder':
      return yield* publishOrder(name, step.handOver, doing);
    case 'wait':
      return yield* Effect.sleep(busyFor);
    case 'explain': {
      const called = yield* call(['explain', name]);
      return yield* isBusy(called)
        ? Effect.sleep(busyFor)
        : noting(explained(name));
    }
    default:
  }
});
