import { Context, Effect, Layer, Result, Schedule, Semaphore } from 'effect';
import { FetchHttpClient, HttpClient } from 'effect/http';
import { ChildProcessSpawner } from 'effect/process';
import {
  InvalidInput,
  ModelFailed,
  type OverBudget,
  type PhotoRefused,
  type StoreFailed,
  TryLater,
} from '../../shared/errors/errors.ts';
import { accessTo, mayBePaidFor, modelName } from '../../shared/models.ts';
import type { Frame, Size } from '../../shared/pictures.ts';
import { bytesOf } from '../../shared/prices.ts';
import { type Paid, Spending } from '../../shared/spending.ts';
import { toolBytes } from '../../shared/tools.ts';
import { modelFrame, widestForGptImage } from './geometry.ts';
import {
  type Asking,
  type ImageEdit,
  type Reached,
  unreadable,
} from './image-api/asking.ts';
import { openAiAsking } from './image-api/openai.ts';
import { geminiFrame, vertexAsking } from './image-api/vertex.ts';

export type { ImageEdit } from './image-api/asking.ts';

/** How many requests run at once; image models allow only a few. */
const concurrency = 3;
const growth = 1.5;
const firstWait = '10 seconds';
const usualRetries = 8;

/** How often and how long a request is asked again while the model is busy. */
type Patience = {
  readonly retries: number;
  readonly schedule: Schedule.Schedule<unknown>;
  /** How long that takes, for the owner. */
  readonly spread: string;
};

/**
 * Vertex AI shares its capacity among everyone who uses it, and answers 429
 * for many minutes at a time, so it is asked again for about half an hour, at
 * most every two minutes. Others are asked again for about eight minutes.
 */
export const patienceWith = (provider: ImageProvider): Patience =>
  provider === 'vertex'
    ? {
        retries: 20,
        schedule: Schedule.min([
          Schedule.exponential(firstWait, growth),
          Schedule.spaced('2 minutes'),
        ]).pipe(Schedule.jittered),
        spread: 'about half an hour',
      }
    : {
        retries: usualRetries,
        schedule: Schedule.exponential(firstWait, growth).pipe(
          Schedule.jittered,
        ),
        spread: 'about eight minutes',
      };

const okStatus = 200;
const lastStop = /\.$/u;

/** The levels an image model works at, and the one it works at by default. */
const levels = {
  // How carefully OpenAI's image models draw.
  openai: { all: ['low', 'medium', 'high', 'xhigh'], usual: 'xhigh' },
  azure: { all: ['low', 'medium', 'high', 'xhigh'], usual: 'xhigh' },
  // How long Gemini's image models think before they draw.
  vertex: { all: ['minimal', 'medium', 'high'], usual: 'medium' },
} as const;

type ImageProvider = keyof typeof levels;

const isImageProvider = (provider: string): provider is ImageProvider =>
  Object.hasOwn(levels, provider);

/**
 * The provider, key and level an image model is reached with, so a command can
 * stop before what costs money when it couldn't edit afterwards. A name may end
 * with the level, such as `openai/gpt-image-2.6-sunburst@high`.
 */
export const imageModelAccess = Effect.fn('imageModelAccess')(function* (
  model: string,
) {
  const name = yield* modelName(model);
  const { provider } = name;
  if (!isImageProvider(provider)) {
    return yield* new InvalidInput({
      message: `keepsake can't edit photos with ${model}. Use an image model of ${Object.keys(levels).join(', ')}.`,
    });
  }
  const { all, usual } = levels[provider];
  const [bare = '', level = usual, ...rest] = name.model.split('@');
  if (
    bare === '' ||
    rest.length > 0 ||
    !(all as ReadonlyArray<string>).includes(level)
  ) {
    return yield* new InvalidInput({
      message: `${JSON.stringify(model)} is not an image model. Write the model, and @ with a level if it should be another one than ${usual}. The levels of ${provider} are ${all.join(', ')}.`,
    });
  }
  return {
    provider,
    model: bare,
    level,
    access: yield* accessTo(provider),
  } satisfies Reached;
});

const askingFor = (model: string, name: Reached): Asking =>
  name.provider === 'vertex'
    ? vertexAsking(model, name)
    : openAiAsking(model, { ...name, provider: name.provider });

/** A version scaled to the size asked for, as PNG. */
const scaledTo = (version: Uint8Array, { width, height }: Size) =>
  toolBytes('magick', ['-', '-resize', `${width}x${height}!`, 'png:-'], {
    input: version,
  });

/** How many versions each request asks for, so that all are asked for. */
const split = (versions: number, perRequest: number) =>
  Array.from({ length: Math.ceil(versions / perRequest) }, (_, index) =>
    Math.min(perRequest, versions - index * perRequest),
  );

/** One request for some of the versions, within the budget and the turns. */
const asker = Effect.fn('asker')(function* (
  model: string,
  asking: Asking,
  { retries, schedule, spread }: Patience,
) {
  const client = yield* HttpClient.HttpClient;
  const spending = yield* Spending;
  const turns = yield* Semaphore.make(concurrency);
  return <A, R>(
    wanted: ImageEdit,
    versions: number,
    name: string,
    kept: (
      drawn: ReadonlyArray<Uint8Array>,
    ) => Effect.Effect<A, ModelFailed | StoreFailed, R>,
  ) => {
    const size = {
      text: bytesOf(wanted.prompt) + bytesOf(name),
      pictures: 1,
      versions,
    };
    // A try whose connection broke off may have been paid for, so it is
    // asked again only as often as other models are, even of a patient one.
    let broken = 0;
    // Each try is paid for, so each has to fit into the budget.
    const once = (paid: Paid) =>
      Effect.uninterruptibleMask((restore) =>
        restore(client.execute(asking.request(wanted, versions))).pipe(
          // One that ends without an answer may have been paid for, so it is
          // counted at the most before it is asked for again.
          Effect.onInterrupt(() => Effect.ignore(paid.answered)),
          Effect.catch((error) => {
            broken += 1;
            const message = `${model}: ${error.message}`;
            return (mayBePaidFor(error) ? paid.answered : Effect.void).pipe(
              Effect.andThen(
                Effect.fail(
                  broken > usualRetries
                    ? new ModelFailed({ message })
                    : new TryLater({ message }),
                ),
              ),
            );
          }),
          // It is counted once its answer begins, so that it stays counted
          // when reading the answer is interrupted.
          Effect.tap((response) =>
            response.status === okStatus ? paid.answered : Effect.void,
          ),
          Effect.flatMap(
            (
              response,
            ): Effect.Effect<
              A,
              ModelFailed | PhotoRefused | TryLater | StoreFailed,
              R
            > =>
              response.status === okStatus
                ? restore(response.json).pipe(
                    Effect.mapError(unreadable(model, paid)),
                    // Once the answer is read, nothing stops it before its
                    // versions are kept, since they were paid for.
                    Effect.flatMap((body) => asking.read(body, paid)),
                    Effect.flatMap(kept),
                  )
                : restore(asking.problem(response)),
          ),
        ),
      );
    return spending.paying(model, size, once).pipe(
      // Only the request takes a turn, not the wait before another try.
      turns.withPermits(1),
      Effect.retry({
        while: (error) => error._tag === 'TryLater',
        schedule,
        times: retries,
      }),
      Effect.catchTag('TryLater', ({ message }) =>
        Effect.fail(
          new ModelFailed({
            message: `${message.replace(lastStop, '')}. keepsake asked ${retries + 1} times over ${spread}; asking again later usually works.`,
          }),
        ),
      ),
    );
  };
});

/**
 * What stops an edit of which `made` versions were made, despite the failures
 * of its other requests. A file that can't be written stops it all the same,
 * before anything else, and so does a budget that covered only some of the
 * requests: the owner is asked for more, and the next command asks only for
 * the versions that are missing. Any failure stops an edit that made nothing.
 */
export const stopOf = <E extends { readonly _tag: string }>(
  failures: ReadonlyArray<E>,
  made: number,
): E | undefined =>
  failures.find(({ _tag }) => _tag === 'StoreFailed') ??
  failures.find(({ _tag }) => _tag === 'OverBudget') ??
  (made === 0 ? failures[0] : undefined);

/** The model that edits photos in this command. */
export class ImageModel extends Context.Service<
  ImageModel,
  {
    /** The model's name with its provider. */
    readonly model: string;
    /**
     * Whether its edits stay timid unless it is asked to be bold, as Nano
     * Banana's do and GPT-Image's don't.
     */
    readonly timid: boolean;
    /**
     * The frame it edits a picture of the given size in: the picture, or the
     * picture with grey on two sides in a shape it draws, so that nothing is
     * stretched.
     */
    readonly frameOf: (size: Size) => Frame;
    /**
     * Edits a photo and hands each version to `keep` as PNG as soon as its
     * request ends, so that a version that was paid for is kept also when the
     * command stops before the photo's other requests end.
     */
    readonly edit: <R>(
      edit: ImageEdit,
      keep: (version: Uint8Array) => Effect.Effect<void, StoreFailed, R>,
    ) => Effect.Effect<
      void,
      ModelFailed | PhotoRefused | OverBudget | StoreFailed,
      R
    >;
  }
>()('@keepsake/cli/features/edit/ImageModel') {
  static readonly layer = (model: string) =>
    Layer.effect(
      ImageModel,
      Effect.gen(function* () {
        const name = yield* imageModelAccess(model);
        const asking = askingFor(model, name);
        const ask = yield* asker(model, asking, patienceWith(name.provider));
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        // A model that draws in sizes of its own has its versions scaled.
        const sized = (
          made: ReadonlyArray<Uint8Array>,
          size: Size,
        ): Effect.Effect<ReadonlyArray<Uint8Array>, ModelFailed> =>
          name.provider === 'vertex'
            ? Effect.forEach(made, (version) => scaledTo(version, size)).pipe(
                Effect.provideService(
                  ChildProcessSpawner.ChildProcessSpawner,
                  spawner,
                ),
                Effect.mapError(
                  ({ message }) =>
                    new ModelFailed({
                      message: `${model} made a version that couldn't be scaled: ${message}`,
                    }),
                ),
              )
            : Effect.succeed(made);
        const edit = <R>(
          wanted: ImageEdit,
          keep: (version: Uint8Array) => Effect.Effect<void, StoreFailed, R>,
        ) =>
          Effect.gen(function* () {
            // Each request's versions are scaled and kept on their own, so one
            // that can't be read doesn't cost the others, and none is lost
            // while another request still waits.
            const answers = yield* Effect.forEach(
              split(wanted.versions, asking.perRequest(wanted.versions)),
              (versions) =>
                Effect.result(
                  ask(wanted, versions, name.model, (drawn) =>
                    sized(drawn, wanted.size).pipe(
                      Effect.tap((scaled) => Effect.forEach(scaled, keep)),
                    ),
                  ),
                ),
              { concurrency: 'unbounded' },
            );
            const made = answers.flatMap((answer) =>
              Result.isSuccess(answer) ? answer.success : [],
            );
            // What was made is kept although another request failed, since it
            // was paid for.
            const failures = answers.flatMap((answer) =>
              Result.isFailure(answer) ? [answer.failure] : [],
            );
            const failure = stopOf(failures, made.length);
            if (failure !== undefined) {
              return yield* Effect.fail(failure);
            }
            // Also an answer without images, which is counted as paid for.
            if (made.length === 0) {
              return yield* new ModelFailed({
                message: `${model} answered without an image.`,
              });
            }
          }).pipe(Effect.withSpan('ImageModel.edit'));
        return ImageModel.of({
          model,
          timid: name.provider === 'vertex',
          frameOf:
            name.provider === 'vertex'
              ? geminiFrame
              : (size) => modelFrame(size, widestForGptImage),
          edit,
        });
      }),
    ).pipe(Layer.provide(FetchHttpClient.layer));
}
