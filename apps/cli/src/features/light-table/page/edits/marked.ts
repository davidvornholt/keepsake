import type { One } from './answering.ts';
import type { Comparing } from './use-comparing.ts';

// What is marked about a version of a photo, said the same way wherever it
// appears: on its tile, its thumbnail and the label full screen.

export type Marked = { readonly isKept: boolean; readonly isBest: boolean };

/** What is marked about a version: kept, and best. */
export const marksOf = (one: One, comparing: Comparing): Marked => {
  const { kept, given } = comparing;
  if (one.shown === 'camera') {
    // The camera's crop is best when no edit beats it.
    return {
      isKept: false,
      isBest: given !== undefined && given.best === null,
    };
  }
  return { isKept: kept.has(one.shown), isBest: given?.best === one.shown };
};

/** What the screen reader is told a version is, with its marks. */
export const saidOf = (one: One, { isKept, isBest }: Marked) => {
  if (one.shown === 'camera') {
    return `${one.name}${isBest ? ', no edit beats it' : ''}`;
  }
  return `${one.name}${isKept ? ', kept' : ''}${isBest ? ', best' : ''}`;
};
