import { Effect, Option, Schema } from 'effect';
import { readJson, writeJson } from './store.ts';

export const ModelSpending = Schema.Struct({
  calls: Schema.Int,
  inputTokens: Schema.Int,
  outputTokens: Schema.Int,
  dollars: Schema.Finite,
});
export type ModelSpending = typeof ModelSpending.Type;

/** What each model was used for so far, by its name. */
export const SpendingRecord = Schema.Record(Schema.String, ModelSpending);
export type SpendingRecord = typeof SpendingRecord.Type;

export const nothing: ModelSpending = {
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  dollars: 0,
};

const add = (left: ModelSpending, right: ModelSpending): ModelSpending => ({
  calls: left.calls + right.calls,
  inputTokens: left.inputTokens + right.inputTokens,
  outputTokens: left.outputTokens + right.outputTokens,
  dollars: left.dollars + right.dollars,
});

export const totalDollars = (record: SpendingRecord): number =>
  Object.values(record).reduce((sum, { dollars }) => sum + dollars, 0);

const isNothing = (amount: ModelSpending) =>
  Object.values(amount).every((value) => value === 0);

/** Adds two records, leaving out a model they add up to nothing for. */
export const merge = (
  left: SpendingRecord,
  right: SpendingRecord,
): SpendingRecord => {
  const merged: Record<string, ModelSpending> = { ...left };
  for (const [model, amount] of Object.entries(right)) {
    const sum = add(merged[model] ?? nothing, amount);
    if (isNothing(sum)) {
      delete merged[model];
    } else {
      merged[model] = sum;
    }
  }
  return merged;
};

/** Adds what was spent to what a shoot's spending file says. */
export const save = (path: string, spent: SpendingRecord) =>
  Effect.gen(function* () {
    const before = yield* readJson(SpendingRecord, path);
    yield* writeJson(
      SpendingRecord,
      path,
      merge(
        Option.getOrElse(before, () => ({})),
        spent,
      ),
    );
  });
