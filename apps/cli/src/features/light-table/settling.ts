import { Duration, Effect, FiberMap, type Semaphore } from 'effect';
import { tellingProblems } from '../../shared/problems.ts';
import {
  type OpenShoot,
  openShoot,
  shootFiles,
  shootNames,
} from '../../shared/store.ts';
import { hasChoices, settle } from './choices.ts';

const usualPause = Duration.seconds(2);

const choicesIn = (name: string) => `choices in ${name}`;

/**
 * Does what the owner chose as soon as nothing else changes the choice or
 * the album, and keeps at it while something waits for that.
 */
export const makeSettling = Effect.fn('makeSettling')(function* (
  writing: Semaphore.Semaphore,
  pause: Duration.Duration = usualPause,
) {
  const running = yield* FiberMap.make<string>();
  /** The shoots whose choices are being done now. */
  const settlingNow = new Set<string>();

  const settleIn = (open: OpenShoot) =>
    Effect.acquireUseRelease(
      Effect.sync(() => settlingNow.add(open.shoot.name)),
      () => settle(open),
      () => Effect.sync(() => settlingNow.delete(open.shoot.name)),
    );

  /** Says whether something still waits. */
  const once = (name: string) =>
    Effect.gen(function* () {
      // Nothing waits in a shoot that was forgotten.
      if (!(yield* hasChoices(yield* shootFiles(name)))) {
        return false;
      }
      return yield* settleIn(yield* openShoot(name));
    }).pipe(
      writing.withPermits(1),
      tellingProblems(choicesIn(name)),
      Effect.orElseSucceed(() => true),
    );

  const keepAt = (name: string) =>
    Effect.gen(function* () {
      let waits = true;
      while (waits) {
        yield* Effect.sleep(pause);
        waits = yield* once(name);
      }
    });

  const start = (name: string) =>
    FiberMap.run(running, name, keepAt(name), { onlyIfMissing: true }).pipe(
      Effect.asVoid,
    );

  return {
    /** Does it now, and later what has to wait. */
    now: Effect.fn('now')(function* (name: string) {
      // What failed now is tried again, as a runner may wait for it.
      const waits = yield* Effect.flatMap(openShoot(name), settleIn).pipe(
        tellingProblems(choicesIn(name)),
        Effect.orElseSucceed(() => true),
      );
      if (waits) {
        yield* start(name);
      }
    }),
    stop: (name: string) => FiberMap.remove(running, name),
    /** Whether the server does what was chosen in the shoot now. */
    isSettling: (name: string) => settlingNow.has(name),
    /** Goes on with what waited when a server before this one stopped. */
    resume: Effect.gen(function* () {
      const names = yield* shootNames;
      yield* Effect.forEach(
        names,
        (name) =>
          Effect.gen(function* () {
            if (yield* hasChoices(yield* shootFiles(name))) {
              yield* start(name);
            }
          }).pipe(tellingProblems(choicesIn(name)), Effect.ignore),
        { discard: true },
      );
    }),
  };
});
export type Settling = Effect.Success<ReturnType<typeof makeSettling>>;
