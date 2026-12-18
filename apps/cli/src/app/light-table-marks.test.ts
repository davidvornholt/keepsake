import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import {
  credentialsPath,
  editLisbon,
  pickLisbon,
  runOk,
  setUp,
  shootJson,
  tearDown,
} from './command-fixtures.ts';
import { fakeTools } from './fake-tools.ts';
import {
  change,
  handOver,
  marksOf,
  openMarksOf,
  pickedOf,
  send,
  shootOf,
  statusOf,
  whileServing,
} from './light-table-fixtures.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

/**
 * A shoot whose chosen photos are edited where they are marked, so that a
 * mark is a change, which is handed over without an order.
 */
const markable = async () => {
  await pickLisbon();
  await editLisbon('A1', 'B');
};

describe('marks on the light table', () => {
  it('replace each other until they are handed over', async () => {
    await markable();
    const [open, handed] = await whileServing(async (address) => {
      const path = `${address}/api/shoots/lisbon/marks`;
      await send('PUT', path, { ...change, note: 'Warmer light' });
      await send('PUT', path, change);
      const before = await marksOf(address);
      await handOver(address);
      await send('PUT', path, { ...change, note: 'Brighter' });
      return [before, await marksOf(address)];
    });
    const notes = (all: ReadonlyArray<{ readonly note: string }>) =>
      all.map(({ note }) => note);
    expect(notes(open)).toEqual(['Remove the chair']);
    expect(open[0]).toMatchObject({ ...change, note: 'Remove the chair' });
    expect(notes(handed)).toEqual(['Remove the chair', 'Brighter']);
  });

  it('are handed over with the price that was shown', async () => {
    await markable();
    const handed = await whileServing(async (address) => {
      await send('PUT', `${address}/api/shoots/lisbon/marks`, change);
      return (await handOver(address, { dollars: 0.75 })).json();
    });
    expect(handed).toMatchObject([{ photo: 'B', answer: null }]);
    expect(handed[0].handedOverAt).not.toBeNull();
    const waiting = await runOk('marks', 'lisbon');
    expect(waiting).toMatchObject({
      agreedDollars: 0.75,
      album: null,
      marks: [{ photo: 'B', note: 'Remove the chair' }],
    });
  });

  it('leave no more to spend than was agreed, in whole cents', async () => {
    await markable();
    await whileServing(async (address) => {
      await send('PUT', `${address}/api/shoots/lisbon/marks`, change);
      return handOver(address, { dollars: 0.759 });
    });
    expect(await runOk('marks', 'lisbon')).toMatchObject({
      agreedDollars: 0.75,
    });
  });

  it('can’t be handed over when there are none', async () => {
    await markable();
    const status = await whileServing((address) => statusOf(handOver(address)));
    expect(status).toBe(400);
  });

  it('can be taken back before that', async () => {
    await markable();
    const statuses = await whileServing(async (address) => {
      const path = `${address}/api/shoots/lisbon`;
      const make = async () =>
        (await send('PUT', `${path}/marks`, change)).json();
      const takeBack = ({ id }: { readonly id: string }) =>
        statusOf(send('DELETE', `${path}/marks/${id}`));
      const first = await takeBack(await make());
      const second = await make();
      await handOver(address);
      return [first, await takeBack(second), (await marksOf(address)).length];
    });
    expect(statuses).toEqual([204, 400, 1]);
  });

  it.each([
    { ...change, photo: 'D' },
    { ...change, boxes: [{ left: 0 }] },
    { ...change, note: ' ' },
    'nonsense',
  ])('that make no sense are refused: %p', async (wanted) => {
    await markable();
    const answer = await whileServing(async (address) => {
      const path = `${address}/api/shoots/lisbon/marks`;
      const status = await statusOf(send('PUT', path, wanted));
      return { status, marks: await marksOf(address) };
    });
    expect(answer).toEqual({ status: 400, marks: [] });
  });
});

describe('a hand-over on the light table', () => {
  it('only offers signed-in models and refuses a stale or unknown choice', async () => {
    await markable();
    await whileServing(async (address) => {
      await send('PUT', `${address}/api/shoots/lisbon/marks`, change);
      const imageModel = 'openai/gpt-image-2.6-sunburst';
      await Bun.write(
        credentialsPath(),
        JSON.stringify({
          openai: { apiKey: 'example', endpoint: null },
        }),
      );
      expect((await shootOf(address)).editors).toMatchObject([
        { model: imageModel, perEdit: 0.6 },
      ]);
      expect(
        await statusOf(handOver(address, { imageModel: 'other/model' })),
      ).toBe(400);
      expect(await statusOf(handOver(address, { imageModel: null }))).toBe(409);
      await Bun.write(credentialsPath(), '{}');
      expect((await shootOf(address)).editors).toEqual([]);
      expect(await statusOf(handOver(address, { imageModel }))).toBe(409);
      expect(await openMarksOf(address)).toHaveLength(1);
    });
  });

  it('hands over only the marks that were looked over', async () => {
    await markable();
    const [status, marks] = await whileServing(async (address) => {
      const path = `${address}/api/shoots/lisbon/marks`;
      await send('PUT', path, change);
      const reviewed = await openMarksOf(address);
      // Another tab puts something else in its place.
      await send('PUT', path, { ...change, note: 'Brighter' });
      const handed = handOver(address, { dollars: 0.75, marks: reviewed });
      return [await statusOf(handed), await marksOf(address)];
    });
    expect(status).toBe(409);
    expect(
      fakeTools.runs.filter(({ command }) => command === 'keepsake'),
    ).toEqual([]);
    expect(marks).toMatchObject([{ note: 'Brighter', handedOverAt: null }]);
    expect(await runOk('marks', 'lisbon')).toMatchObject({
      agreedDollars: 0,
      marks: [],
    });
  });

  it('says the marks changed when the last one was taken back', async () => {
    await markable();
    const status = await whileServing(async (address) => {
      const path = `${address}/api/shoots/lisbon/marks`;
      const { id } = await (await send('PUT', path, change)).json();
      const reviewed = await openMarksOf(address);
      // Another tab takes it back.
      await send('DELETE', `${path}/${id}`);
      return statusOf(handOver(address, { dollars: 0.75, marks: reviewed }));
    });
    expect(status).toBe(409);
  });

  it('orders only the chosen photos that were looked over', async () => {
    await markable();
    const [stale, ordered] = await whileServing(async (address) => {
      const picked = await pickedOf(address);
      const first = await statusOf(
        handOver(address, { dollars: 0.75, album: picked.slice(1) }),
      );
      await handOver(address, { dollars: 1.5, album: picked });
      return [first, (await shootOf(address)).ordered];
    });
    expect(stale).toBe(409);
    expect(ordered).toMatchObject({ dollars: 1.5 });
  });
});

describe('labels and ratings on the light table', () => {
  it('keeps the labels of a photo, tidied', async () => {
    await markable();
    const labels = await whileServing(async (address) => {
      const path = `${address}/api/shoots/lisbon/labels`;
      const given = [' print ', 'print', '', 'wall'];
      await send('PUT', path, { photo: 'B', labels: given });
      await send('PUT', path, { photo: 'C', labels: ['send'] });
      await send('PUT', path, { photo: 'C', labels: [] });
      const { photos } = await shootOf(address);
      return photos.map((photo: { labels: unknown }) => photo.labels);
    });
    expect(labels).toEqual([[], [], ['print', 'wall'], []]);
    expect(Object.entries(await shootJson('labels.json'))).toEqual([
      ['B', ['print', 'wall']],
    ]);
  });

  it('asks for ratings and saves them', async () => {
    await markable();
    await runOk('rate', 'lisbon', '--moments', '3');
    const answer = { moment: 'A1', best: 'A2', stars: 4, further: ['A1'] };
    const rating = await whileServing(async (address) => {
      const path = `${address}/api/shoots/lisbon/ratings`;
      await send('POST', path, { ...answer, stars: 1 });
      await send('POST', path, answer);
      return (await shootOf(address)).rating;
    });
    expect(rating.questions).toContainEqual({
      moment: 'A1',
      photos: ['A1', 'A2'],
    });
    expect(rating.ratings).toEqual([answer]);
  });

  it.each([
    { moment: 'A1', best: 'A2', stars: 6, further: [] },
    { moment: 'B', best: 'A2', stars: 4, further: [] },
    { moment: 'A1', best: 'C', stars: 4, further: [] },
    { moment: 'A1', best: null, stars: 4, further: [] },
    { moment: 'A1', best: 'A2', stars: 0, further: [] },
    { moment: 'A1', best: 'A2', stars: 4, further: ['A2'] },
    { moment: 'D', best: 'A2', stars: 4, further: [] },
    null,
  ])('refuses a rating that makes no sense: %p', async (answer) => {
    await markable();
    const path = 'api/shoots/lisbon/ratings';
    const status = await whileServing((address) =>
      statusOf(send('POST', `${address}/${path}`, answer ?? 'nonsense')),
    );
    expect(status).toBe(400);
  });
});
