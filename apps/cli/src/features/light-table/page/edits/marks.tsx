import { Check, Star } from 'lucide-react';
import type { One } from './answering.ts';
import type { Marked } from './marked.ts';

// The marks of a version as badges over its picture, with words where there
// is room and as icons alone where there isn't.

const badge =
  'type-label inline-flex h-6 items-center gap-1 text-xs leading-none';

const Badge = ({
  isBest,
  word,
}: {
  readonly isBest: boolean;
  /** What it says, or null for the icon alone. */
  readonly word: string | null;
}) => (
  <span
    className={`${badge} ${isBest ? 'bg-lamp text-sheet' : 'bg-ground text-lamp'} ${word === null ? 'px-1' : 'px-1.5'}`}
  >
    {isBest ? (
      <Star fill="currentColor" size={14} />
    ) : (
      <Check size={14} strokeWidth={2.5} />
    )}
    {word}
  </span>
);

export const Badges = ({
  one,
  marked: { isKept, isBest },
  isSmall = false,
}: {
  readonly one: One;
  readonly marked: Marked;
  readonly isSmall?: boolean;
}) => {
  if (!(isKept || isBest)) {
    return null;
  }
  // The camera's crop is best when no edit beats it.
  const best = one.shown === 'camera' ? 'No edit beats it' : 'Best';
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none flex gap-0.5 ${isSmall ? '' : 'p-1.5'}`}
    >
      {isKept ? <Badge isBest={false} word={isSmall ? null : 'Kept'} /> : null}
      {isBest ? <Badge isBest={true} word={isSmall ? null : best} /> : null}
    </span>
  );
};
