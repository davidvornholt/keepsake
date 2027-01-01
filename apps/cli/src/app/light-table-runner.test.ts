import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  spyOn,
} from 'bun:test';
import { appendFileSync, existsSync, readdirSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BunServices } from '@effect/platform-bun';
import { ConfigProvider, Effect, Semaphore } from 'effect';
import {
  changeUsedUp,
  takenOut,
} from '../features/light-table/mark-answers.ts';
import { makeRunner } from '../features/light-table/runner.ts';
import { inImmich, publishLisbon } from './choice-fixtures.ts';
import {
  fake,
  runOk,
  setUp,
  shootFile,
  shootJson,
  tearDown,
} from './command-fixtures.ts';
import { fakeModels, freeChatUsage } from './fake-models.ts';
import { fakeTools, fakeToolsLayer } from './fake-tools.ts';
import {
  eventually,
  handOver,
  marksOf,
  whileServing,
} from './light-table-fixtures.ts';
import { whileHeld } from './lock-fixtures.ts';
import {
  answeredOf,
  busy,
  ended,
  endedOnce,
  finalDigestOf,
  goOn,
  keepsakeInProcess,
  keepsakeRuns,
  markB,
  operationOf,
  progressOf,
  publishedBefore,
  restingOf,
  stopOf,
} from './runner-fixtures.ts';
import { editLater, laterAlbum, laterFinal } from './shared-album-fixtures.ts';

// The test's reviewing model is a paid one, which the page's usual one isn't,
// so the hand-overs agree to more than the page would ask. A server on a
// slow machine takes a while for an edit.
setDefaultTimeout(30_000);
beforeEach(() => setUp(spyOn));
afterEach(tearDown);

/** What was handed over, as it was noted. */
const handOversNoted = async () =>
  Promise.all(
    readdirSync(shootFile('hand-overs')).map((name) =>
      shootJson('hand-overs', name),
    ),
  );

describe('a change mark that is handed over', () => {
  it('is carried out, published and answered with what changed', async () => {
    await publishLisbon();
    await publishedBefore('B');
    keepsakeInProcess();
    const [marks, carrying] = await whileServing(async (address) => {
      await markB(address);
      await handOver(address, { dollars: 5 });
      return [await answeredOf(address), await restingOf(address)];
    });
    const [{ id, answer }] = marks;
    expect(answer).toMatchObject({ outcome: 'done' });
    expect(answer?.note).toStartWith('Changed: Remove the chair.');
    const [edit, ...rest] = keepsakeRuns();
    expect(edit).toStartWith(
      `edit lisbon --mark ${id} --budget 5 --image-model vertex/gemini-nano-banana-3 --operation `,
    );
    expect(rest).toEqual([
      `publish lisbon --mark ${id} --digest ${await finalDigestOf('B')}`,
      'explain lisbon',
    ]);
    expect(carrying).toEqual({ since: null, stopped: null });
    // The upload it replaced is in the trash, and the new one in the album.
    expect(fakeTools.trashed).toEqual(['asset-3']);
    expect(inImmich()).toContain('B');
    expect(
      existsSync(shootFile('operations', `${operationOf(edit ?? '')}.json`)),
    ).toBe(false);
  });

  it('is answered with why when nothing changed', async () => {
    await publishLisbon();
    keepsakeInProcess();
    fakeModels.answers.places = {
      everywhere: false,
      bringsBack: false,
      notPossible: [],
      places: [],
    };
    const [{ answer }] = await whileServing(async (address) => {
      await markB(address);
      await handOver(address, { dollars: 5 });
      return answeredOf(address);
    });
    expect(answer).toEqual({
      outcome: 'not-done',
      note: 'The photo shows nothing that the wish is about.',
      at: expect.any(String),
    });
    expect(keepsakeRuns().filter((args) => args.startsWith('publish'))).toEqual(
      [],
    );
  });

  it('waits for more money, and makes the change with its wish once the owner pays it, once', async () => {
    await publishLisbon();
    keepsakeInProcess();
    const [waiting, marks] = await whileServing(async (address) => {
      await markB(address, 'Remove the bench');
      await handOver(address, {
        dollars: 0,
        imageModel: 'openai/gpt-image-2.6-sunburst',
      });
      const stop = await stopOf(address);
      // A second word, and one from a tab that showed an older stop, add nothing.
      await goOn(address, stop.id, 5);
      await goOn(address, stop.id, 5);
      await goOn(address, 'older', 5);
      return [stop, await answeredOf(address)];
    });
    expect(waiting).toMatchObject({
      needs: 'money',
      photos: ['B'],
      reason: changeUsedUp,
      more: 0.9,
    });
    const [{ id, answer }] = marks;
    expect(answer).not.toBeNull();
    expect(keepsakeRuns()[0]).toStartWith(
      `edit lisbon --mark ${id} --budget 5 --image-model openai/gpt-image-2.6-sunburst `,
    );
    expect(fakeModels.edits.at(-1)?.prompt).toContain('Remove the bench');
    expect(await handOversNoted()).toMatchObject([
      { dollars: 5, approved: [waiting.id] },
    ]);
  });

  it('waits while another command works on the shoot', async () => {
    await publishLisbon();
    keepsakeInProcess();
    const [{ answer }] = await whileServing(async (address) => {
      await whileHeld(async () => {
        await markB(address);
        await handOver(address, { dollars: 5 });
        // Until the edit found the shoot busy.
        await endedOnce((args) => args.startsWith('edit'));
      });
      return answeredOf(address);
    });
    expect(answer).toMatchObject({ outcome: 'done' });
    expect(
      keepsakeRuns().filter((args) => args.startsWith('edit')).length,
    ).toBeGreaterThan(1);
  });
});

describe('a change mark that runs out of money', () => {
  it('waits for more money when it runs out in the middle of a change, and goes on with what is left', async () => {
    await publishLisbon();
    keepsakeInProcess();
    fakeModels.chatUsage = freeChatUsage;
    const box = { left: 0.1, top: 0.4, right: 0.3, bottom: 0.6 };
    fakeModels.answers.places = {
      everywhere: false,
      bringsBack: false,
      notPossible: [],
      places: [{ part: 0, what: 'Remove the bench', isRemoval: true, box }],
    };
    fakeModels.answers.choices = {
      places: [{ place: 1, best: 0, notes: 'A leg of it is left' }],
    };
    const before = fakeModels.edits.length;
    const [stop, pending, edits, marks] = await whileServing(
      async (address) => {
        await markB(address, 'Remove the bench');
        // One attempt fits, with a request for each of its two versions,
        // and its review, and the first request of a second one, but not
        // its second.
        await handOver(address, { dollars: 1 });
        const waiting = await stopOf(address);
        const shown = await marksOf(address);
        const made = fakeModels.edits.length - before;
        await goOn(address, waiting.id, 5);
        return [waiting, shown, made, await answeredOf(address)];
      },
    );
    expect(stop).toMatchObject({ needs: 'money', reason: changeUsedUp });
    expect(pending).toMatchObject([{ answer: null }]);
    expect(edits).toBe(3);
    // Only the second attempt's missing version is made, at the place that
    // is left.
    expect(fakeModels.edits.length - before).toBe(4);
    expect(fakeModels.edits.at(-1)?.prompt).toContain(
      'An earlier attempt failed: A leg of it is left.',
    );
    expect(marks[0].answer?.note).toContain('A leg of it is left');
  });
});

describe('a runner that is started', () => {
  it('works on the shoot before it gets to take its lock', async () => {
    await publishLisbon();
    // Otherwise the page says that nothing works on what was just handed
    // over, until the runner's fiber runs, which a loaded machine delays.
    const [justStarted, through] = await Effect.runPromise(
      Effect.gen(function* () {
        const runner = yield* makeRunner(['keepsake'], Semaphore.makeUnsafe(1));
        yield* runner.start('lisbon');
        const isWorking = runner.isWorking('lisbon');
        yield* Effect.promise(() =>
          eventually(
            async () => runner.isWorking('lisbon'),
            (working) => !working,
          ),
        );
        return [isWorking, !runner.isWorking('lisbon')];
      }).pipe(
        Effect.scoped,
        Effect.provide(fakeToolsLayer),
        Effect.provide(BunServices.layer),
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromDotEnvContents(
              `HOME=${fake.home}\nXDG_DATA_HOME=${join(fake.home, 'data')}`,
            ),
          ),
        ),
      ),
    );
    expect(justStarted).toBe(true);
    expect(through).toBe(true);
  });
});

describe('a change mark whose photo changed meanwhile', () => {
  it('publishes nothing and stops when the photo was edited again before it is published', async () => {
    await publishLisbon();
    await publishedBefore('B');
    const uploads = fakeTools.uploads.length;
    // Another edit replaces what the mark's edit made, after the server
    // noted that edit.
    keepsakeInProcess(([command]) => {
      if (command === 'publish') {
        appendFileSync(shootFile('edits', 'B', 'B-keepsake.jpg'), 'changed');
      }
    });
    const [stop, marks] = await whileServing(async (address) => {
      await markB(address);
      await handOver(address, { dollars: 5 });
      return [await stopOf(address), await marksOf(address)];
    });
    expect(stop).toMatchObject({
      needs: 'retry',
      photos: ['B'],
      reason: expect.stringContaining('edited again after this change'),
    });
    expect(marks).toMatchObject([{ answer: null }]);
    expect(ended.filter((args) => args.startsWith('publish'))).toHaveLength(1);
    expect(fakeTools.uploads.length).toBe(uploads);
    expect(fakeTools.trashed).toEqual([]);
    // Going on makes the change again.
    expect(await progressOf()).toMatchObject([
      { operation: null, edited: null },
    ]);
  });

  it('isn’t put into the album when another edit came before the server heard of it', async () => {
    await publishLisbon();
    keepsakeInProcess(undefined, ([command]) =>
      command === 'edit' ? new Promise<void>(() => undefined) : undefined,
    );
    await whileServing(async (address) => {
      await markB(address);
      await handOver(address, { dollars: 5 });
      await endedOnce((args) => args.startsWith('edit'));
    });
    // Another edit replaced what the mark's edit made.
    appendFileSync(shootFile('edits', 'B', 'B-keepsake.jpg'), 'edited again');
    keepsakeInProcess();
    const [stop, marks] = await whileServing(async (address) => [
      await stopOf(address),
      await marksOf(address),
    ]);
    expect(stop).toMatchObject({
      needs: 'retry',
      photos: ['B'],
      reason: expect.stringContaining('edited again after this change'),
    });
    expect(marks).toMatchObject([{ answer: null }]);
    expect(keepsakeRuns().filter((args) => args.startsWith('publish'))).toEqual(
      [],
    );
  });
});

describe('a change mark of a photo another shoot published too', () => {
  it('leaves the upload it replaced, since the other shoot names it', async () => {
    await publishLisbon();
    // The other shoot's B is the same file, so Immich has one upload of it.
    await editLater((photo) =>
      copyFile(
        shootFile('edits', photo, `${photo}-keepsake.jpg`),
        laterFinal(photo),
      ),
    );
    await runOk('publish', 'later');
    const { photos } = await laterAlbum();
    expect(photos).toContainEqual(
      expect.objectContaining({ photo: 'B', asset: 'asset-3' }),
    );
    await publishedBefore('B');
    keepsakeInProcess();
    const [{ answer }] = await whileServing(async (address) => {
      await markB(address);
      await handOver(address, { dollars: 5 });
      const answered = await answeredOf(address);
      await restingOf(address);
      return answered;
    });
    expect(answer).toMatchObject({ outcome: 'done' });
    expect(fakeTools.uploads.at(-1)).toEndWith('B-keepsake.jpg');
    expect(fakeTools.trashed).toEqual([]);
    expect(fakeTools.albums[0]?.assets.map(({ id }) => id)).toContain(
      'asset-3',
    );
  });
});

describe('a change mark of a photo taken out of every album', () => {
  it('is answered without an edit while the photo is still in an earlier album', async () => {
    await publishLisbon();
    await runOk('publish', 'lisbon', '--album', 'Second');
    // Handed over while another command holds the shoot, so it waits.
    keepsakeInProcess(() => busy);
    await whileServing(async (address) => {
      await markB(address);
      await handOver(address, { dollars: 5 });
      await endedOnce((args) => args.startsWith('edit'));
    });
    await runOk('take-out', 'lisbon', 'B', '--because', 'Keep private');
    await runOk('publish', 'lisbon', '--album', 'Lisbon');
    const before = keepsakeRuns().length;
    keepsakeInProcess();
    const [marks, carrying] = await whileServing(async (address) => [
      await answeredOf(address),
      await restingOf(address),
    ]);
    expect(marks[0].answer).toMatchObject({
      outcome: 'not-done',
      note: takenOut,
    });
    expect(carrying).toEqual({ since: null, stopped: null });
    expect(keepsakeRuns().slice(before)).toEqual([]);
  });
});

describe('the marks command', () => {
  it('lists only what is still to be carried out', async () => {
    await publishLisbon();
    keepsakeInProcess();
    await whileServing(async (address) => {
      await markB(address);
      await handOver(address, { dollars: 5 });
      await answeredOf(address);
      return restingOf(address);
    });
    expect(await runOk('marks', 'lisbon')).toMatchObject({
      agreedDollars: 0,
      marks: [],
    });
  });
});
