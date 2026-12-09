import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { cp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  failureOf,
  fake,
  runOk,
  scanLisbon,
  setUp,
  shootFile,
  tearDown,
} from './command-fixtures.ts';
import { send, statusOf, whileServing } from './light-table-fixtures.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const comparisonId = /^[0-9a-f]{10}$/u;

const shootsFolder = () => join(fake.home, 'data', 'keepsake', 'shoots');

type Edit = {
  readonly version: 'ai' | 'camera';
  /** The versions of each attempt, and which the review let pass. */
  readonly attempts?: ReadonlyArray<{
    readonly versions: ReadonlyArray<number>;
    readonly good: ReadonlyArray<number>;
  }>;
  /** The files of versions there are, such as `version-2-kept.png`. */
  readonly files?: ReadonlyArray<string>;
};

type Edits = ReadonlyArray<readonly [photo: string, edit: Edit]>;

const writeJson = (path: string, value: unknown) =>
  Bun.write(path, JSON.stringify(value));

const whole = { left: 0, top: 0, right: 1, bottom: 1 };

/** The files of a shoot's edit of a photo. */
const writeEdit = (
  folder: string,
  model: string,
  [photo, { version, attempts = [], files = [] }]: Edits[number],
) =>
  Promise.all([
    writeJson(join(folder, 'edit.json'), {
      photo,
      version,
      model,
      crop: { box: whole, subject: whole, reason: 'All of it.' },
      review: 'Fine.',
      attempts: attempts.length,
    }),
    Bun.write(join(folder, 'input.jpeg'), 'the crop'),
    ...(version === 'ai'
      ? [Bun.write(join(folder, `${photo}-keepsake.jpg`), 'an edit')]
      : []),
    ...attempts.flatMap(({ versions, good }, at) => [
      writeJson(join(folder, `attempt-${at + 1}.json`), versions),
      writeJson(join(folder, `attempt-${at + 1}-review.json`), {
        good,
        notes: 'Looked at.',
      }),
    ]),
    ...files.map((file) => Bun.write(join(folder, file), 'a version')),
  ]);

const spent = (dollars: number) => ({
  calls: 1,
  inputTokens: 1,
  outputTokens: 1,
  dollars,
});

/** A copy of the scanned shoot that edited photos with an image model. */
const editedCopy = async (
  name: string,
  model: string,
  edits: Edits,
  dollars = 0,
) => {
  const root = join(shootsFolder(), name);
  await cp(shootFile(), root, { recursive: true });
  const shoot = JSON.parse(await readFile(join(root, 'shoot.json'), 'utf8'));
  await Promise.all([
    writeJson(join(root, 'shoot.json'), { ...shoot, name }),
    // What the review cost doesn't count.
    writeJson(
      join(root, 'spending.json'),
      Object.fromEntries([
        [model, spent(dollars)],
        ['claude/claude-opus-5-5', spent(100)],
      ]),
    ),
    ...edits.map((edit) =>
      writeEdit(join(root, 'edits', edit[0]), model, edit),
    ),
  ]);
};

const finished: Edit = { version: 'ai' };
const drawn: Edit = {
  version: 'camera',
  attempts: [{ versions: [1], good: [] }],
  files: ['version-1.png'],
};

/** Three shoots that edited B and C; only two of them edited A1. */
const threeShoots = async () => {
  await scanLisbon();
  await editedCopy(
    'one',
    'openai/image@medium',
    [
      ['A1', finished],
      ['B', finished],
      ['C', finished],
    ],
    3,
  );
  await editedCopy(
    'two',
    'openai/image@high',
    [
      ['A1', finished],
      ['B', drawn],
      ['C', finished],
    ],
    6,
  );
  await editedCopy('three', 'vertex/other@high', [
    ['B', finished],
    ['C', drawn],
  ]);
};

type View = {
  readonly photos: ReadonlyArray<{
    readonly photo: string;
    readonly camera: { readonly src: string };
    readonly edits: ReadonlyArray<{
      readonly label: string;
      readonly picture: { readonly src: string };
      readonly shoot: string | null;
      readonly model: string | null;
    }>;
  }>;
  readonly answers: ReadonlyArray<unknown>;
  readonly results: {
    readonly shoots: ReadonlyArray<Record<string, unknown>>;
  } | null;
};

const viewOf = async (address: string, id: string): Promise<View> =>
  (await fetch(`${address}/api/comparisons/${id}`)).json();

/** The label the page gives a shoot's edit of a photo. */
const labelOf = (view: View, photo: string, src: string) =>
  view.photos
    .find((one) => one.photo === photo)
    ?.edits.find(({ picture }) => picture.src.includes(src))?.label ?? '';

describe('keepsake rate-edits', () => {
  it('asks about the photos that every shoot edited', async () => {
    await threeShoots();
    const asked = await runOk('rate-edits', 'one', 'two', 'three');
    expect(asked).toEqual({
      comparison: expect.stringMatching(comparisonId),
      link: null,
      shoots: ['one', 'two', 'three'],
      photos: 2,
      answered: 0,
    });
    // The same shoots in another order are the same comparison.
    const again = await runOk('rate-edits', 'three', 'one', 'two');
    expect(again.comparison).toBe(asked.comparison);
  });

  it('refuses shoots that share no edited photo', async () => {
    await scanLisbon();
    await editedCopy('one', 'openai/image@medium', [['A1', finished]]);
    await editedCopy('two', 'openai/image@high', [['B', finished]]);
    const failure = await failureOf('rate-edits', 'one', 'two');
    expect(failure.message).toContain('share no edited photos');
  });

  it('refuses to compare a shoot with itself', async () => {
    await threeShoots();
    const failure = await failureOf('rate-edits', 'one', 'one');
    expect(failure.message).toContain('between 2 and 8 different shoots');
  });

  it('shows what the model drew when keepsake kept the camera’s picture', async () => {
    await scanLisbon();
    await editedCopy('one', 'openai/image@medium', [
      // The review let the second version of the last attempt pass.
      [
        'B',
        {
          version: 'camera',
          attempts: [
            { versions: [1, 2], good: [0] },
            { versions: [3, 4], good: [1, 0] },
          ],
          files: [
            'version-1-mended.png',
            'version-3.png',
            'version-4.png',
            'version-4-kept.png',
          ],
        },
      ],
      // Nothing passed, so it is the first version of the attempt.
      [
        'C',
        {
          version: 'camera',
          attempts: [{ versions: [1, 2], good: [] }],
          files: ['version-1.png', 'version-1-mended.png', 'version-2.png'],
        },
      ],
    ]);
    await editedCopy('two', 'openai/image@high', [
      ['B', finished],
      ['C', finished],
    ]);
    const { comparison } = await runOk('rate-edits', 'one', 'two');
    const view = await whileServing((address) => viewOf(address, comparison));
    const sources = view.photos.flatMap(({ edits }) =>
      edits.map(({ picture }) => picture.src),
    );
    expect(sources).toContainEqual(
      expect.stringContaining('/one/B/version-4-kept/'),
    );
    expect(sources).toContainEqual(
      expect.stringContaining('/one/C/version-1-mended/'),
    );
    expect(sources).toContainEqual(expect.stringContaining('/two/B/final/'));
    expect(view.photos[0]?.camera.src).toContain('/input/');
  });
});

describe('rating edits on the page', () => {
  it('keeps the owner’s answers, and tells the shoots apart once all are in', async () => {
    await threeShoots();
    const { comparison } = await runOk('rate-edits', 'one', 'two', 'three');
    const path = (address: string) =>
      `${address}/api/comparisons/${comparison}/answers`;
    const { before, after } = await whileServing(async (address) => {
      const blind = await viewOf(address, comparison);
      const label = (photo: string, shoot: string) =>
        labelOf(blind, photo, `/${shoot}/${photo}/`);
      await send('POST', path(address), {
        photo: 'B',
        kept: [label('B', 'one'), label('B', 'two')],
        best: label('B', 'two'),
      });
      const between = await viewOf(address, comparison);
      await send('POST', path(address), {
        photo: 'C',
        kept: [label('C', 'one')],
        best: label('C', 'one'),
      });
      // A later answer takes the place of the earlier one.
      await send('POST', path(address), {
        photo: 'B',
        kept: [label('B', 'one')],
        best: null,
      });
      return {
        before: [blind, between],
        after: await viewOf(address, comparison),
      };
    });
    for (const view of before) {
      expect(view.results).toBeNull();
      expect(
        view.photos.flatMap(({ edits }) =>
          edits.map(({ shoot, model }) => shoot ?? model),
        ),
      ).toEqual([null, null, null, null, null, null]);
    }
    expect(
      before[0]?.photos.map(({ edits }) => edits.map(({ label }) => label)),
    ).toEqual([
      ['A', 'B', 'C'],
      ['A', 'B', 'C'],
    ]);
    expect(after.answers).toHaveLength(2);
    expect(after.results?.shoots).toEqual([
      expect.objectContaining({
        shoot: 'one',
        model: 'openai/image@medium',
        kept: 2,
        best: 1,
        // $3 for 3 edits, of which 2 of 2 would be kept.
        dollarsPerEdit: 1,
        dollarsPerKeptEdit: 1,
        agreedWithReview: 1,
      }),
      expect.objectContaining({
        shoot: 'two',
        kept: 0,
        best: 0,
        dollarsPerEdit: 2,
        dollarsPerKeptEdit: null,
        // Its review let C in, which the owner wouldn't keep.
        agreedWithReview: 0.5,
        reviewKeptOwnerDropped: 1,
      }),
      expect.objectContaining({ shoot: 'three', kept: 0, best: 0 }),
    ]);
    const printed = await runOk(
      'rate-edits',
      'one',
      'two',
      'three',
      '--results',
    );
    expect(printed).toMatchObject({ answered: 2, cameraBest: 1 });
    expect(printed.shoots).toEqual(after.results?.shoots);
  });

  it.each([
    { photo: 'A1', kept: [], best: null },
    { photo: 'B', kept: ['A', 'A'], best: null },
    { photo: 'B', kept: ['D'], best: null },
    { photo: 'B', kept: ['A'], best: 'B' },
    null,
  ])('refuses an answer that makes no sense: %p', async (answer) => {
    await threeShoots();
    const { comparison } = await runOk('rate-edits', 'one', 'two', 'three');
    const status = await whileServing((address) =>
      statusOf(
        send(
          'POST',
          `${address}/api/comparisons/${comparison}/answers`,
          answer ?? 'nonsense',
        ),
      ),
    );
    expect(status).toBe(400);
  });

  it('says there is no comparison of an unknown name', async () => {
    const statuses = await whileServing((address) =>
      Promise.all(
        ['0123456789', '..%2F..'].map((id) =>
          statusOf(fetch(`${address}/api/comparisons/${id}`)),
        ),
      ),
    );
    expect(statuses).toEqual([404, 400]);
  });
});
