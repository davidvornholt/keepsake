import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  failureOf,
  runOk,
  scanLisbon,
  setUp,
  tearDown,
} from './command-fixtures.ts';
import { send, statusOf, whileServing } from './light-table-fixtures.ts';
import {
  editedCopy,
  finished,
  shootsFolder,
  threeShoots,
} from './rate-edits-fixtures.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const comparisonId = /^[0-9a-f]{10}$/u;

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
});

describe('choosing the photos to compare', () => {
  it('refuses shoots that share no edited photo', async () => {
    await scanLisbon();
    await editedCopy('one', 'openai/image@medium', [['A1', finished]]);
    await editedCopy('two', 'openai/image@high', [['B', finished]]);
    const failure = await failureOf('rate-edits', 'one', 'two');
    expect(failure.message).toContain('share no photos edited');
  });

  it('leaves out a photo that the shoots edited from different crops', async () => {
    await scanLisbon();
    await editedCopy('one', 'openai/image@medium', [
      ['B', finished],
      ['C', finished],
    ]);
    await editedCopy('two', 'openai/image@high', [
      ['B', finished],
      ['C', { ...finished, crop: 'another crop' }],
    ]);
    const asked = await runOk('rate-edits', 'two', 'one');
    expect(asked.photos).toBe(1);
    // A shoot that lost its crop of a photo leaves out only that photo.
    await rm(join(shootsFolder(), 'one', 'edits', 'C', 'input.jpeg'));
    expect((await runOk('rate-edits', 'one', 'two')).photos).toBe(1);
    await editedCopy('three', 'openai/image@low', [
      ['B', { ...finished, crop: 'a third crop' }],
    ]);
    const failure = await failureOf('rate-edits', 'one', 'three');
    expect(failure.message).toContain('from the same camera');
  });

  it('spreads what a shoot paid over all of its edits', async () => {
    await scanLisbon();
    await editedCopy(
      'one',
      'openai/image@medium',
      [
        ['B', finished],
        // Only this shoot edited A1, with another model.
        ['A1', { ...finished, model: 'vertex/other@high' }],
      ],
      { dollars: 2, others: [['vertex/other@high', 4]] },
    );
    await editedCopy('two', 'openai/image@high', [['B', finished]]);
    const printed = await runOk('rate-edits', 'one', 'two', '--results');
    expect(printed.shoots).toEqual([
      expect.objectContaining({ shoot: 'one', dollarsPerEdit: 3 }),
      expect.objectContaining({ shoot: 'two', dollarsPerEdit: 0 }),
    ]);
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
    { photo: 'B', kept: ['A', 'AB'], best: null },
    { photo: 'B', kept: [''], best: null },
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
