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
/** Comparisons of two of them, for journeys that mustn't share answers. */
const twoShoots = ['tomar', 'tomar-high'];
const mouseShoots = ['tomar', 'tomar-flat'];

/** The name keepsake gives the comparison of these shoots. */
const nameOf = (compared: ReadonlyArray<string>) =>
  createHash('sha256')
    .update(compared.toSorted().join('\n'))
    .digest('hex')
    .slice(0, 10);

export const comparison = nameOf(shoots);
export const twoComparison = nameOf(twoShoots);
export const mouseComparison = nameOf(mouseShoots);

/**
 * Notes the comparisons of two of the photos, one that fell back to the
 * camera.
 */
export const writeComparison = (data: string) =>
  Promise.all(
    [shoots, twoShoots, mouseShoots].map((compared) =>
      Bun.write(
        join(
          data,
          'keepsake',
          'comparisons',
          nameOf(compared),
          'comparison.json',
        ),
        JSON.stringify({ shoots: compared, photos: ['D12', 'D111'] }),
      ),
    ),
  );
