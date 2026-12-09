import { describe, expect, it } from 'bun:test';
import { Duration, Effect, Schedule } from 'effect';
import {
  ModelFailed,
  OverBudget,
  StoreFailed,
} from '../../shared/errors/errors.ts';
import { patienceWith, stopOf } from './image-model.ts';

const overBudget = new OverBudget({ message: 'over budget' });
const storeFailed = new StoreFailed({ message: 'disk full' });
const modelFailed = new ModelFailed({ message: 'unreadable' });

describe('what stops an edit whose requests failed', () => {
  it('is a file that couldn’t be written, before running out of money', () => {
    expect(stopOf([overBudget, storeFailed], 1)).toBe(storeFailed);
  });

  it('is running out of money, although a version was made', () => {
    expect(stopOf([modelFailed, overBudget], 1)).toBe(overBudget);
  });

  it('is nothing when a version was made despite the model', () => {
    expect(stopOf([modelFailed], 1)).toBeUndefined();
  });

  it('is any failure when nothing was made', () => {
    expect(stopOf([modelFailed], 0)).toBe(modelFailed);
  });
});

const waitsOf = (provider: 'vertex' | 'openai') =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { retries, schedule } = patienceWith(provider);
      const step = yield* Schedule.toStep(schedule);
      const waits: Array<number> = [];
      for (let retry = 0; retry < retries; retry += 1) {
        const [, delay] = yield* step(0, undefined);
        waits.push(Duration.toMinutes(delay));
      }
      return waits;
    }),
  );

const sum = (minutes: ReadonlyArray<number>) =>
  minutes.reduce((total, wait) => total + wait, 0);

describe('how long a busy image model is asked again', () => {
  it('asks Vertex AI again for about half an hour, at most every two minutes and a bit', async () => {
    const waits = await waitsOf('vertex');
    expect(sum(waits)).toBeGreaterThan(24);
    expect(sum(waits)).toBeLessThan(38);
    expect(Math.max(...waits)).toBeLessThanOrEqual(2.4);
  });

  it('asks others again for about eight minutes', async () => {
    const waits = await waitsOf('openai');
    expect(waits).toHaveLength(8);
    expect(sum(waits)).toBeGreaterThan(6.5);
    expect(sum(waits)).toBeLessThan(10);
  });
});
