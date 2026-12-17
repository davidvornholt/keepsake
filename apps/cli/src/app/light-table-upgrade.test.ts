import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import {
  pickLisbon,
  runOk,
  setUp,
  shootFile,
  tearDown,
} from './command-fixtures.ts';
import {
  change,
  marksOf,
  send,
  statusOf,
  whileServing,
} from './light-table-fixtures.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const pendingAt = '2026-04-02T11:00:00.000Z';

type Kinded = {
  readonly id: string;
  readonly kind: string;
  readonly photo: string;
  readonly note: string;
  readonly other?: string;
};

/** A mark as keepsake saved it while marks had a kind. */
const kindedMark = ({ id, other, ...mark }: Kinded) =>
  Bun.write(
    shootFile('marks', `${id}.json`),
    JSON.stringify({
      id,
      ...mark,
      boxes: [],
      other: other ?? null,
      madeAt: '2026-04-01T10:00:00.000Z',
      answer: null,
      seenAt: null,
    }),
  );

describe('a shoot from when marks had a kind', () => {
  const kinded = async () => {
    await pickLisbon();
    await kindedMark({
      id: 'change',
      kind: 'change',
      photo: 'B',
      note: 'Warmer.',
    });
    await kindedMark({
      id: 'out',
      kind: 'take-out',
      photo: 'C',
      note: 'Too dark.',
    });
    await kindedMark({ id: 'in', kind: 'put-in', photo: 'A2', note: '' });
    await kindedMark({
      id: 'swap',
      kind: 'swap',
      photo: 'A2',
      note: 'Brighter.',
      other: 'A1',
    });
    await Bun.write(
      shootFile('hand-overs', 'swapped.json'),
      JSON.stringify({
        id: 'swapped',
        at: pendingAt,
        dollars: 1,
        spentBefore: 0,
        marks: ['swap'],
        album: null,
        fulfilledAt: null,
      }),
    );
  };

  it('keeps its changes, and leaves out what isn’t a change', async () => {
    await kinded();
    const all = await runOk('marks', 'lisbon', '--all');
    expect(all.marks.map(({ id }: { id: string }) => id)).toEqual(['change']);
    const waiting = await runOk('marks', 'lisbon');
    expect(waiting.marks).toEqual([]);
    const shown = await whileServing(marksOf);
    expect(shown.map(({ id }: { id: string }) => id)).toEqual(['change']);
  });

  it('rejects a take-out without replacing an open change', async () => {
    await pickLisbon();
    await whileServing(async (address) => {
      const url = `${address}/api/shoots/lisbon/marks`;
      expect(await statusOf(send('PUT', url, change))).toBe(200);
      const before = await marksOf(address);
      expect(before).toHaveLength(1);
      const takeOut = {
        ...change,
        kind: 'take-out',
        other: null,
        note: 'Too dark.',
      };
      expect(await statusOf(send('PUT', url, takeOut))).toBe(400);
      expect(await marksOf(address)).toEqual(before);
    });
  });
});
