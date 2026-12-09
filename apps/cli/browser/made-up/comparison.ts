// A made-up comparison of image models: Tomar edited three times, each time
// with another image model, as `keepsake rate-edits` would have noted it.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Wanted } from './shoot.ts';

const tomar = {
  about: 'Tomar, November 2026',
  month: '2026-11',
  step: 'edited',
  seed: 23,
} as const;

/** Tomar is edited with the usual image model; these are the others. */
export const otherEdits: ReadonlyArray<Wanted> = [
  {
    ...tomar,
    name: 'tomar-high',
    title: 'Tomar, edited at high',
    imageModel: { name: 'openai/gpt-image-2.6@high', strength: 1.45 },
  },
  {
    ...tomar,
    name: 'tomar-flat',
    title: 'Tomar, edited flat',
    imageModel: { name: 'vertex/made-up-image@medium', strength: 0.9 },
  },
];

const shoots = ['tomar', ...otherEdits.map(({ name }) => name)];

/** The name keepsake gives the comparison of these shoots. */
export const comparison = createHash('sha256')
  .update(shoots.toSorted().join('\n'))
  .digest('hex')
  .slice(0, 10);

/** Notes the comparison of two of the photos, one that fell back to the camera. */
export const writeComparison = (data: string) =>
  Bun.write(
    join(data, 'keepsake', 'comparisons', comparison, 'comparison.json'),
    JSON.stringify({ shoots, photos: ['D12', 'D111'] }),
  );
