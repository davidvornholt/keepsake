import { Effect, Option } from 'effect';
import { EditRecord } from './domain.ts';
import {
  comparedEdit,
  type EditAnswer,
  editedPhotos,
  type ReadComparison,
} from './edit-comparisons.ts';
import { SpendingRecord } from './spending-record.ts';
import { openShoot, readJson } from './store.ts';

// What the owner's answers say about each shoot of a comparison, and so about
// the image model and level it edited with.

/** What is known of a shoot without the owner. */
export type ShootFacts = {
  readonly shoot: string;
  /** The image models of its edits, with their level. */
  readonly models: ReadonlyArray<string>;
  /** How many photos it edited, also those not compared. */
  readonly edited: number;
  /** What its image models cost, for all of those edits. */
  readonly dollars: number;
  /** The compared photos whose edit keepsake's review let into the album. */
  readonly reviewKept: ReadonlySet<string>;
};

const decimals = 1000;
const rounded = (value: number) => Math.round(value * decimals) / decimals;
const shareOf = (count: number, total: number) =>
  total === 0 ? null : rounded(count / total);

/** Compares the shoots by the owner's answers. */
export const resultsOf = (
  shoots: ReadonlyArray<ShootFacts>,
  answers: ReadonlyArray<EditAnswer>,
) => {
  const total = answers.length;
  const countOf = (isIt: (answer: EditAnswer) => boolean) =>
    answers.filter(isIt).length;
  const camera = countOf(({ best }) => best === null);
  return {
    answered: total,
    /** How often no edit beat the camera's own picture. */
    cameraBest: camera,
    cameraBestShare: shareOf(camera, total),
    shoots: shoots.map(({ shoot, models, edited, dollars, reviewKept }) => {
      const isKept = (answer: EditAnswer) => answer.kept.includes(shoot);
      const kept = countOf(isKept);
      const best = countOf((answer) => answer.best === shoot);
      const perEdit = edited === 0 ? null : dollars / edited;
      return {
        shoot,
        model: models.join(', '),
        kept,
        keptShare: shareOf(kept, total),
        best,
        bestShare: shareOf(best, total),
        dollarsPerEdit: perEdit === null ? null : rounded(perEdit),
        dollarsPerKeptEdit:
          perEdit === null || kept === 0
            ? null
            : rounded((perEdit * total) / kept),
        /** How often the owner would keep what keepsake's review let in, and drop what it didn't. */
        agreedWithReview: shareOf(
          countOf((answer) => isKept(answer) === reviewKept.has(answer.photo)),
          total,
        ),
        reviewKeptOwnerDropped: countOf(
          (answer) => reviewKept.has(answer.photo) && !isKept(answer),
        ),
        ownerKeptReviewDropped: countOf(
          (answer) => !reviewKept.has(answer.photo) && isKept(answer),
        ),
      };
    }),
  };
};
export type EditResults = ReturnType<typeof resultsOf>;

/** What the shoot's files say about it. */
const factsOf = Effect.fn('factsOf')(function* (
  name: string,
  photos: ReadonlyArray<string>,
) {
  const open = yield* openShoot(name);
  const edits = yield* Effect.forEach(photos, (photo) =>
    Effect.map(
      comparedEdit(open, photo),
      Option.map(({ record }) => record),
    ),
  );
  // What the shoot paid is spread over all of its edits, so the models are
  // those of all of them too.
  const edited = yield* editedPhotos(open);
  const records = yield* Effect.forEach(edited, (photo) =>
    readJson(EditRecord, open.files.edit(photo).record),
  );
  const models = [
    ...new Set(
      records
        .flatMap((record) => Option.toArray(record))
        .map(({ model }) => model),
    ),
  ];
  const spent = Option.getOrElse(
    yield* readJson(SpendingRecord, open.files.spending),
    (): SpendingRecord => ({}),
  );
  return {
    shoot: name,
    models,
    edited: edited.length,
    dollars: models.reduce(
      (sum, model) => sum + (spent[model]?.dollars ?? 0),
      0,
    ),
    reviewKept: new Set(
      photos.filter((_, at) =>
        Option.exists(
          edits[at] ?? Option.none(),
          ({ version }) => version === 'ai',
        ),
      ),
    ),
  } satisfies ShootFacts;
});

/** The results of a comparison, from the answers given so far. */
export const comparisonResults = Effect.fn('comparisonResults')(function* ({
  shoots,
  photos,
  answers,
}: ReadComparison) {
  const facts = yield* Effect.forEach(shoots, (shoot) =>
    factsOf(shoot, photos),
  );
  return resultsOf(facts, answers);
});
