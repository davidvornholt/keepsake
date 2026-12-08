import { createHash } from 'node:crypto';
import { Effect, FileSystem, Option, Path } from 'effect';
import { developed } from '../../shared/develop.ts';
import {
  type Box,
  type Further,
  Judge,
  type Moment,
  Verdict,
} from '../../shared/domain.ts';
import { editFolderName } from '../../shared/edit-files.ts';
import { ModelFailed, StoreFailed } from '../../shared/errors/errors.ts';
import { saveJudge } from '../../shared/judge.ts';
import { rendered } from '../../shared/pictures.ts';
import { inSteps } from '../../shared/progress.ts';
import { type OpenShoot, readJson, writeJson } from '../../shared/store.ts';
import { verdictOn } from '../../shared/verdicts.ts';
import { type AnswerSchema, type Piece, Vision } from '../../shared/vision.ts';
import { chunks } from './chunks.ts';
import { closeUpOf } from './close-up.ts';
import {
  Check,
  checkQuestion,
  closeUpName,
  frameName,
  introduction,
  Judgement,
  judgementQuestion,
  mostRanked,
  role,
  Shortlist,
  shortlistQuestion,
} from './questions.ts';

/** How many frames fit into one question. */
const mostFrames = 10;
const shortlistSize = 3;
const frameSide = 1024;
const closeUpSide = 1024;
const closeUpQuality = 90;
/** Close-ups decide only between frames that are good enough to keep. */
const checkedFrom = 5;
const concurrency = 18;
const jsonEnd = /\.json$/u;

const lowestScore = 1;
const highestScore = 10;
const inRange = (score: number) =>
  Math.min(highestScore, Math.max(lowestScore, score));

/** The items a model's numbers, counted from 1, mean; each once. */
export const chosen = <A>(
  items: ReadonlyArray<A>,
  numbers: ReadonlyArray<number>,
): ReadonlyArray<A> =>
  [...new Set(numbers)].flatMap((number) => {
    const item = items[number - 1];
    return item === undefined ? [] : [item];
  });

const framesOf = Effect.fn('framesOf')(function* (
  open: OpenShoot,
  photos: ReadonlyArray<string>,
) {
  const pictures = yield* Effect.forEach(
    photos,
    (photo) => rendered(open.files.preview(photo), { longSide: frameSide }),
    { concurrency: 2 },
  );
  return pictures.flatMap(
    (picture, index): Array<Piece> => [frameName(index), picture],
  );
});

/**
 * Where the answers about a moment are kept until its verdict is, apart from
 * the verdicts, so that a new answer doesn't make the page read them again.
 * The moment's folder is flat, as edit folders are, because a nested one for
 * `A/B` would lie inside the one for `A`, and forgetting A's answers would
 * delete B's while B is still being judged.
 */
const keptFor = Effect.fn('keptFor')(function* (
  open: OpenShoot,
  verdict: string,
) {
  const path = yield* Path.Path;
  const [kind = '', model = '', ...moment] = path
    .relative(open.files.root, verdict)
    .replace(jsonEnd, '')
    .split('/');
  return path.join(
    open.files.root,
    'cull-answers',
    kind,
    model,
    editFolderName(moment.join('/')),
  );
});

type Asking<S extends AnswerSchema> = {
  readonly name: string;
  readonly schema: S;
  /** What the question shows, which tells it apart from the others. */
  readonly shown: unknown;
  /** Whether an answer can be used, as one that can't is asked again. */
  readonly isUsable?: (answer: S['Type']) => boolean;
};

/**
 * Asks about photos of a moment, unless the model answered the same in a
 * cull that stopped before the moment's verdict. Each answer is kept as soon
 * as it comes, since it cost money.
 */
const askKept = <S extends AnswerSchema, E, R>(
  { open, kept }: { readonly open: OpenShoot; readonly kept: string },
  { name, schema, shown, isUsable = () => true }: Asking<S>,
  pieces: Effect.Effect<ReadonlyArray<Piece>, E, R>,
) =>
  Effect.gen(function* () {
    // Every question also says what the shoot is about.
    const key = createHash('sha256')
      .update(JSON.stringify({ about: open.shoot.about, shown }))
      .digest('hex');
    const file = `${kept}/${name}-${key}.json`;
    const before = yield* readJson(schema, file);
    if (Option.isSome(before)) {
      return before.value;
    }
    const vision = yield* Vision;
    const answer = yield* vision.ask({
      role,
      name,
      schema,
      pieces: yield* pieces,
    });
    if (isUsable(answer)) {
      yield* writeJson(schema, file, answer);
    }
    return answer;
  });

/** Narrows a long burst down until what is left fits into one question. */
const shortlist = Effect.fn('shortlist')(function* (
  open: OpenShoot,
  kept: string,
  photos: ReadonlyArray<string>,
) {
  let left = photos;
  while (left.length > mostFrames) {
    const rounds = yield* Effect.forEach(chunks(left, mostFrames), (group) =>
      Effect.gen(function* () {
        const answer = yield* askKept(
          { open, kept },
          { name: 'shortlist', schema: Shortlist, shown: group },
          Effect.map(framesOf(open, group), (frames) => [
            introduction(open.shoot, group.length),
            ...frames,
            shortlistQuestion,
          ]),
        );
        const best = chosen(group, answer.best).slice(0, shortlistSize);
        return best.length === 0 ? group.slice(0, shortlistSize) : best;
      }),
    );
    left = rounds.flat();
  }
  return left;
});

type Contender = { readonly photo: string; readonly focus: Box };

/** Each contender whole again, with a close-up from the full-size photo. */
const contenderPieces = Effect.fn('contenderPieces')(function* (
  open: OpenShoot,
  contenders: ReadonlyArray<Contender>,
) {
  const pieces = yield* Effect.forEach(
    contenders,
    ({ photo: id, focus }, index) =>
      Effect.gen(function* () {
        const photo = open.photos.get(id);
        if (photo === undefined) {
          return [];
        }
        const whole = yield* rendered(open.files.preview(id), {
          longSide: frameSide,
        });
        const closeUp = yield* developed(open.shoot, photo, {
          box: closeUpOf(focus),
          longSide: closeUpSide,
          quality: closeUpQuality,
        });
        return [
          frameName(index),
          whole,
          closeUpName(index),
          closeUp,
        ] satisfies Array<Piece>;
      }),
    { concurrency: 2 },
  );
  return pieces.flat();
});

/** The photos a model would keep next to the best one; each once. */
const furtherOf = (
  ranked: ReadonlyArray<string>,
  answer: (typeof Check.Type)['further'],
  best: string | undefined,
): ReadonlyArray<Further> =>
  answer.flatMap(({ frame, score, description }, index) => {
    const photo = ranked[frame - 1];
    const isFirst = answer.findIndex((one) => one.frame === frame) === index;
    return photo === undefined || photo === best || !isFirst
      ? []
      : [{ photo, score: inRange(score), description }];
  });

/** What the model thinks of one moment. */
const judge = Effect.fn('judge')(function* (
  open: OpenShoot,
  kept: string,
  moment: Moment,
) {
  const vision = yield* Vision;
  const candidates = yield* shortlist(open, kept, moment.photos);
  const answer = yield* askKept(
    { open, kept },
    {
      name: 'judgement',
      schema: Judgement,
      shown: candidates,
      isUsable: ({ ranking }) =>
        ranking.some(({ frame }) => candidates[frame - 1] !== undefined),
    },
    Effect.map(framesOf(open, candidates), (frames) => [
      introduction(open.shoot, candidates.length),
      ...frames,
      judgementQuestion,
    ]),
  );
  const contenders = answer.ranking
    .flatMap(({ frame, focus }): Array<Contender> => {
      const photo = candidates[frame - 1];
      return photo === undefined ? [] : [{ photo, focus }];
    })
    .filter(
      ({ photo }, index, all) =>
        all.findIndex((other) => other.photo === photo) === index,
    )
    .slice(0, mostRanked);
  const ranked = contenders.map(({ photo }) => photo);
  if (ranked.length === 0) {
    return yield* new ModelFailed({
      message: `${vision.model} chose no frame of ${moment.id}.`,
    });
  }
  const verdict: Verdict = {
    moment: moment.id,
    photos: moment.photos,
    model: vision.model,
    best: ranked,
    score: inRange(answer.score),
    subject: answer.subject,
    description: answer.description,
    reason: answer.reason,
    further: [],
  };
  if (ranked.length === 1 || answer.score < checkedFrom) {
    return verdict;
  }
  const check = yield* askKept(
    { open, kept },
    { name: 'check', schema: Check, shown: { contenders, answer } },
    Effect.map(contenderPieces(open, contenders), (pieces) => [
      introduction(open.shoot, ranked.length),
      ...pieces,
      checkQuestion(answer),
    ]),
  );
  // A frame the second answer leaves out keeps its place at the end.
  const best = [...new Set([...chosen(ranked, check.ranking), ...ranked])];
  return {
    ...verdict,
    best,
    score: inRange(check.score),
    description: check.description,
    reason: check.reason,
    further: furtherOf(ranked, check.further, best[0]),
  };
});

/**
 * Asks the model about the moments it hasn't judged yet. `fileOf` says where
 * a moment's verdict is kept.
 */
export const judgeMoments = Effect.fn('judgeMoments')(function* (
  open: OpenShoot,
  moments: ReadonlyArray<Moment>,
  again: boolean,
  fileOf = (model: string, moment: Moment) =>
    open.files.verdict(model, moment.id),
) {
  const { model } = yield* Vision;
  const fs = yield* FileSystem.FileSystem;
  const forget = (kept: string) =>
    fs
      .remove(kept, { recursive: true, force: true })
      .pipe(
        Effect.mapError(
          ({ message }) =>
            new StoreFailed({ message: `Could not use ${kept}: ${message}` }),
        ),
      );
  const outcomes = yield* inSteps('cull', moments, concurrency, (moment) =>
    Effect.gen(function* () {
      const file = fileOf(model, moment);
      const before = yield* verdictOn(open, model, moment, file);
      if (Option.isSome(before) && !again) {
        return { verdict: before.value };
      }
      const kept = yield* keptFor(open, file);
      if (again) {
        yield* forget(kept);
      }
      const verdict = yield* judge(open, kept, moment);
      yield* writeJson(Verdict, file, verdict);
      // Left behind, they would only take up room.
      yield* Effect.ignore(forget(kept));
      return { verdict };
    }).pipe(
      // One moment a model can't answer for doesn't stop the others.
      Effect.catchTag(['ModelFailed', 'ToolFailed'], ({ message }) =>
        Effect.succeed({ moment: moment.id, reason: message }),
      ),
    ),
  );
  const verdicts = outcomes.flatMap((outcome) =>
    'verdict' in outcome ? [outcome.verdict] : [],
  );
  const failed = outcomes.flatMap((outcome) =>
    'verdict' in outcome ? [] : [outcome],
  );
  const [first] = failed;
  if (verdicts.length === 0 && first !== undefined) {
    return yield* new ModelFailed({
      message: `No moment could be judged. The first problem: ${first.reason}`,
    });
  }
  return { verdicts, failed };
});

/** How many moments got each score, the highest first. */
export const scoreCounts = (verdicts: ReadonlyArray<Verdict>) =>
  Object.fromEntries(
    Array.from(
      { length: highestScore },
      (_, index) => highestScore - index,
    ).map((score) => [
      `score ${score}`,
      verdicts.filter((verdict) => verdict.score === score).length,
    ]),
  );

/** How many of the moments may be missing before the choice means nothing. */
const mostMissing = 0.05;

/** Whether a model judged so few moments, such as at its limit, that its choice means nothing. */
export const judgedTooFew = (moments: number, failed: number) =>
  failed > moments * mostMissing;

/** Finds the best frames of every moment and scores them. */
export const cull = Effect.fn('cull')(function* (
  open: OpenShoot,
  again: boolean,
) {
  const { model } = yield* Vision;
  const { verdicts, failed } = yield* judgeMoments(open, open.moments, again);
  // Another model stays the judge until this one has judged enough, since
  // the later steps would find too few verdicts otherwise.
  const before = yield* readJson(Judge, open.files.judge);
  if (
    Option.isNone(before) ||
    !judgedTooFew(open.moments.length, failed.length)
  ) {
    yield* saveJudge(open, model);
  }
  return {
    shoot: open.shoot.name,
    model,
    moments: open.moments.length,
    scores: scoreCounts(verdicts),
    failed,
  };
});
