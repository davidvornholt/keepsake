import { Effect, Option, Schema } from 'effect';
import { wholePicture } from '../../shared/boxes.ts';
import { Box, EditRecord, type Photo, type Pick } from '../../shared/domain.ts';
import type { EditFiles } from '../../shared/edit-files.ts';
import { withPhoto } from '../../shared/lock.ts';
import { askReviewer, ReviewVision } from '../../shared/review-vision.ts';
import {
  atomically,
  exists,
  type OpenShoot,
  readJson,
  writeJson,
} from '../../shared/store.ts';
import { answered } from '../../shared/vision.ts';
import { wishIn, writeWish } from '../../shared/wishes.ts';
import { isGoingOn, noteProgress } from './anew.ts';
import { bestEdit, captionOf, type Job, writeEdit } from './best-edit.ts';
import { correct, type CorrectionFiles } from './correct/correct.ts';
import {
  Change,
  findPlaces,
  inMarked,
  markedRemovals,
  type Place,
} from './correct/places.ts';
import { shownIn } from './describe.ts';
import { keepEarlier } from './earlier.ts';
import { finish } from './finish.ts';
import { ImageModel } from './image-model.ts';
import { keptOnFace } from './keep-originals.ts';
import { keptPeople, NotPossible } from './people/not-possible.ts';
import { sentence } from './prompt.ts';
import { besideFinished, movedIn } from './start-over.ts';
import { bothWishes, emptied } from './wishes.ts';

export type EditOptions = {
  /** How many versions the image model makes at once. */
  readonly versions: number;
  /** Starts over, from the crop. */
  readonly again: boolean;
  /** What the user wants to be done. */
  readonly wish: string | null;
  /** Where they want it, in fractions of the finished photo. */
  readonly areas: ReadonlyArray<Box>;
};

export type ToEdit = {
  readonly pick: Pick;
  readonly photo: Photo;
};

/** How a photo was edited, if it has been. */
export const editOf = Effect.fn('editOf')(function* (
  open: OpenShoot,
  photo: string,
) {
  const files = open.files.edit(photo);
  return (yield* exists(files.final))
    ? yield* readJson(EditRecord, files.record)
    : Option.none<EditRecord>();
});

/** Forgets what is made anew. The camera's own picture is always kept. */
const forget = Effect.fn('forget')(function* (
  files: EditFiles,
  { again, wish }: EditOptions,
) {
  if (again) {
    yield* emptied(files.directory, [files.camera, files.wish, files.earlier]);
  } else if (wish !== null) {
    yield* emptied(files.directory, [
      files.camera,
      files.crop,
      files.input,
      files.earlier,
    ]);
  }
  if (wish !== null) {
    yield* writeWish(files.wish, wish);
  }
});

/** What came of a change to a finished photo, and that it is over. */
const Outcome = Schema.Struct({
  /** What was wanted and didn't work, each with why. */
  notDone: Schema.Array(Schema.String),
});
type Outcome = typeof Outcome.Type;

/** A photo's edit, and what was wanted of it and didn't work. */
export type Edited = Outcome & { readonly record: EditRecord };

const Areas = Schema.Array(Box);
const sameAreas = Schema.toEquivalence(Areas);

type ToChange = {
  readonly job: Job;
  readonly former: EditRecord;
  readonly files: CorrectionFiles;
  readonly wish: string;
  readonly areas: ReadonlyArray<Box>;
  /** The command that changes it, if one does. */
  readonly anew: string | null;
};

/** The models a change is made with, as what they make differs. */
const Models = Schema.Struct({
  imageModel: Schema.String,
  reviewModel: Schema.String,
});
const sameModels = Schema.toEquivalence(Models);

/**
 * Forgets an earlier change, but goes on with one that isn't over and is made
 * with the same models, since what it made was paid for.
 */
const begin = Effect.fn('begin')(function* ({ files, wish, areas }: ToChange) {
  const models = {
    imageModel: (yield* ImageModel).model,
    reviewModel: (yield* ReviewVision).model,
  };
  const modelsFile = `${files.directory}/models.json`;
  const before = yield* wishIn(files.request);
  const areasBefore = yield* readJson(Areas, files.areas);
  const modelsBefore = yield* readJson(Models, modelsFile);
  const isSame =
    before === wish &&
    sameAreas(
      Option.getOrElse(areasBefore, () => []),
      areas,
    ) &&
    Option.exists(modelsBefore, (known) => sameModels(known, models));
  if (!isSame || (yield* exists(files.outcome))) {
    yield* emptied(files.directory, []);
    yield* writeJson(Areas, files.areas, areas);
    yield* writeWish(files.request, wish);
  }
  yield* writeJson(Models, modelsFile, models);
});

/** What wasn't done, each with why. */
const because = (
  whats: ReadonlyArray<string>,
  why: string,
): ReadonlyArray<string> =>
  whats.map((what) => `${sentence(what)} ${sentence(why)}`);

/** What of the wishes a photo was edited with before can't be done. */
const notPossibleBefore = (files: EditFiles) =>
  Effect.map(
    readJson(NotPossible, files.notPossible),
    Option.getOrElse((): typeof NotPossible.Type => []),
  );

/** Changes single places of a finished photo. */
const changePlaces = Effect.fn('changePlaces')(function* (
  { job, former, files, wish, areas }: ToChange,
  places: ReadonlyArray<Place>,
  /** What of the wish can't be done at all. */
  notPossible: ReadonlyArray<string>,
) {
  const image = yield* ImageModel;
  const { file, description, attempts, left } = yield* askReviewer(
    correct({
      open: job.open,
      versions: job.versions,
      files,
      places,
      areas: areas.length === 0 ? null : areas,
    }),
  );
  const notDone = [
    ...left.map(({ place, problem }) =>
      [...place.what, ...(problem === null ? [] : [problem])]
        .map(sentence)
        .join(' '),
    ),
    ...because(notPossible, keptPeople),
  ];
  if (file === null) {
    return { record: former, notDone } satisfies Edited;
  }
  // What was described before is right only when everything was removed.
  const isAsDescribed =
    left.length === 0 && places.every(({ isRemoval }) => isRemoval);
  const shown = isAsDescribed
    ? (description ?? job.description)
    : yield* askReviewer(
        shownIn(job.open.shoot, files, { file, frame: wholePicture }, []),
      );
  const caption = captionOf(job, shown, true);
  yield* atomically(files.final, (draft) =>
    finish(file, job.camera, draft, caption),
  ).pipe(withPhoto(job.open.files, job.photo.id));
  const record: EditRecord = {
    ...former,
    // Also where it was the camera's own picture before.
    version: 'ai',
    model: image.model,
    review: [
      `Changed: ${sentence(wish)}`,
      ...notDone.map((what) => `Not done: ${what}`),
    ].join(' '),
    attempts,
  };
  const { record: recordFile, wish: wishFile } = job.files;
  yield* writeJson(EditRecord, recordFile, record);
  const before = yield* notPossibleBefore(job.files);
  yield* writeJson(NotPossible, job.files.notPossible, [
    ...new Set([...before, ...notPossible]),
  ]);
  yield* writeWish(wishFile, bothWishes(yield* wishIn(wishFile), wish));
  return { record, notDone } satisfies Edited;
});

/**
 * Edits all of a photo anew. The edit it has stays until that is better, and
 * then until the new one is moved in with its record.
 */
const changeAll = Effect.fn('changeAll')(function* (
  { job, former, files, wish, anew }: ToChange,
  {
    back,
    notPossible,
  }: {
    /** What the marks show of what is to come back, for this edit only. */
    readonly back: ReadonlyArray<string>;
    /** What of this wish can't be done, as far as that is known. */
    readonly notPossible: ReadonlyArray<string>;
  },
) {
  const { crop, input, wish: wishFile } = job.files;
  const wanted = bothWishes(yield* wishIn(wishFile), wish);
  yield* writeWish(files.wish, wanted);
  const before = yield* notPossibleBefore(job.files);
  const staged: Job = {
    ...job,
    notPossible: [...new Set([...before, ...notPossible])],
    wish:
      back.length === 0
        ? wanted
        : `${sentence(wanted)} What they marked to come back: ${back.map(sentence).join(' ')}`,
    files: { ...files, crop, input, final: files.newFinal },
  };
  const made = yield* bestEdit(staged);
  // The user was told about the earlier wishes when they were carried out, and
  // is told again only about what they ask for again. `onFaces` is left out, as
  // it doesn't say which wish it is from, and what this one wants to have taken
  // off a face is in `notPossible`.
  const notDone = because(
    made.prepared.peopleStay.filter(
      (what) => notPossible.includes(what) || !before.includes(what),
    ),
    keptPeople,
  );
  if (made.best === null) {
    return {
      record: former,
      notDone: [made.notes, ...notDone],
    } satisfies Edited;
  }
  const record = yield* writeEdit(staged, made);
  // Moved in as well, so that a move that stopped and that the next run
  // finishes counts as a done change instead of being made again.
  yield* noteProgress(files, anew, notDone);
  yield* movedIn(job.open, job.photo.id, 'correction');
  return { record, notDone } satisfies Edited;
});

/** Changes a finished photo, as little of it as the wish is about. */
const change = Effect.fn('change')(function* (toChange: ToChange) {
  const { former, files, wish, areas } = toChange;
  yield* begin(toChange);
  const { removed } = former;
  const found = yield* askReviewer(
    answered(
      Change,
      files.places,
      findPlaces(
        files.final,
        wish,
        areas,
        removed.map(({ what }) => what),
      ),
    ),
  );
  const { everywhere, places } = inMarked(found, areas);
  const { notPossible } = found;
  if (!everywhere && places.length === 0) {
    const other = notPossible.length === 0 ? '' : ' else';
    const nothing =
      areas.length === 0
        ? `The photo shows nothing${other} that the wish is about.`
        : `Nothing${other} that the wish is about can change inside the marked places alone.`;
    return {
      record: former,
      notDone: [...because(notPossible, keptPeople), nothing],
    } satisfies Edited;
  }
  return everywhere
    ? yield* changeAll(toChange, {
        back: found.bringsBack ? markedRemovals(removed, areas) : [],
        notPossible,
      })
    : yield* changePlaces(toChange, places, notPossible);
});

/**
 * Crops, edits and reviews one photo and writes the finished file, or changes
 * the one there is as the user wants.
 */
export const editPhoto = Effect.fn('editPhoto')(function* (
  open: OpenShoot,
  { pick, photo }: ToEdit,
  options: EditOptions,
  /** The command that starts it over or edits it with a wish, if one does. */
  anew: string | null,
) {
  const files = open.files.edit(photo.id);
  const jobFor = (wanted: string | null, inFiles: EditFiles = files): Job => ({
    open,
    pick,
    photo,
    files: inFiles,
    camera: {
      original: `${open.shoot.source}/${photo.file}`,
      timeZone: open.shoot.timeZone,
    },
    description: pick.description,
    wish: wanted,
    notPossible: [],
    versions: options.versions,
  });
  const { wish, areas, again } = options;
  const former = Option.getOrNull(yield* editOf(open, photo.id));
  const isResumed = anew !== null && (yield* isGoingOn(files, anew));
  const noted = (notDone: ReadonlyArray<string> | null) =>
    noteProgress(files, anew, notDone);
  if (!isResumed) {
    yield* keepEarlier(files);
  }
  // Marked places change alone, also in the camera's own picture. An edit anew
  // that this command started goes on as one, also once it is written.
  const isChange =
    !isResumed &&
    former !== null &&
    (former.version === 'ai' || areas.length > 0);
  if (wish !== null && wish !== '' && !again && isChange) {
    const { correction } = files;
    const changed = yield* change({
      job: jobFor(wish),
      former,
      files: correction,
      wish,
      areas,
      anew,
    });
    yield* writeJson(Outcome, correction.outcome, {
      notDone: changed.notDone,
    });
    yield* noted(changed.notDone);
    return changed;
  }
  const isBeside = isResumed
    ? yield* exists(files.startOver.directory)
    : former !== null;
  const room: EditFiles = isBeside
    ? {
        ...files.startOver,
        ...(again ? {} : { crop: files.crop, input: files.input }),
      }
    : files;
  // What this command made before it stopped stays, since it cost money.
  if (!isResumed) {
    yield* (
      isBeside ? besideFinished(files, wish) : forget(files, options)
    ).pipe(withPhoto(open.files, photo.id));
    yield* noted(null);
  }
  const job = jobFor(yield* wishIn(room.wish), room);
  const made = yield* bestEdit(job);
  const record = yield* writeEdit(job, made);
  if (isBeside) {
    yield* movedIn(open, photo.id, 'startOver');
  }
  const { onFaces, peopleStay } = made.prepared;
  const stays = [
    ...because(onFaces, keptOnFace),
    ...because(peopleStay, keptPeople),
  ];
  // Where the camera's own picture was kept, its record says why. That comes
  // first here, as the page shows either the record or what wasn't done.
  const isWorthSaying = job.wish !== null && stays.length > 0;
  const kept = isWorthSaying ? [made.notes, ...stays] : [];
  const left = made.best === null ? kept : stays;
  yield* noted(left);
  return { record, notDone: left } satisfies Edited;
});
