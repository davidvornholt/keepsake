import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import process from 'node:process';
import {
  asked,
  editLisbon,
  failureOf,
  judge,
  pickLisbon,
  runOk,
  setUp,
  shootFile,
  shootJson,
  tearDown,
} from './command-fixtures.ts';
import { fakeModels } from './fake-models.ts';
import { handedOver, mark, spentSoFar } from './mark-fixtures.ts';

const notHandedOver = { handedOverAt: null };
const answered = {
  answer: { outcome: 'done', note: 'It is gone.', at: '2026-04-01T12:00:00Z' },
};

const idsOf = (listed: {
  readonly marks: ReadonlyArray<{ readonly id: string }>;
}) => listed.marks.map(({ id }) => id);

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

describe('keepsake marks', () => {
  it('lists what was handed over and has no answer yet', async () => {
    await pickLisbon();
    await mark('second', { madeAt: '2026-04-01T10:30:00Z' });
    await mark('first');
    await mark('open', notHandedOver);
    await mark('over', answered);
    expect(idsOf(await runOk('marks', 'lisbon'))).toEqual(['first', 'second']);
    const all = idsOf(await runOk('marks', 'lisbon', '--all'));
    expect(new Set(all)).toEqual(new Set(['first', 'open', 'over', 'second']));
  });

  it('says where the photos of a mark are', async () => {
    await pickLisbon();
    await editLisbon();
    await runOk('publish', 'lisbon');
    await mark('warmer', { photo: 'A1', note: 'Warmer light' });
    const { link, marks } = await runOk('marks', 'lisbon');
    expect(link).toBeNull();
    expect(marks[0]).toMatchObject({
      id: 'warmer',
      photo: 'A1',
      preview: shootFile('previews', 'A1.jpg'),
      final: shootFile('edits', 'A1', 'A1-keepsake.jpg'),
      asset: 'asset-1',
    });
    expect(marks[0]).not.toHaveProperty('kind');
    expect(marks[0]).not.toHaveProperty('other');
  });

  it('links to the photos while the page is served', async () => {
    await pickLisbon();
    await mark('one');
    const address = 'https://keepsake.example.com/';
    const serving = shootFile('..', '..', 'light-table.json');
    await Bun.write(serving, JSON.stringify({ process: process.pid, address }));
    const { link, marks } = await runOk('marks', 'lisbon');
    expect(link).toBe(`${address}lisbon`);
    expect(marks[0].link).toBe(`${address}lisbon/photos/B`);
  });

  it('says that the album is ordered, until it is made', async () => {
    await pickLisbon();
    await editLisbon('A1');
    const photos = ['A1', 'B'];
    await handedOver('order', { dollars: 2.25, album: photos });
    expect(await runOk('marks', 'lisbon')).toMatchObject({
      agreedDollars: 2.25,
      album: { at: '2026-04-01T11:00:00Z', photos, edited: 1 },
      marks: [],
    });
    await editLisbon();
    await runOk('publish', 'lisbon');
    expect(await runOk('marks', 'lisbon')).toMatchObject({
      agreedDollars: 0,
      album: null,
    });
  });
});

describe('a hand-over', () => {
  it('counts what its own edits spent against what was agreed for it', async () => {
    await pickLisbon();
    await handedOver('order', { dollars: 1.5, album: ['A1', 'B'] });
    await editLisbon('A1', '--budget', '1');
    const before = await spentSoFar();
    await editLisbon('B', '--budget', '1.5', '--hand-over', 'order');
    const spent = (await spentSoFar()) - before;
    expect(spent).toBeGreaterThan(0);
    const { agreedDollars } = await runOk('marks', 'lisbon');
    expect(agreedDollars).toBe(
      Math.max(0, Math.floor((1.5 - spent) * 100 + 1e-6) / 100),
    );
  });

  it('counts what was spent on one hand-over only against that one', async () => {
    await pickLisbon();
    await editLisbon('B', 'C', '--budget', '2');
    await mark('one', notHandedOver);
    await mark('two', { ...notHandedOver, photo: 'C' });
    await handedOver('first', { dollars: 1, marks: ['one'] });
    await handedOver('second', {
      at: '2026-04-01T12:00:00Z',
      dollars: 1,
      marks: ['two'],
    });
    await Bun.write(
      shootFile('hand-over-spending', 'first.json'),
      JSON.stringify({
        model: { calls: 1, inputTokens: 0, outputTokens: 0, dollars: 2 },
      }),
    );
    expect(await runOk('marks', 'lisbon')).toMatchObject({ agreedDollars: 1 });
  });

  it('forgets an order once its photos are in the album', async () => {
    await pickLisbon();
    await runOk('pick', 'lisbon', '--maximum', '1');
    const [first] = (await runOk('show', 'lisbon')).picked;
    await handedOver('order', { dollars: 0.75, album: [first.photo] });
    await editLisbon();
    await runOk('publish', 'lisbon');
    await runOk('pick', 'lisbon');
    expect(await runOk('marks', 'lisbon')).toMatchObject({
      agreedDollars: 0,
      album: null,
    });
  });
});

describe('keepsake edit --mark', () => {
  const box = { left: 0.1, top: 0.4, right: 0.3, bottom: 0.6 };

  it('does what the mark says', async () => {
    await pickLisbon();
    await editLisbon('B');
    await mark('one');
    const result = await editLisbon('--mark', 'one', '--budget', '5');
    expect(result).toMatchObject({ edited: 1 });
    expect(fakeModels.edits.at(-1)?.prompt).toContain('Remove the chair');
  });

  it('shows where it is meant', async () => {
    await pickLisbon();
    await editLisbon('B');
    fakeModels.answers.places = {
      everywhere: false,
      bringsBack: false,
      places: [{ part: 0, what: 'Remove the chair', isRemoval: true, box }],
    };
    fakeModels.answers.choices = {
      places: [{ place: 1, best: 1, notes: 'Clean' }],
    };
    await mark('one', { boxes: [box] });
    await editLisbon('--mark', 'one', '--budget', '5');
    expect(asked('places')[0]?.texts.join(' ')).toContain('marked');
    expect(await shootJson('edits', 'B', 'correction', 'areas.json')).toEqual([
      box,
    ]);
  });

  it('needs to know what to do at the places of a mark', async () => {
    await pickLisbon();
    await mark('one', { note: '', boxes: [box] });
    const failure = await failureOf(
      'edit',
      'lisbon',
      '--mark',
      'one',
      '--budget',
      '5',
    );
    expect(failure.message).toContain('--wish');
  });

  it('needs a budget, which only the owner can give', async () => {
    await pickLisbon();
    await mark('one');
    const failure = await failureOf(
      'edit',
      'lisbon',
      '--mark',
      'one',
      '--review-model',
      judge,
    );
    expect(failure._tag).toBe('InvalidInput');
    expect(failure.message).toContain('--budget');
    expect(fakeModels.edits).toHaveLength(0);
  });

  it('takes the photo from the mark', async () => {
    await pickLisbon();
    await mark('one');
    const failure = await failureOf('edit', 'lisbon', 'B', '--mark', 'one');
    expect(failure.message).toContain('Name no photos');
  });
});

describe('a photo that is edited again', () => {
  it('keeps the finished photo it replaces', async () => {
    await pickLisbon();
    await editLisbon('B');
    const final = shootFile('edits', 'B', 'B-keepsake.jpg');
    await Bun.write(final, 'the former edit');
    const made = Math.round(Bun.file(final).lastModified);
    await editLisbon('B', '--again');
    const earlier = shootFile('edits', 'B', 'earlier', `${made}.jpg`);
    expect(await Bun.file(earlier).text()).toBe('the former edit');
    expect(await Bun.file(final).text()).toStartWith('a picture');
  });
});
