import type { Raster } from '../../../shared/pictures.ts';
import { fading } from '../pixels/frames.ts';
import { channels, indexOf } from '../pixels/raster.ts';

// Average over a few pixels so individual specks cannot select themselves.
const radius = 2;
// In 8-bit RGB, a few levels of variation are common even in a clear sky.
const grain = 6;
const detail = 12;

/**
 * How much of the edit to keep. A difference in colour or an edge in either
 * picture can be the very thing the repair should put right. In a smooth
 * area where both agree, copying camera noise would reveal the repair box.
 */
const smoothAt = (
  before: Raster['pixels'],
  repaired: Raster,
  x: number,
  y: number,
): number => {
  const left = Math.max(x - radius, 0);
  const right = Math.min(x + radius, repaired.width - 1);
  const top = Math.max(y - radius, 0);
  const bottom = Math.min(y + radius, repaired.height - 1);
  // Measure both neighbourhoods together. A single noisy centre pixel
  // should not decide whether the repair shows through.
  const count = 2 * (right - left + 1) * (bottom - top + 1);
  let variance = 0;
  for (const channel of channels) {
    let sum = 0;
    let squares = 0;
    for (let row = top; row <= bottom; row += 1) {
      for (let column = left; column <= right; column += 1) {
        const index = indexOf(repaired, column, row) + channel;
        const edit = before[index] ?? 0;
        const change = repaired.pixels[index] ?? 0;
        sum += edit + change;
        squares += edit ** 2 + change ** 2;
      }
    }
    variance += squares / count - (sum / count) ** 2;
    if (variance >= detail ** 2 * channels.length) {
      return 0;
    }
  }
  return fading(Math.sqrt(variance / channels.length), grain, detail - grain);
};

/** Keep the edit's grain across smooth areas, including the repair's interior. */
export const keepGrain = (before: Raster['pixels'], repaired: Raster): void => {
  const { pixels, width, height } = repaired;
  const source = pixels.slice();
  const after = { width, height, pixels: source };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = indexOf(repaired, x, y);
      if (
        channels.some(
          (channel) => pixels[index + channel] !== before[index + channel],
        )
      ) {
        const part = smoothAt(before, after, x, y);
        for (const channel of channels) {
          const at = index + channel;
          pixels[at] = Math.round(
            part * (before[at] ?? 0) + (1 - part) * (source[at] ?? 0),
          );
        }
      }
    }
  }
};
