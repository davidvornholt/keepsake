import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { join } from 'node:path';
import { BunServices } from '@effect/platform-bun';
import {
  ConfigProvider,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Schema,
} from 'effect';
import { FetchHttpClient } from 'effect/http';
import { StoreFailed } from '../shared/errors/errors.ts';
import { Spending } from '../shared/spending.ts';
import { asking, Vision } from '../shared/vision.ts';
import { fake, judge, setUp, tearDown } from './command-fixtures.ts';
import { fakeFetch, fakeModels } from './fake-models.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const Answer = Schema.Struct({ best: Schema.Int, reason: Schema.String });
type Answer = typeof Answer.Type;
const answer: Answer = { best: 1, reason: 'It is calm.' };

/** Says that it began, and takes a moment, as writing a file can. */
const slowly = (begun: Deferred.Deferred<void>) =>
  Effect.andThen(
    Deferred.succeed(begun, undefined),
    Effect.sleep(Duration.millis(20)),
  );

/** Counts what an answer cost only after `first`, if that goes well. */
const countingAfter = (first: Effect.Effect<void, StoreFailed>) =>
  Layer.effect(
    Spending,
    Effect.map(Spending, (spending) =>
      Spending.of({
        ...spending,
        paying: (model, size, request) =>
          spending.paying(model, size, (paid) =>
            request({
              ...paid,
              settle: (used) => Effect.andThen(first, paid.settle(used)),
            }),
          ),
      }),
    ),
  ).pipe(Layer.provide(Spending.layer));

const question = { role: 'A judge', name: 'choice', pieces: ['Which?'] };

/** Asks, and keeps the answer in `kept` after `first`. */
const askInto = (kept: Array<Answer>, first: Effect.Effect<void>) =>
  Effect.flatMap(Vision, (vision) =>
    vision.ask(
      {
        before: Effect.succeed(Option.none<Answer>()),
        save: (value) =>
          Effect.andThen(
            first,
            Effect.sync(() => kept.push(value)),
          ),
      },
      Effect.succeed(asking({ ...question, schema: Answer }, (all) => all)),
    ),
  ).pipe(Effect.provide(Vision.layer(judge)));

/** What was kept of an answer when keepsake is stopped during `slow`. */
const keptWhenStopped = (slow: 'counting' | 'saving') =>
  Effect.gen(function* () {
    const kept: Array<Answer> = [];
    const begun = yield* Deferred.make<void>();
    const isCounting = slow === 'counting';
    const asked = yield* askInto(
      kept,
      isCounting ? Effect.void : slowly(begun),
    ).pipe(
      Effect.provide(countingAfter(isCounting ? slowly(begun) : Effect.void)),
      Effect.forkChild,
    );
    yield* Deferred.await(begun);
    yield* Fiber.interrupt(asked);
    return kept;
  });

const running = <A, E>(work: Effect.Effect<A, E, BunServices.BunServices>) =>
  work.pipe(
    Effect.provide(BunServices.layer),
    Effect.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          // biome-ignore-start lint/style/useNamingConvention: names of environment variables
          HOME: fake.home,
          XDG_CONFIG_HOME: join(fake.home, 'config'),
          // biome-ignore-end lint/style/useNamingConvention: names of environment variables
        }),
      ),
    ),
    Effect.provideService(FetchHttpClient.Fetch, fakeFetch),
    Effect.runPromise,
  );

describe('an answer that came', () => {
  it.each(['counting', 'saving'] as const)(
    'is kept when keepsake is stopped while %s',
    async (slow) => {
      fakeModels.answers.choice = answer;
      expect(await running(keptWhenStopped(slow))).toEqual([answer]);
    },
  );

  it('is kept when its cost can’t be written', async () => {
    fakeModels.answers.choice = answer;
    const kept: Array<Answer> = [];
    const failed = new StoreFailed({ message: 'The disk is full.' });
    const asked = await running(
      askInto(kept, Effect.void).pipe(
        Effect.provide(countingAfter(Effect.fail(failed))),
        Effect.flip,
      ),
    );
    expect(asked).toEqual(failed);
    expect(kept).toEqual([answer]);
  });
});
