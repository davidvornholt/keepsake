import { createHash } from 'node:crypto';
import { Effect, FileSystem, Option, Path, Schema } from 'effect';
import { EditRecord } from './domain.ts';
import type { EditFiles } from './edit-files.ts';
import { InvalidInput, StepMissing } from './errors/errors.ts';
import {
  exists,
  type OpenShoot,
  openShoot,
  readJson,
  writeJson,
} from './store.ts';
import { xdgDirectory } from './xdg.ts';

// A blind comparison of image models: shoots that edited the same photos,
// each with another model or level, and what the owner thinks of each edit.
// The page names the edits of a photo A, B, C… in an order of their own, so
// nothing tells which model made which.

/** The labels of the edits of a photo; there are no more shoots than these. */
export const labels = 'ABCDEFGH';

const Comparison = Schema.Struct({
  shoots: Schema.Array(Schema.String),
  /** The photos that every one of the shoots edited. */
  photos: Schema.Array(Schema.String),
});
export type Comparison = typeof Comparison.Type;

/**
 * What the owner says of the edits of one photo: those they would keep in
 * their album, and the best one, or null when none beats the camera. Stored
 * by shoot; the page sends and gets labels instead.
 */
export const EditAnswer = Schema.Struct({
  photo: Schema.String,
  kept: Schema.Array(Schema.String),
  best: Schema.NullOr(Schema.String),
});
export type EditAnswer = typeof EditAnswer.Type;
const EditAnswers = Schema.Array(EditAnswer);

const idLength = 10;
const idPattern = /^[0-9a-f]{10}$/u;

const hashOf = (text: string | Uint8Array) =>
  createHash('sha256').update(text).digest('hex');

/** The same shoots always make the same comparison, in whatever order. */
export const comparisonId = (shoots: ReadonlyArray<string>) =>
  hashOf(shoots.toSorted().join('\n')).slice(0, idLength);

/** The shoots in the order of a photo's labels, the same every time. */
export const inLabelOrder = (
  id: string,
  photo: string,
  shoots: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  shoots.toSorted((left, right) =>
    hashOf(`${id}\n${photo}\n${left}`).localeCompare(
      hashOf(`${id}\n${photo}\n${right}`),
    ),
  );

const comparisonFiles = Effect.fn('comparisonFiles')(function* (id: string) {
  if (!idPattern.test(id)) {
    return yield* new InvalidInput({
      message: `There is no comparison called ${JSON.stringify(id)}.`,
    });
  }
  const path = yield* Path.Path;
  const data = yield* xdgDirectory('XDG_DATA_HOME', '.local/share');
  const root = path.join(data, 'keepsake', 'comparisons', id);
  return {
    comparison: path.join(root, 'comparison.json'),
    answers: path.join(root, 'answers.json'),
  };
});

const Batch = Schema.Array(Schema.Int);
const Review = Schema.Struct({ good: Schema.Array(Schema.Int) });

/** The last attempt of an edit, if it made any versions. */
const lastAttempt = Effect.fn('lastAttempt')(function* (files: EditFiles) {
  let last = 0;
  while (yield* exists(files.batch(last + 1))) {
    last += 1;
  }
  return last;
});

/**
 * The picture of what the image model drew for a photo that keepsake gave
 * the camera's picture instead: the best version of the last attempt that
 * the review let pass, else its first, as mended and with the original's
 * people put back as far as that was done.
 */
const drawnPicture = Effect.fn('drawnPicture')(function* (files: EditFiles) {
  const attempt = yield* lastAttempt(files);
  if (attempt === 0) {
    return Option.none<EditKind>();
  }
  const batch = Option.getOrElse(
    yield* readJson(Batch, files.batch(attempt)),
    (): ReadonlyArray<number> => [],
  );
  const good = Option.match(yield* readJson(Review, files.review(attempt)), {
    onNone: (): ReadonlyArray<number> => [],
    onSome: ({ good: indices }) => indices,
  });
  // The review counts the versions of the attempt from 0, the best first.
  const number = batch[good[0] ?? 0] ?? batch[0];
  if (number === undefined) {
    return Option.none<EditKind>();
  }
  for (const [kind, file] of [
    [`version-${number}-mended`, files.versionMended(number)],
    [`version-${number}-kept`, files.versionWithOriginals(number)],
    [`version-${number}`, files.version(number)],
  ] as const) {
    if (yield* exists(file)) {
      return Option.some<EditKind>(kind);
    }
  }
  return Option.none<EditKind>();
});

/** The finished photo, or a version that the image model drew. */
export type EditKind = 'final' | `version-${string}`;

/** A finished edit of a photo, and the picture of it to compare. */
export type ComparedEdit = {
  readonly record: EditRecord;
  readonly kind: EditKind;
};

/** The edit of a photo to compare, if the shoot finished one. */
export const comparedEdit = Effect.fn('comparedEdit')(function* (
  open: OpenShoot,
  photo: string,
) {
  const files = open.files.edit(photo);
  const record = yield* readJson(EditRecord, files.record);
  if (Option.isNone(record)) {
    return Option.none<ComparedEdit>();
  }
  const finished: Option.Option<EditKind> = (yield* exists(files.final))
    ? Option.some('final')
    : Option.none();
  const kind =
    record.value.version === 'ai' ? finished : yield* drawnPicture(files);
  return Option.map(kind, (found) => ({ record: record.value, kind: found }));
});

/** The photos a shoot finished an edit of, in the order they were taken. */
export const editedPhotos = Effect.fn('editedPhotos')(function* (
  open: OpenShoot,
) {
  const found = yield* Effect.forEach([...open.photos.keys()], (photo) =>
    Effect.map(comparedEdit(open, photo), (edit) =>
      Option.map(edit, () => photo),
    ),
  );
  return found.flatMap((photo) => Option.toArray(photo));
});

/**
 * Whether the shoots started the edits of a photo from the same camera's
 * crop. Only then is it one photo, edited by each of them, and the crop
 * the page shows under every edit the one it was made from.
 */
const isSameCrop = Effect.fn('isSameCrop')(function* (
  opened: ReadonlyArray<OpenShoot>,
  photo: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const files = opened.map((open) => open.files.edit(photo).input);
  // A shoot that lost its crop of the photo can't say what it edited.
  const found = yield* Effect.forEach(files, exists);
  if (!found.every(Boolean)) {
    return false;
  }
  const crops = yield* Effect.forEach(files, (file) =>
    Effect.map(fs.readFile(file), hashOf),
  );
  return new Set(crops).size === 1;
});

/** Every answer, also about photos the comparison no longer has. */
const readAnswers = (file: string) =>
  Effect.map(
    readJson(EditAnswers, file),
    Option.getOrElse((): ReadonlyArray<EditAnswer> => []),
  );

export const readComparison = Effect.fn('readComparison')(function* (
  id: string,
) {
  const files = yield* comparisonFiles(id);
  const comparison = yield* readJson(Comparison, files.comparison);
  if (Option.isNone(comparison)) {
    return yield* new StepMissing({
      message: `There is no comparison called ${id}. Run \`keepsake rate-edits <shoot> <shoot>…\` first.`,
    });
  }
  const answers = yield* readAnswers(files.answers);
  const asked = new Set(comparison.value.photos);
  return {
    id,
    ...comparison.value,
    answers: answers.filter(({ photo }) => asked.has(photo)),
  };
});
export type ReadComparison = Effect.Success<ReturnType<typeof readComparison>>;

/**
 * Notes a comparison of shoots, with the photos all of them edited, and
 * keeps what the owner said of those photos before.
 */
export const askToCompare = Effect.fn('askToCompare')(function* (
  names: ReadonlyArray<string>,
) {
  const shoots = [...new Set(names)];
  if (shoots.length < 2 || shoots.length > labels.length) {
    return yield* new InvalidInput({
      message: `Compare between 2 and ${labels.length} different shoots.`,
    });
  }
  const opened = yield* Effect.forEach(shoots, openShoot);
  const edited = yield* Effect.forEach(opened, editedPhotos);
  const [first = [], ...others] = edited;
  const photos = yield* Effect.filter(
    first.filter((photo) => others.every((theirs) => theirs.includes(photo))),
    (photo) => isSameCrop(opened, photo),
  );
  if (photos.length === 0) {
    return yield* new InvalidInput({
      message: `${shoots.join(', ')} share no photos edited from the same camera's crop. Compare shoots that edited the same photos, such as copies of one shoot that each ran \`keepsake edit\` with another --image-model.`,
    });
  }
  const id = comparisonId(shoots);
  yield* writeJson(Comparison, (yield* comparisonFiles(id)).comparison, {
    shoots,
    photos,
  });
  return yield* readComparison(id);
});

/** The answer about a photo in labels, as the page knows the edits. */
export const inLabels = (
  { id, shoots }: Pick<ReadComparison, 'id' | 'shoots'>,
  answer: EditAnswer,
): EditAnswer => {
  const order = inLabelOrder(id, answer.photo, shoots);
  const labelOf = (shoot: string) => labels[order.indexOf(shoot)] ?? '';
  return {
    photo: answer.photo,
    kept: answer.kept.map(labelOf).toSorted(),
    best: answer.best === null ? null : labelOf(answer.best),
  };
};

/** Saves what the page says of a photo, in place of what it said before. */
export const saveEditAnswer = Effect.fn('saveEditAnswer')(function* (
  id: string,
  given: EditAnswer,
) {
  const comparison = yield* readComparison(id);
  const order = inLabelOrder(id, given.photo, comparison.shoots);
  const shootOf = (label: string) =>
    label.length === 1 ? order[labels.indexOf(label)] : undefined;
  const kept = given.kept.map(shootOf);
  const best = given.best === null ? null : shootOf(given.best);
  const isPossible =
    comparison.photos.includes(given.photo) &&
    new Set(given.kept).size === given.kept.length &&
    kept.every((shoot) => shoot !== undefined) &&
    best !== undefined &&
    (best === null || kept.includes(best));
  if (!isPossible) {
    return yield* new InvalidInput({
      message: 'The answer doesn’t fit the edits of its photo.',
    });
  }
  const files = yield* comparisonFiles(id);
  yield* writeJson(EditAnswers, files.answers, [
    ...(yield* readAnswers(files.answers)).filter(
      ({ photo }) => photo !== given.photo,
    ),
    {
      photo: given.photo,
      kept: kept.filter((shoot) => shoot !== undefined),
      best,
    },
  ]);
});
