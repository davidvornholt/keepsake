import {
  Context,
  Deferred,
  Effect,
  type FileSystem,
  Layer,
  Option,
  type Path,
  Ref,
  Semaphore,
} from 'effect';
import { OverBudget, type StoreFailed } from './errors/errors.ts';
import { costOf, mostCostOf, type RequestSize, type Usage } from './prices.ts';
import { makeSignal, type Signal } from './signal.ts';
import {
  type ModelSpending,
  merge,
  nothing,
  type SpendingRecord,
  save,
  totalDollars,
} from './spending-record.ts';

/** About what editing or changing one photo costs. */
export const dollarsForOneEdit = 0.3;

/**
 * What this command spent, what the requests that run may still cost, and
 * how many of them hold part of a budget.
 */
type State = {
  readonly total: SpendingRecord;
  readonly held: number;
  readonly holding: number;
};

/** A spending file, and what is still to be added to it. */
type Target = { readonly path: string; readonly unsaved: SpendingRecord };

/** A budget, and what was spent before it began. */
type Limit = { readonly dollars: number; readonly from: number };

const leftOf = ({ total, held }: State, limit: Option.Option<Limit>) =>
  Option.match(limit, {
    onNone: () => Number.POSITIVE_INFINITY,
    onSome: ({ dollars, from }) =>
      dollars - (totalDollars(total) - from) - held,
  });

const inDollars = (dollars: number) => `$${Math.max(0, dollars).toFixed(2)}`;

/**
 * `holding` counts a request until it ends, also once it was answered and
 * counted at its most, as what it settles at may still be less.
 */
const hold = (
  state: Ref.Ref<State>,
  changes: Signal,
  {
    model,
    most,
    budget,
  }: {
    readonly model: string;
    readonly most: number;
    readonly budget: Option.Option<Limit>;
  },
) =>
  Effect.gen(function* () {
    while (true) {
      const changed = yield* changes.next;
      const short = yield* Ref.modify(
        state,
        (now): [{ left: number; isAlone: boolean } | null, State] =>
          most <= leftOf(now, budget)
            ? [
                null,
                { ...now, held: now.held + most, holding: now.holding + 1 },
              ]
            : [{ left: leftOf(now, budget), isAlone: now.holding === 0 }, now],
      );
      if (short === null) {
        return most;
      }
      if (short.isAlone) {
        return yield* new OverBudget({
          message: `A request to ${model} can cost up to ${inDollars(most)}, and ${inDollars(short.left)} is left of the budget.`,
        });
      }
      // Only the wait, as `paying` holds within an acquisition.
      yield* Effect.interruptible(Deferred.await(changed));
    }
  });

/** A paid request, while it runs. */
export type Paid = {
  /** The most it can cost, in dollars. */
  readonly most: number;
  /**
   * Counts it at the most, now that it may have been paid for: its answer
   * is coming, or it ended without one. So it stays counted when the answer
   * is lost.
   */
  readonly answered: Effect.Effect<void>;
  /**
   * Counts what it used, or the most when its answer doesn't say, in place
   * of what `answered` counted.
   */
  readonly settle: (
    used: Usage | undefined,
  ) => Effect.Effect<void, StoreFailed>;
};

type Ledger = {
  /** Changes what was spent and what is held in one step. */
  readonly charge: (
    model: string,
    entry: ModelSpending,
    release: number,
  ) => Effect.Effect<void>;
  /**
   * Adds to what these spending files are to say, or every file saved to
   * now, and gives the files it added to.
   */
  readonly note: (
    model: string,
    entry: ModelSpending,
    files: ReadonlyArray<string> | null,
  ) => Effect.Effect<ReadonlyArray<string>>;
  /** Writes what the spending files are to say. */
  readonly write: Effect.Effect<void, StoreFailed>;
  /** Ends a request that held this much, freeing it unless it was counted. */
  readonly end: (held: number, isCounted: boolean) => Effect.Effect<void>;
};

/**
 * What a request adds when it settles: all it cost, or what it cost beyond
 * its most once that was counted when its answer began.
 */
const settlementOf = (
  model: string,
  used: Usage | undefined,
  {
    most,
    wasAnswered,
  }: { readonly most: number; readonly wasAnswered: boolean },
): ModelSpending => {
  const dollars = used === undefined ? most : costOf(model, used);
  return {
    calls: wasAnswered ? 0 : 1,
    inputTokens: used?.inputTokens ?? 0,
    outputTokens: used?.outputTokens ?? 0,
    dollars: wasAnswered ? dollars - most : dollars,
  };
};

const paymentFor = (
  model: string,
  { most, held }: { readonly most: number; readonly held: number },
  ledger: Ledger,
) => {
  let stage: 'held' | 'answered' | 'settled' = 'held';
  // The spending files say it cost its most from before it is sent until it
  // settles, so a charge is on disk before it can be made, also when the
  // process ends. A request that can't be noted so isn't sent. What it adds
  // later goes to the same files.
  let files: ReadonlyArray<string> = [];
  const atMost = { ...nothing, calls: 1, dollars: most };
  const note = ledger.note(model, atMost, null).pipe(
    Effect.tap((chosen) =>
      Effect.sync(() => {
        files = chosen;
      }),
    ),
    Effect.andThen(ledger.write),
    Effect.uninterruptible,
  );
  const paid: Paid = {
    most,
    answered: Effect.suspend(() => {
      if (stage !== 'held') {
        return Effect.void;
      }
      stage = 'answered';
      return ledger.charge(model, atMost, held);
    }).pipe(Effect.uninterruptible),
    settle: (used) =>
      Effect.suspend(() => {
        if (stage === 'settled') {
          return Effect.void;
        }
        const wasAnswered = stage === 'answered';
        stage = 'settled';
        const entry = settlementOf(model, used, { most, wasAnswered });
        // The files have had its most since before it was sent.
        const noted = settlementOf(model, used, { most, wasAnswered: true });
        return ledger
          .charge(model, entry, wasAnswered ? 0 : held)
          .pipe(
            Effect.andThen(ledger.note(model, noted, files)),
            Effect.andThen(ledger.write),
          );
      }).pipe(Effect.uninterruptible),
  };
  // One that was never counted cost nothing, so what it held is free again,
  // and its most comes off the files. Should that write fail, it is tried
  // again, and reported, when the step ends.
  const release = Effect.suspend(() => {
    const isCounted = stage !== 'held';
    const unsent = { ...nothing, calls: -1, dollars: -most };
    return ledger
      .end(held, isCounted)
      .pipe(
        Effect.andThen(
          isCounted || files.length === 0
            ? Effect.void
            : ledger
                .note(model, unsent, files)
                .pipe(Effect.andThen(ledger.write), Effect.ignore),
        ),
      );
  });
  return { paid, note, release };
};

/**
 * The spending files that what is spent is added to as it is spent, each
 * with what is still to be written to it.
 */
const makeSaving = Effect.gen(function* () {
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const targets = yield* Ref.make<ReadonlyArray<Target>>([]);
  const writing = yield* Semaphore.make(1);

  const addTo = (paths: ReadonlyArray<string> | null, spent: SpendingRecord) =>
    Ref.modify(
      targets,
      (now): [ReadonlyArray<string>, ReadonlyArray<Target>] => {
        const isChosen = (path: string) =>
          paths === null || paths.includes(path);
        return [
          now.map(({ path }) => path).filter(isChosen),
          now.map((one) =>
            isChosen(one.path)
              ? { path: one.path, unsaved: merge(one.unsaved, spent) }
              : one,
          ),
        ];
      },
    );

  // One snapshot of what every file is still to get, the file of what it is
  // spent on before the shoot's, so the shoot's never has a charge that the
  // other lacks. What can't be written stays to be written with the next
  // request.
  const flush = Effect.gen(function* () {
    const pending = yield* Ref.modify(
      targets,
      (now): [ReadonlyArray<Target>, ReadonlyArray<Target>] => [
        now.toReversed(),
        now.map(({ path }) => ({ path, unsaved: {} })),
      ],
    );
    for (const [index, { path, unsaved }] of pending.entries()) {
      if (Object.keys(unsaved).length > 0) {
        yield* save(path, unsaved).pipe(
          Effect.provideContext(services),
          Effect.tapError(() =>
            Effect.forEach(
              pending.slice(index),
              (left) => addTo([left.path], left.unsaved),
              { discard: true },
            ),
          ),
        );
      }
    }
  }).pipe(writing.withPermits(1), Effect.uninterruptible);

  return {
    /**
     * Notes what was spent, to be written to these files, or every file
     * saved to now, and gives the files.
     */
    add: addTo,
    flush,
    savingTo:
      (path: string) =>
      <A, E, R>(work: Effect.Effect<A, E, R>) =>
        Effect.acquireUseRelease(
          Ref.update(targets, (now) => [...now, { path, unsaved: {} }]),
          () => work,
          () =>
            flush.pipe(
              Effect.ensuring(
                Ref.update(targets, (now) =>
                  now.filter((one) => one.path !== path),
                ),
              ),
            ),
        ),
  };
});

/** Adds up what one command spends on models. */
export class Spending extends Context.Service<
  Spending,
  {
    /**
     * Sends a paid request only when what is left of the budget covers the
     * most it can cost, waiting while other requests hold part of it, and
     * holds that much until the request counts what it cost with `paid`.
     * Fails without sending it when its most can't be written to the
     * spending files first.
     */
    readonly paying: <A, E, R>(
      model: string,
      size: RequestSize,
      request: (paid: Paid) => Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | OverBudget | StoreFailed, R>;
    /** Keeps what the paid requests of `work` cost within a budget. */
    readonly within: (
      dollars: number,
    ) => <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** What is left of the budget, less what running requests hold. */
    readonly left: Effect.Effect<number>;
    /** Everything this command spent. */
    readonly soFar: Effect.Effect<SpendingRecord>;
    /**
     * Adds what `work` spends to a spending file as it is spent, such as the
     * shoot's, and also to that of what it is spent on within that.
     */
    readonly savingTo: (
      path: string,
    ) => <A, E, R>(
      work: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | StoreFailed, R>;
  }
>()('@keepsake/cli/shared/Spending') {
  static readonly layer = Layer.effect(
    Spending,
    Effect.gen(function* () {
      const state = yield* Ref.make<State>({ total: {}, held: 0, holding: 0 });
      const changes = yield* makeSignal;
      const limit = yield* Ref.make(Option.none<Limit>());
      const saving = yield* makeSaving;

      const ledger: Ledger = {
        charge: (model, entry, release) =>
          Ref.update(state, (now) => ({
            ...now,
            total: merge(now.total, { [model]: entry }),
            held: now.held - release,
          })).pipe(Effect.andThen(changes.changed)),
        note: (model, entry, files) => saving.add(files, { [model]: entry }),
        write: saving.flush,
        end: (held, isCounted) =>
          held === 0
            ? Effect.void
            : Ref.update(state, (now) => ({
                ...now,
                held: isCounted ? now.held : now.held - held,
                holding: now.holding - 1,
              })).pipe(Effect.andThen(changes.changed)),
      };

      return Spending.of({
        paying: (model, size, request) =>
          Effect.gen(function* () {
            const budget = yield* Ref.get(limit);
            const most = mostCostOf(model, size);
            if (most === undefined && Option.isSome(budget)) {
              return yield* new OverBudget({
                message: `keepsake doesn't know what ${model} costs, so it can't keep to a budget with it.`,
              });
            }
            const holding =
              Option.isNone(budget) || most === undefined || most === 0
                ? Effect.succeed(0)
                : hold(state, changes, { model, most, budget });
            return yield* Effect.acquireUseRelease(
              Effect.map(holding, (held) =>
                paymentFor(model, { most: most ?? 0, held }, ledger),
              ),
              ({ paid, note }) => Effect.flatMap(note, () => request(paid)),
              ({ release }) => release,
            );
          }),
        within: (dollars) => (work) =>
          Effect.acquireUseRelease(
            Effect.flatMap(Ref.get(state), ({ total }) =>
              Ref.set(
                limit,
                Option.some({ dollars, from: totalDollars(total) }),
              ),
            ),
            () => work,
            () => Ref.set(limit, Option.none()),
          ),
        left: Effect.flatMap(Ref.get(limit), (budget) =>
          Effect.map(Ref.get(state), (now) => leftOf(now, budget)),
        ),
        soFar: Effect.map(Ref.get(state), ({ total }) => total),
        savingTo: saving.savingTo,
      });
    }),
  );
}
