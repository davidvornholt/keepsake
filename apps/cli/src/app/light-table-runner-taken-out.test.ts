import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  spyOn,
} from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BunServices } from '@effect/platform-bun';
import { ConfigProvider, Duration, Effect, Semaphore } from 'effect';
import { takenOut } from '../features/light-table/mark-answers.ts';
import { makeSettling } from '../features/light-table/settling.ts';
import { choose, publishLisbon, standingOf } from './choice-fixtures.ts';
import {
  editLisbon,
  fake,
  judge,
  photosFolder,
  pickLisbon,
  putPhotos,
  runOk,
  setUp,
  shootFile,
  shootJson,
  tearDown,
} from './command-fixtures.ts';
import { fakeModels, vertexAnswer } from './fake-models.ts';
import { fakeTools, fakeToolsLayer } from './fake-tools.ts';
import {
  change,
  eventually,
  handOver,
  pickedOf,
  send,
  shootOf,
  whileServing,
} from './light-table-fixtures.ts';
import { publishingLayer } from './publishing.ts';
import {
  answeredOf,
  keepsakeInProcess,
  keepsakeRuns,
  publishedBefore,
  restingOf,
} from './runner-fixtures.ts';

// A photo the owner takes out while keepsake works on what they handed over
// isn't edited or paid for, unless its edit had begun.

setDefaultTimeout(60_000);
beforeEach(() => setUp(spyOn));
afterEach(tearDown);

/** More photos than `edit` works on at once, each a moment of its own. */
const manyPhotos = 7;

/** Puts `manyPhotos` photos in the folder, each a moment of its own. */
const putMany = async () => {
  fakeTools.files = Array.from({ length: manyPhotos }, (_, at) => ({
    file: `P${at + 1}.ARW`,
    second: at * 300,
  }));
  await putPhotos();
};

/** Picks a shoot of `manyPhotos` photos, all of which are chosen. */
const pickMany = async () => {
  await putMany();
  await runOk(
    'scan',
    photosFolder(),
    '--name',
    'lisbon',
    '--title',
    'Lisbon',
    '--about',
    'Lisbon, May 2026',
  );
  await Bun.write(shootFile('judge.json'), JSON.stringify({ model: judge }));
  await runOk('cull', 'lisbon');
  await runOk('pick', 'lisbon');
};

type ShownPhoto = {
  readonly id: string;
  readonly standing: { readonly kind: string };
};

const standingOnPage = async (address: string, photo: string) =>
  ((await shootOf(address)).photos as ReadonlyArray<ShownPhoto>).find(
    ({ id }) => id === photo,
  )?.standing.kind;

describe('a photo taken out while an order is edited', () => {
  it('isn’t edited when its edit hadn’t begun', async () => {
    await pickMany();
    keepsakeInProcess();
    // The image model answers only once the photo was taken out.
    const answering = Promise.withResolvers<void>();
    fakeModels.editAnswer = async () => {
      await answering.promise;
      return vertexAnswer();
    };
    const [picked, shown] = await whileServing(async (address) => {
      const chosen = await pickedOf(address);
      await handOver(address, { dollars: 50, album: chosen });
      await eventually(
        async () => fakeModels.edits.length,
        (count) => count > 0,
      );
      const last = chosen.at(-1) ?? '';
      await choose(address, { photo: last, wants: 'out' });
      const standing = await standingOnPage(address, last);
      answering.resolve();
      await restingOf(address);
      return [chosen, standing];
    });
    expect(picked).toHaveLength(manyPhotos);
    expect(shown).toBe('taken-out');
    const last = picked.at(-1) ?? '';
    expect(existsSync(shootFile('edits', last, 'edit.json'))).toBe(false);
    for (const photo of picked.slice(0, -1)) {
      expect(existsSync(shootFile('edits', photo, 'edit.json'))).toBe(true);
    }
  });
});

/** Marks a change of a photo, as the page does. */
const markOf = (address: string, photo: string) =>
  send('PUT', `${address}/api/shoots/lisbon/marks`, {
    ...change,
    photo,
    boxes: [],
  });

type ShownMark = { readonly id: string; readonly photo: string };

describe('a photo taken out while another one’s change is published', () => {
  it('isn’t edited while its taking out waits for the publish', async () => {
    await publishLisbon();
    // Each change is uploaded, which the fake image model's pictures aren't.
    await publishedBefore('B');
    await publishedBefore('C');
    keepsakeInProcess();
    const runningKeepsake = fakeTools.pause;
    let address = '';
    let isTakenOut = false;
    // While the first change goes into the album, the owner takes the other
    // photo out, which waits until the publish is through.
    fakeTools.pause = (called) => {
      const upload = called.args.find((arg) => arg.endsWith('-keepsake.jpg'));
      if (
        !isTakenOut &&
        called.command === 'photos' &&
        called.args[0] === 'upload' &&
        upload !== undefined
      ) {
        isTakenOut = true;
        const other = upload.endsWith('B-keepsake.jpg') ? 'C' : 'B';
        return choose(address, { photo: other, wants: 'out' }).then(
          () => undefined,
        );
      }
      return runningKeepsake?.(called);
    };
    const marks = await whileServing(
      async (served) => {
        address = served;
        await markOf(served, 'B');
        await markOf(served, 'C');
        await handOver(served, { dollars: 5 });
        const answered = await answeredOf(served);
        await restingOf(served);
        return answered;
      },
      // What waits is tried again only after the runner could go on.
      { settlingPause: Duration.seconds(3) },
    );
    expect(isTakenOut).toBe(true);
    const [first, second] = marks as unknown as ReadonlyArray<
      ShownMark & { readonly answer: { readonly note: string } }
    >;
    const published = keepsakeRuns().find((args) =>
      args.startsWith('publish lisbon --mark '),
    );
    const out = published?.includes(first?.id ?? '-') ? second : first;
    expect(out?.answer.note).toBe(takenOut);
    expect(
      keepsakeRuns().filter((args) =>
        args.startsWith(`edit lisbon --mark ${out?.id}`),
      ),
    ).toEqual([]);
  });
});

/** Notes that the owner took a photo out, which waits to be done. */
const leaving = (photo: string) =>
  Bun.write(
    shootFile('choices.json'),
    JSON.stringify([
      {
        action: 'leaving',
        photo,
        wants: 'out',
        because: 'Not this one.',
        madeAt: '2026-05-01T10:00:00.000Z',
        failed: null,
      },
    ]),
  );

describe('an edit of the picked photos', () => {
  it('leaves out a photo whose taking out waits, unless it is named', async () => {
    await pickLisbon();
    await leaving('C');
    expect(await editLisbon()).toMatchObject({ takenOut: ['C'] });
    expect(existsSync(shootFile('edits', 'C', 'edit.json'))).toBe(false);
    expect(await editLisbon('C')).toMatchObject({ takenOut: [], edited: 1 });
  });
});

describe('a photo taken out while `run` edits', () => {
  it('isn’t edited when its edit hadn’t begun', async () => {
    await putMany();
    let last = '';
    // The owner takes the last photo out as the first edits are asked for.
    fakeModels.editAnswer = async () => {
      if (last === '') {
        const { picks } = await shootJson('picks.json');
        last = picks.at(-1).photo;
        await leaving(last);
      }
      return vertexAnswer();
    };
    const result = await runOk(
      'run',
      photosFolder(),
      '--name',
      'lisbon',
      '--title',
      'Lisbon',
      '--about',
      'Lisbon, May 2026',
      '--model',
      judge,
      '--review-model',
      judge,
      '--budget',
      '50',
    );
    expect(result.picked.picked).toBe(manyPhotos);
    expect(result.edited).toMatchObject({
      edited: manyPhotos - 1,
      takenOut: [last],
    });
    expect(existsSync(shootFile('edits', last, 'edit.json'))).toBe(false);
  });
});

describe('an edit whose budget is used up', () => {
  it('tells a photo whose taking out waits apart from one it couldn’t pay for', async () => {
    await pickLisbon();
    await leaving('C');
    const edited = await editLisbon('--budget', '0');
    expect(edited.takenOut).toEqual(['C']);
    expect(edited.overBudget).not.toContain('C');
  });
});

describe('an edit that starts photos over while one is taken out', () => {
  it('starts all of them over again when it is run once more', async () => {
    await pickLisbon();
    await editLisbon();
    await leaving('C');
    const before = fakeModels.edits.length;
    expect(await editLisbon('--again')).toMatchObject({ takenOut: ['C'] });
    const forTwo = fakeModels.edits.length - before;
    // The owner took the choice back before it was done.
    await rm(shootFile('choices.json'));
    const again = fakeModels.edits.length;
    await editLisbon('--again');
    expect((fakeModels.edits.length - again) / forTwo).toBe(3 / 2);
  });
});

describe('a take-out whose first attempt failed', () => {
  it('is tried again until it is done', async () => {
    await publishLisbon();
    await leaving('C');
    const shoot = shootFile('shoot.json');
    const saved = await readFile(shoot, 'utf8');
    // The shoot can't be read for a moment, just after the choice was noted.
    await writeFile(shoot, 'not json');
    await Effect.runPromise(
      Effect.gen(function* () {
        const page = yield* makeSettling(
          yield* Semaphore.make(1),
          Duration.millis(50),
        );
        yield* page.now('lisbon');
        yield* Effect.promise(() => writeFile(shoot, saved));
        yield* Effect.promise(() =>
          eventually(
            () => readFile(shootFile('choices.json'), 'utf8'),
            (choices) => choices === '[]',
          ),
        );
      }).pipe(
        Effect.scoped,
        Effect.provide(publishingLayer),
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
    expect((await standingOf('C')).kind).toBe('taken-out');
  });
});
