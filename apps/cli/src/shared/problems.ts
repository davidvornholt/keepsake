import { Console, Effect } from 'effect';

/** The last problem told of each thing, until the thing works again. */
const told = new Map<string, string>();

const tell = (about: string, message: string) =>
  Effect.suspend(() => {
    if (told.get(about) === message) {
      return Effect.void;
    }
    told.set(about, message);
    return Console.error(JSON.stringify({ problem: { about, message } }));
  });

/**
 * Tells on stderr as a JSON line why something failed that the page goes on
 * without, which the service's log keeps. What is tried again and again is
 * told once, until it works or fails for another reason.
 */
export const tellingProblems =
  (about: string) =>
  <A, E extends { readonly message: string }, R>(
    self: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R> =>
    self.pipe(
      Effect.tap(() => Effect.sync(() => told.delete(about))),
      Effect.tapError(({ message }) => tell(about, message)),
    );
