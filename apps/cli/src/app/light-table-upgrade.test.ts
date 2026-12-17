import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { pickLisbon, setUp, tearDown } from './command-fixtures.ts';
import {
  change,
  marksOf,
  send,
  statusOf,
  whileServing,
} from './light-table-fixtures.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

describe('the page, sent a mark of a kind it had once', () => {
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
