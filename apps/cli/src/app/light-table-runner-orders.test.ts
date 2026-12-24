import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
  spyOn,
} from 'bun:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { choose, inImmich, publishLisbon } from './choice-fixtures.ts';
import {
  editLisbon,
  runOk,
  setUp,
  shootFile,
  shootJson,
  tearDown,
} from './command-fixtures.ts';
import { fakeModels } from './fake-models.ts';
import {
  eventually,
  handOver,
  send,
  shootOf,
  whileServing,
} from './light-table-fixtures.ts';
import {
  goOn,
  keepsakeInProcess,
  keepsakeRuns,
  markB,
  restingOf,
  stopOf,
} from './runner-fixtures.ts';

// The test's reviewing model is a paid one, which the page's usual one isn't,
// so the hand-overs agree to more than the page would ask. A server on a
// slow machine takes a while for an edit.
setDefaultTimeout(30_000);
beforeEach(() => setUp(spyOn));
afterEach(tearDown);

/** Once the order has none of its photos left to put in. */
const throughOf = (address: string) =>
  eventually(
    async () => (await shootOf(address)).ordered,
    (ordered) => ordered === null,
    1500,
  );

type Added = { readonly photo: string; readonly at: string };

/** Once the clock is past `at`, so that what is made next is later. */
const laterThan = async (at: string): Promise<void> => {
  if (Date.now() <= Date.parse(at)) {
    await Bun.sleep(1);
    return laterThan(at);
  }
};

const byOrder = /^publish lisbon --order /u;

type Charged = Record<string, { readonly dollars: number }>;

/** What the shoot's spending notes say was charged, in dollars. */
const spentOn = async () =>
  Object.values((await shootJson('spending.json')) as Charged).reduce(
    (total, { dollars }) => total + dollars,
    0,
  );

/**
 * Notes a charge as an edit for the hand-over that ran meanwhile would: on
 * the shoot, and on the hand-over.
 */
const charge = async (dollars: number, id: string) => {
  const earlier = {
    'an earlier edit': { calls: 1, inputTokens: 0, outputTokens: 0, dollars },
  };
  await writeFile(
    shootFile('spending.json'),
    JSON.stringify({
      ...((await shootJson('spending.json')) as Charged),
      ...earlier,
    }),
  );
  await mkdir(shootFile('hand-over-spending'), { recursive: true });
  await writeFile(
    shootFile('hand-over-spending', `${id}.json`),
    JSON.stringify(earlier),
  );
};

describe('an order that is handed over', () => {
  it('is edited, put into the album, and new until it was looked at', async () => {
    await publishLisbon();
    keepsakeInProcess();
    const [list, early, seen] = await whileServing(async (address) => {
      await choose(address, { photo: 'A2', wants: 'in' });
      await handOver(address, { dollars: 5, album: ['A2'] });
      await throughOf(address);
      await restingOf(address);
      const listed = async () =>
        (await (await fetch(`${address}/api/shoots`)).json()).shoots[0];
      const before = await listed();
      const [added] = (await shootOf(address)).added as ReadonlyArray<Added>;
      const seenAs = (at: string) =>
        send('POST', `${address}/api/shoots/lisbon/seen`, {
          items: [`added:A2:${at}`],
        });
      // What the page showed before it came stays new.
      await seenAs('2026-01-01T00:00:00.000Z');
      const shownEarlier = await listed();
      await seenAs(added?.at ?? '');
      return [before, shownEarlier, await listed()];
    });
    expect(inImmich()).toContain('A2');
    const [edit, publish, ...rest] = keepsakeRuns();
    expect(edit).toStartWith('edit lisbon A2 --budget 5 --hand-over ');
    expect(publish).toStartWith('publish lisbon --order ');
    expect(rest).toEqual(['explain lisbon']);
    expect(list).toMatchObject({ news: 1, newSince: expect.any(String) });
    expect(early).toMatchObject({ news: 1 });
    expect(seen).toMatchObject({ news: 0, newSince: null });
    expect(await shootJson('added.json')).toEqual([
      { photo: 'A2', at: expect.any(String), seenAt: expect.any(String) },
    ]);
  });

  it('puts no photo into the album that the owner took out after it was edited', async () => {
    await publishLisbon();
    let address = '';
    // The owner takes it out between the edit and the publish.
    keepsakeInProcess(async ([command]) => {
      if (command === 'publish') {
        await choose(address, { photo: 'A2', wants: 'out' });
      }
    });
    await whileServing(async (served) => {
      address = served;
      await choose(served, { photo: 'A2', wants: 'in' });
      await handOver(served, { dollars: 5, album: ['A2'] });
      await throughOf(served);
      return restingOf(served);
    });
    expect(inImmich()).not.toContain('A2');
    expect(keepsakeRuns().filter((args) => args.startsWith('publish'))).toEqual(
      [expect.stringMatching(byOrder)],
    );
  });

  it('stops for more money, says so, and goes on when the owner agrees', async () => {
    await publishLisbon();
    keepsakeInProcess();
    const [stopped, after] = await whileServing(async (address) => {
      await choose(address, { photo: 'A2', wants: 'in' });
      await handOver(address, {
        dollars: 0.01,
        album: ['A2'],
        imageModel: 'openai/gpt-image-2.6-sunburst',
      });
      const waiting = await stopOf(address);
      await goOn(address, waiting.id, 5);
      await throughOf(address);
      return [waiting, await restingOf(address)];
    });
    expect(stopped).toMatchObject({
      needs: 'money',
      more: 0.9,
      photos: ['A2'],
      reason:
        'What you agreed to pay is used up, and one photo you ordered isn’t edited yet.',
      seenAt: null,
    });
    expect(after).toEqual({ since: null, stopped: null });
    expect(inImmich()).toContain('A2');
    expect(await shootJson('edits', 'A2', 'edit.json')).toMatchObject({
      model: 'openai/gpt-image-2.6-sunburst',
    });
  });
});

describe('wishes added while an order waits', () => {
  it('keeps the first edit on the ordered model alongside a correction on another model', async () => {
    await publishLisbon();
    keepsakeInProcess();
    const gpt = 'openai/gpt-image-2.6-sunburst';
    const nano = 'vertex/gemini-nano-banana-3';
    const stopped = await whileServing(async (address) => {
      await choose(address, { photo: 'A2', wants: 'in' });
      await handOver(address, { dollars: 0, album: ['A2'], imageModel: gpt });
      const order = await stopOf(address);
      const wish = await (
        await send('PUT', `${address}/api/shoots/lisbon/marks`, {
          photo: 'A2',
          note: 'Warmer light',
          boxes: [],
        })
      ).json();
      // Marks made in the same millisecond are carried out by id, which
      // a warm test process can do, so the correction comes a moment later.
      await laterThan(wish.madeAt);
      await markB(address);
      await handOver(address, { dollars: 5, imageModel: nano });
      // The order pays for the wish, so it waits for the order's money.
      await goOn(address, order.id);
      return stopOf(address);
    });
    await whileServing(async (address) => {
      await goOn(address, stopped.id, 10);
      await restingOf(address);
    });
    expect(await shootJson('edits', 'A2', 'edit.json')).toMatchObject({
      model: gpt,
    });
    const edits = keepsakeRuns().filter((args) =>
      args.startsWith('edit lisbon --mark '),
    );
    // Each mark once, oldest first: the wish, then the correction.
    expect(
      edits.map((args) => args.split('--image-model ')[1]?.split(' ')[0]),
    ).toEqual([gpt, nano]);
    expect(stopped).toMatchObject({
      photos: ['A2'],
      needs: 'money',
      more: 0.9,
    });
  });
});

describe('publishing an order', () => {
  it('puts nothing into the album for an order that is through', async () => {
    await publishLisbon();
    await whileServing((address) =>
      choose(address, { photo: 'A2', wants: 'in' }),
    );
    await editLisbon('A2');
    const order = (id: string, fulfilledAt: string | null) =>
      writeFile(
        shootFile('hand-overs', `${id}.json`),
        JSON.stringify({
          id,
          at: '2026-05-01T10:00:00.000Z',
          dollars: 5,
          marks: [],
          album: ['A2'],
          fulfilledAt,
        }),
      );
    await mkdir(shootFile('hand-overs'), { recursive: true });
    await order('through', '2026-05-01T11:00:00.000Z');
    await order('open', null);
    expect(
      await runOk('publish', 'lisbon', '--order', 'through'),
    ).toMatchObject({ published: 0, photos: [] });
    expect(inImmich()).not.toContain('A2');
    expect(await runOk('publish', 'lisbon', '--order', 'open')).toMatchObject({
      photos: ['A2'],
    });
  });
});

describe('an order whose server stopped while its edit went on', () => {
  it('spends no more than it agreed to when the old edit charged after the runner planned', async () => {
    await publishLisbon();
    const agreed = 5;
    const spentBefore = await spentOn();
    const edits = fakeModels.edits.length;
    // The edit an earlier server started charges what is left of the order
    // just before the new one takes the shoot's lock.
    keepsakeInProcess(async ([command, ...rest]) => {
      const at = rest.indexOf('--hand-over');
      if (command === 'edit' && at !== -1) {
        await charge(agreed, rest[at + 1] ?? '');
      }
    });
    const stopped = await whileServing(async (address) => {
      await choose(address, { photo: 'A2', wants: 'in' });
      await handOver(address, { dollars: agreed, album: ['A2'] });
      return stopOf(address);
    });
    expect(keepsakeRuns()[0]).toStartWith(
      `edit lisbon A2 --budget ${agreed} --hand-over `,
    );
    expect(stopped).toMatchObject({ needs: 'money', photos: ['A2'] });
    expect(fakeModels.edits.length).toBe(edits);
    expect(await spentOn()).toBeCloseTo(spentBefore + agreed);
  });
});
