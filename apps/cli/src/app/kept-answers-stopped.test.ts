import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { join } from 'node:path';
import { BunServices } from '@effect/platform-bun';
import {
  ConfigProvider,
  Deferred,
  Duration,
  Effect,
  Fiber,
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

/** Stops a question while its answer is being kept. */
const stoppedWhileKeeping = Effect.gen(function* () {
  const vision = yield* Vision;
  const kept: Array<typeof Answer.Type> = [];
  const keeping = yield* Deferred.make<void>();
  const question = { role: 'A judge', name: 'choice', pieces: ['Which one?'] };
  const asked = yield* vision
    .ask(
      {
        before: Effect.succeed(Option.none<typeof Answer.Type>()),
        save: (answer) =>
          Deferred.succeed(keeping, undefined).pipe(
            Effect.andThen(Effect.sleep(Duration.millis(20))),
            Effect.andThen(Effect.sync(() => kept.push(answer))),
          ),
      },
      Effect.succeed(asking({ ...question, schema: Answer }, (all) => all)),
    )
    .pipe(Effect.forkChild);
  yield* Deferred.await(keeping);
  yield* Fiber.interrupt(asked);
  return kept;
});

it('keeps an answer that was being saved when keepsake was stopped', async () => {
  const answer = { best: 1, reason: 'It is calm.' };
  fakeModels.answers.choice = answer;
  const kept = await stoppedWhileKeeping.pipe(
    Effect.provide(Vision.layer(judge)),
    Effect.provide(Spending.layer),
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
  expect(kept).toEqual([answer]);
});
