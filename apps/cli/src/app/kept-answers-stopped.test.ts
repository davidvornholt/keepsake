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

/** Counts what an answer cost slowly. */
const countingSlowly = (begun: Deferred.Deferred<void>) =>
  Layer.effect(
    Spending,
    Effect.map(Spending, (spending) =>
      Spending.of({
        ...spending,
        paying: (model, size, request) =>
          spending.paying(model, size, (paid) =>
            request({
              ...paid,
              settle: (used) =>
                Effect.andThen(slowly(begun), paid.settle(used)),
            }),
          ),
      }),
    ),
  ).pipe(Layer.provide(Spending.layer));

/** What was kept of an answer when keepsake is stopped during `slow`. */
const keptWhenStopped = (slow: 'counting' | 'saving') =>
  Effect.gen(function* () {
    const kept: Array<Answer> = [];
    const begun = yield* Deferred.make<void>();
    const question = { role: 'A judge', name: 'choice', pieces: ['Which?'] };
    const asked = yield* Effect.flatMap(Vision, (vision) =>
      vision.ask(
        {
          before: Effect.succeed(Option.none<Answer>()),
          save: (value) =>
            (slow === 'saving' ? slowly(begun) : Effect.void).pipe(
              Effect.andThen(Effect.sync(() => kept.push(value))),
            ),
        },
        Effect.succeed(asking({ ...question, schema: Answer }, (all) => all)),
      ),
    ).pipe(
      Effect.provide(Vision.layer(judge)),
      Effect.provide(
        slow === 'counting' ? countingSlowly(begun) : Spending.layer,
      ),
      Effect.forkChild,
    );
    yield* Deferred.await(begun);
    yield* Fiber.interrupt(asked);
    return kept;
  }).pipe(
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

describe('an answer that came before keepsake was stopped', () => {
  it.each(['counting', 'saving'] as const)(
    'is kept when the stop comes while %s',
    async (slow) => {
      fakeModels.answers.choice = answer;
      expect(await keptWhenStopped(slow)).toEqual([answer]);
    },
  );
});
