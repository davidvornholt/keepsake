import { describe, expect, it } from 'bun:test';
import type { EditAnswer } from '../../contract.ts';
import { answerOf, nextOpen, turned } from './answering.ts';

const photos = [{ photo: 'a' }, { photo: 'b' }, { photo: 'c' }];
const answered = (...names: ReadonlyArray<string>) =>
  new Map<string, EditAnswer>(
    names.map((photo) => [photo, { photo, kept: [], best: null }]),
  );

describe('answering', () => {
  it('goes on to the next photo that isn’t answered', () => {
    expect(nextOpen(photos, answered(), -1)).toBe(0);
    expect(nextOpen(photos, answered('b'), 0)).toBe(2);
    // From the last one back to one that was left open.
    expect(nextOpen(photos, answered('b', 'c'), 2)).toBe(0);
    expect(nextOpen(photos, answered('a', 'b', 'c'), 0)).toBe(3);
  });

  it('keeps the best edit', () => {
    expect(answerOf('a', new Set(['C', 'A']), 'B')).toEqual({
      photo: 'a',
      kept: ['A', 'B', 'C'],
      best: 'B',
    });
    expect(answerOf('a', new Set(['A']), null).kept).toEqual(['A']);
  });

  it('turns from the last picture to the first, and back', () => {
    const order = ['camera', 'A', 'B'];
    expect(turned(order, 'B', 1)).toBe('camera');
    expect(turned(order, 'camera', -1)).toBe('B');
    expect(turned(order, 'A', 1)).toBe('B');
  });
});
