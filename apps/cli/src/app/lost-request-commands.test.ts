import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { Effect, Fiber } from 'effect';
import { defaultImageModel } from '../shared/models.ts';
import { bytesOf, mostCostOf } from '../shared/prices.ts';
import {
  credentialsPath,
  endpoint,
  judge,
  pickLisbon,
  scanLisbon,
  setUp,
  shootFile,
  start,
  tearDown,
} from './command-fixtures.ts';
import { fakeModels } from './fake-models.ts';

const imageModel = defaultImageModel;
/** What the fake vision model's usual answer costs. */
const oneQuestion = 0.15;

/** The most the last request to the image model, for one version, could cost. */
const mostOfLastRequest = () =>
  mostCostOf(imageModel, {
    text:
      bytesOf(fakeModels.edits.at(-1)?.prompt ?? '') +
      bytesOf(imageModel.slice(imageModel.indexOf('/') + 1)),
    pictures: 1,
    versions: 1,
  }) ?? 0;

/** Tells once the requests for both versions of a photo were sent. */
const bothSent = () => {
  const sent = Promise.withResolvers<void>();
  let count = 0;
  return {
    promise: sent.promise,
    resolve: () => {
      count += 1;
      if (count === 2) {
        sent.resolve();
      }
    },
  };
};

/** What `spending.json` holds for a model. */
const recordOf = (model: string) => {
  const path = shootFile('spending.json');
  return existsSync(path)
    ? JSON.parse(readFileSync(path, 'utf8'))[model]
    : undefined;
};

const spentOn = (model: string): number => recordOf(model)?.dollars ?? 0;

/** What fetch fails with when a connection breaks off or can't be made. */
const connectionError = (code: string) =>
  Object.assign(new TypeError(`${code}: the connection failed`), { code });

/** Waits until `done` holds, or two seconds at the most. */
const until = (done: () => boolean, tries = 100): Promise<void> =>
  done() || tries === 0
    ? Promise.resolve()
    : Bun.sleep(20).then(() => until(done, tries - 1));

/**
 * Edits a photo, and stops it once its request was sent and `meanwhile` is
 * through, which may wait while keepsake waits to ask again.
 */
const editUntil = async (
  sent: Promise<unknown>,
  meanwhile: () => Promise<void> = () => Promise.resolve(),
) => {
  const editing = start('edit', 'lisbon', 'B', '--review-model', judge);
  await sent;
  await meanwhile();
  await Effect.runPromise(Fiber.interrupt(editing));
};

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

describe('keepsake edit, when an image request gets no answer', () => {
  // Bun says `EPROTO` also when TLS breaks after the request was sent.
  it.each(['ECONNRESET', 'EPROTO'])(
    'counts it as spent when its connection breaks off (%s)',
    async (code) => {
      await pickLisbon();
      const sent = bothSent();
      fakeModels.editAnswer = () => {
        sent.resolve();
        throw connectionError(code);
      };
      await editUntil(sent.promise, () =>
        until(() => recordOf(imageModel)?.calls === 2),
      );
      expect(spentOn(imageModel)).toBeCloseTo(2 * mostOfLastRequest());
      expect(recordOf(imageModel).calls).toBe(2);
    },
  );

  it('counts it as spent when keepsake is stopped while it waits', async () => {
    await pickLisbon();
    const sent = bothSent();
    fakeModels.editAnswer = () => {
      sent.resolve();
      return new Promise<Response>(() => undefined);
    };
    await editUntil(sent.promise);
    expect(spentOn(imageModel)).toBeCloseTo(2 * mostOfLastRequest());
  });

  // Refused, or its certificate was: nothing reached the model.
  it.each(['ECONNREFUSED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'])(
    'counts nothing when it couldn’t reach the model (%s)',
    async (code) => {
      await pickLisbon();
      const sent = Promise.withResolvers<void>();
      fakeModels.editAnswer = () => {
        sent.resolve();
        throw connectionError(code);
      };
      await editUntil(sent.promise, () => Bun.sleep(100));
      expect(spentOn(imageModel)).toBe(0);
    },
  );
});

describe('keepsake edit, when a question gets no answer', () => {
  it('counts it as spent when its connection breaks off', async () => {
    await pickLisbon();
    const before = recordOf(judge);
    const sent = Promise.withResolvers<void>();
    fakeModels.answers.crops = () => {
      sent.resolve();
      throw connectionError('ECONNRESET');
    };
    await editUntil(sent.promise, () =>
      until(() => recordOf(judge).calls > before.calls),
    );
    expect(recordOf(judge).calls).toBe(before.calls + 1);
    expect(spentOn(judge) - before.dollars).toBeGreaterThan(oneQuestion);
  });

  it('counts it as spent when keepsake is stopped while it waits', async () => {
    await pickLisbon();
    const before = recordOf(judge);
    const sent = Promise.withResolvers<void>();
    fakeModels.answers.crops = () => {
      sent.resolve();
      return new Promise<never>(() => undefined);
    };
    await editUntil(sent.promise);
    expect(recordOf(judge).calls).toBe(before.calls + 1);
    expect(spentOn(judge) - before.dollars).toBeGreaterThan(oneQuestion);
  });
});

describe('keepsake cull, when a question to Anthropic gets no answer', () => {
  it('counts it when keepsake is stopped while it waits', async () => {
    await scanLisbon();
    await Bun.write(
      credentialsPath(),
      JSON.stringify({
        azure: { endpoint, apiKey: fakeModels.key },
        anthropic: { endpoint: null, apiKey: fakeModels.key },
      }),
    );
    const sent = Promise.withResolvers<void>();
    fakeModels.anthropicAnswer = () => {
      sent.resolve();
      return new Promise<Response>(() => undefined);
    };
    const model = 'anthropic/claude-test';
    const culling = start('cull', 'lisbon', '--model', model);
    await sent.promise;
    await Effect.runPromise(Fiber.interrupt(culling));
    expect(recordOf(model).calls).toBe(1);
  });
});
