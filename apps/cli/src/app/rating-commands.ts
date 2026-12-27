import { Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import { compareWithOwner } from '../features/benchmark/benchmark.ts';
import { judgeMoments } from '../features/cull/cull.ts';
import { disputedBetween } from '../features/rating/disputed.ts';
import { sampleOf } from '../features/rating/sample.ts';
import { comparisonLink, ratingLink } from '../shared/address.ts';
import type { Moment } from '../shared/domain.ts';
import { askToCompare } from '../shared/edit-comparisons.ts';
import { comparisonResults } from '../shared/edit-results.ts';
import { StepMissing } from '../shared/errors/errors.ts';
import { judgeOf } from '../shared/judge.ts';
import { askToRate, readRatings } from '../shared/ratings.ts';
import { Spending } from '../shared/spending.ts';
import { type OpenShoot, openShoot } from '../shared/store.ts';
import { sameAs, verdicts } from '../shared/verdicts.ts';
import { Vision } from '../shared/vision.ts';
import { workOn } from '../shared/work.ts';
import {
  bounded,
  fail,
  flag,
  optionalInt,
  shootArgument,
  visionModel,
} from './command-inputs.ts';
import { emit, emitWithCost } from './output.ts';

const defaultSample = 60;
const mostMoments = 1000;
/** What a model that is to be compared thinks of the shoot. */
const verdictsToCompare = Effect.fn('verdictsToCompare')(function* (
  open: OpenShoot,
  model: string,
) {
  const judged = yield* verdicts(open, model);
  if (judged.length === 0) {
    const { name } = open.shoot;
    return yield* new StepMissing({
      message: `${model} has judged no photos of ${name} yet. Run \`keepsake cull ${name} --model ${model}\` first.`,
    });
  }
  return judged;
});

/** The moments to rate: a mix, or those two models judged differently. */
const momentsToRate = Effect.fn('momentsToRate')(function* (
  open: OpenShoot,
  model: Option.Option<string>,
  between: ReadonlyArray<string>,
  count: number,
) {
  const [left, right, ...more] = between;
  if (left === undefined) {
    const judged = yield* verdicts(open, yield* judgeOf(open, model));
    return sampleOf(open.moments, judged, count);
  }
  if (right === undefined || more.length > 0) {
    return yield* fail('Give --between two times, once for each model.');
  }
  return disputedBetween(
    open.moments,
    [
      yield* verdictsToCompare(open, left),
      yield* verdictsToCompare(open, right),
    ],
    count,
  );
});

export const rate = Command.make(
  'rate',
  {
    shoot: shootArgument,
    moments: optionalInt(
      'moments',
      `How many moments to rate (default ${defaultSample})`,
    ),
    model: visionModel,
    between: Flag.String('between').pipe(
      Flag.withDescription(
        'Ask about the moments that two models judged most differently, instead of a mix. Give it two times, once for each model.',
      ),
      Flag.atLeast(0),
    ),
  },
  ({ shoot, moments, model, between }) =>
    Effect.gen(function* () {
      const count = yield* bounded('moments', moments, {
        fallback: defaultSample,
        min: 1,
        max: mostMoments,
      });
      const open = yield* openShoot(shoot);
      const sample = yield* momentsToRate(open, model, between, count);
      yield* askToRate(open, sample);
      const rated = new Set(
        (yield* readRatings(open)).map(({ moment }) => moment),
      );
      yield* emit({
        shoot,
        link: yield* ratingLink(shoot),
        moments: sample.length,
        rated: sample.filter(({ id }) => rated.has(id)).length,
      });
    }),
).pipe(
  Command.withDescription(
    'Ask the owner on the page to choose the best photo of some moments, give it stars and say which others are worth keeping, without seeing what a model thinks.',
  ),
);

/**
 * Where a benchmark keeps its verdict on a moment as it was rated. One that a
 * later scan changed is kept apart, so it doesn't replace the cull's verdict
 * on the moment as it is now.
 */
const ratedVerdictFiles =
  (open: OpenShoot) =>
  (model: string, { id, photos }: Moment) => {
    const now = open.moments.find((moment) => moment.id === id);
    return now !== undefined && sameAs(now.photos, photos)
      ? {
          verdict: open.files.verdict(model, id),
          answers: open.files.verdictAnswers(model, id),
        }
      : {
          verdict: open.files.ratedVerdict(model, id),
          answers: open.files.ratedVerdictAnswers(model, id),
        };
  };

export const bench = Command.make(
  'bench',
  {
    shoot: shootArgument,
    models: Flag.String('model').pipe(
      Flag.withDescription(
        'A vision model to measure, with its provider (default: the one that judged the shoot). Repeat it to compare several.',
      ),
      Flag.atLeast(0),
    ),
    again: flag('again', 'Ask about every rated moment again'),
  },
  ({ shoot, models, again }) =>
    workOn(shoot, (open) =>
      Effect.gen(function* () {
        const ratings = yield* readRatings(open);
        // The moments as they were rated, also when a later scan grouped the
        // photos differently.
        const moments = ratings.map(({ moment, photos }) => ({
          id: moment,
          photos,
        }));
        if (moments.length === 0) {
          return yield* new StepMissing({
            message: `No moment of ${shoot} is rated yet. Run \`keepsake rate ${shoot}\` first.`,
          });
        }
        const results = yield* Effect.forEach(
          models.length === 0 ? [yield* judgeOf(open, Option.none())] : models,
          (model) =>
            Effect.gen(function* () {
              const { verdicts: judged, failed } = yield* judgeMoments(
                open,
                moments,
                again,
                ratedVerdictFiles(open),
              ).pipe(Effect.provide(Vision.layer(model)));
              return { model, ...compareWithOwner(judged, ratings), failed };
            }),
        );
        return { shoot, results };
      }),
    ).pipe(Effect.flatMap(emitWithCost), Effect.provide(Spending.layer)),
).pipe(
  Command.withDescription(
    'Measure how well vision models agree with the ratings: whether they find the best frame of a burst, and whether they score what the owner would keep above the rest',
  ),
);

export const rateEdits = Command.make(
  'rate-edits',
  {
    shoots: Argument.String('shoot').pipe(
      Argument.withDescription(
        'A shoot that edited the same photos as the others, with another image model or level',
      ),
      Argument.variadic({ min: 2 }),
    ),
    results: flag(
      'results',
      'Also print what the answers so far say about each shoot',
    ),
  },
  ({ shoots, results }) =>
    Effect.gen(function* () {
      const comparison = yield* askToCompare(shoots);
      yield* emit({
        comparison: comparison.id,
        link: yield* comparisonLink(comparison.id),
        shoots: comparison.shoots,
        photos: comparison.photos.length,
        answered: comparison.answers.length,
        ...(results ? yield* comparisonResults(comparison) : {}),
      });
    }),
).pipe(
  Command.withDescription(
    "Ask the owner on the page to judge the edits that shoots made of the same photos, without knowing which image model made which: whether they would keep each one, and which is best. With --results, says for each shoot how many edits they would keep, how often its edit was best, what a kept edit cost, and how often they agreed with keepsake's review.",
  ),
);
