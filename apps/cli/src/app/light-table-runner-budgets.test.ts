import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  spyOn,
} from 'bun:test';
import { readdirSync } from 'node:fs';
import { choose, publishLisbon } from './choice-fixtures.ts';
import { setUp, shootFile, shootJson, tearDown } from './command-fixtures.ts';
import {
  change,
  eventually,
  handOver,
  marksOf,
  send,
  shootOf,
  whileServing,
} from './light-table-fixtures.ts';
import {
  answeredOf,
  endedOnce,
  goOn,
  keepsakeInProcess,
  keepsakeRuns,
  markB,
  restingOf,
  stopOf,
} from './runner-fixtures.ts';

// What is spent on one hand-over counts only against what the owner agreed
// to pay for it, also while another one waits beside it. The test's
// reviewing model is a paid one, and a server on a slow machine takes a
// while for an edit.
setDefaultTimeout(30_000);
beforeEach(() => setUp(spyOn));
afterEach(tearDown);

/** What each hand-over agrees to pay, which covers one change. */
const agreed = 5;

const markEdit = /^edit lisbon --mark /u;

/** A change mark of the photo C, as the page makes it. */
const markC = (address: string) =>
  send('PUT', `${address}/api/shoots/lisbon/marks`, {
    ...change,
    photo: 'C',
    note: 'Remove the lamp',
    boxes: [],
  });

/** The budget each edit was given, in the order they ran. */
const budgetsOfEdits = () =>
  keepsakeRuns()
    .filter((args) => args.startsWith('edit'))
    .map((args) => Number(args.split('--budget ')[1]?.split(' ')[0]));

/** The marks once both of them are answered. */
const bothAnsweredOf = (address: string) =>
  eventually(
    () => marksOf(address),
    (marks: ReadonlyArray<{ readonly answer: unknown }>) =>
      marks.length === 2 && marks.every(({ answer }) => answer !== null),
    1500,
  );

/**
 * Hands over a change of C once the server starts to edit the change of B,
 * before that edit charged anything.
 */
const handOverCWhileBIsEdited = (served: { address: string }) => {
  let isHandedOver = false;
  return async ([command]: ReadonlyArray<string>): Promise<undefined> => {
    if (command === 'edit' && !isHandedOver) {
      isHandedOver = true;
      await markC(served.address);
      await handOver(served.address, { dollars: agreed });
    }
  };
};

describe('a change handed over while another is edited', () => {
  it('has all that was agreed for it', async () => {
    await publishLisbon();
    const served = { address: '' };
    keepsakeInProcess(handOverCWhileBIsEdited(served));
    const marks = await whileServing(async (address) => {
      served.address = address;
      await markB(address);
      await handOver(address, { dollars: agreed });
      const answered = await bothAnsweredOf(address);
      await restingOf(address);
      return answered;
    });
    expect(marks.map(({ answer }) => answer)).toMatchObject([
      { outcome: 'done' },
      { outcome: 'done' },
    ]);
    expect(budgetsOfEdits()).toEqual([agreed, agreed]);
  });

  it('has all that was agreed for it after a restart before the first edit was noted', async () => {
    await publishLisbon();
    const served = { address: '' };
    // The first server stops once the edit of B ended, before it hears of it.
    keepsakeInProcess(handOverCWhileBIsEdited(served), ([command]) =>
      command === 'edit' ? new Promise<void>(() => undefined) : undefined,
    );
    await whileServing(async (address) => {
      served.address = address;
      await markB(address);
      await handOver(address, { dollars: agreed });
      await endedOnce((args) => args.startsWith('edit'));
    });
    keepsakeInProcess();
    const marks = await whileServing(async (address) => {
      const answered = await bothAnsweredOf(address);
      await restingOf(address);
      return answered;
    });
    expect(marks.map(({ answer }) => answer)).toMatchObject([
      { outcome: 'done' },
      { outcome: 'done' },
    ]);
    // The edit of B again, which only says what it came to with what is
    // left of its own money, then that of C with all of its.
    const [first, again, second] = budgetsOfEdits();
    expect(first).toBe(agreed);
    expect(again).toBeLessThan(agreed);
    expect(second).toBe(agreed);
  });
});

describe('an order that waits while marks beside it are carried out', () => {
  it('has all that was agreed for it', async () => {
    await publishLisbon();
    keepsakeInProcess();
    await whileServing(async (address) => {
      await choose(address, { photo: 'A2', wants: 'in' });
      // The order waits for money, while a change handed over after it is
      // carried out.
      await handOver(address, { dollars: 0, album: ['A2'] });
      const order = await stopOf(address);
      await markB(address);
      await handOver(address, { dollars: agreed });
      await goOn(address, order.id, agreed);
      await eventually(
        async () => (await shootOf(address)).ordered,
        (ordered) => ordered === null,
        1500,
      );
      await answeredOf(address);
      return restingOf(address);
    });
    const edits = keepsakeRuns().filter((args) => args.startsWith('edit'));
    expect(edits.map((args) => args.split(' --budget')[0])).toEqual([
      expect.stringMatching(markEdit),
      'edit lisbon A2',
    ]);
    expect(budgetsOfEdits()).toEqual([agreed, agreed]);
  });
});

describe('a wish for the first edit of a photo on order', () => {
  it('is paid for by the order, and leaves a change handed over with it all of its money', async () => {
    await publishLisbon();
    keepsakeInProcess();
    const carrying = await whileServing(async (address) => {
      await choose(address, { photo: 'A2', wants: 'in' });
      await handOver(address, { dollars: 0, album: ['A2'] });
      const order = await stopOf(address);
      // The page counts the wish as paid for by the order.
      await send('PUT', `${address}/api/shoots/lisbon/marks`, {
        photo: 'A2',
        note: 'Warmer light',
        boxes: [],
      });
      await markB(address);
      await handOver(address, { dollars: agreed });
      await goOn(address, order.id, agreed);
      await answeredOf(address);
      return restingOf(address);
    });
    expect(carrying).toEqual({ since: null, stopped: null });
    const records = await Promise.all(
      readdirSync(shootFile('hand-overs')).map((name) =>
        shootJson('hand-overs', name),
      ),
    );
    const orderId = records.find(({ album }) => album !== null)?.id;
    const changeId = records.find(({ album }) => album === null)?.id;
    const edits = keepsakeRuns().filter((args) => args.startsWith('edit'));
    expect(edits).toHaveLength(2);
    const marks = await Promise.all(
      readdirSync(shootFile('marks')).map((name) => shootJson('marks', name)),
    );
    const idOf = (photo: string) =>
      marks.find((one) => one.photo === photo)?.id;
    const wish = edits.find((args) => args.includes(`--mark ${idOf('A2')} `));
    const correction = edits.find((args) =>
      args.includes(`--mark ${idOf('B')} `),
    );
    expect(wish).toContain(`--budget ${agreed} `);
    expect(wish).toEndWith(`--hand-over ${orderId}`);
    expect(correction).toContain(`--budget ${agreed} `);
    expect(correction).toEndWith(`--hand-over ${changeId}`);
  });
});

describe('two wishes for the first edit of a photo on order, handed over one after the other', () => {
  it('are both paid for by the order, also after a restart', async () => {
    await publishLisbon();
    keepsakeInProcess();
    const wishA2 = (address: string, note: string) =>
      send('PUT', `${address}/api/shoots/lisbon/marks`, {
        photo: 'A2',
        note,
        boxes: [],
      });
    const stopped = await whileServing(async (address) => {
      await choose(address, { photo: 'A2', wants: 'in' });
      await handOver(address, { dollars: 0, album: ['A2'] });
      await stopOf(address);
      await wishA2(address, 'Warmer light');
      await handOver(address, { dollars: 0, imageModel: null });
      await wishA2(address, 'Less sky');
      await handOver(address, { dollars: 0, imageModel: null });
      return stopOf(address);
    });
    const carrying = await whileServing(async (address) => {
      await goOn(address, stopped.id, agreed);
      await bothAnsweredOf(address);
      return restingOf(address);
    });
    expect(carrying).toEqual({ since: null, stopped: null });
    const records = await Promise.all(
      readdirSync(shootFile('hand-overs')).map((name) =>
        shootJson('hand-overs', name),
      ),
    );
    const orderId = records.find(({ album }) => album !== null)?.id;
    const edits = keepsakeRuns().filter((args) => args.startsWith('edit'));
    expect(edits).toHaveLength(2);
    for (const edit of edits) {
      expect(edit).toEndWith(`--hand-over ${orderId}`);
    }
  });
});
