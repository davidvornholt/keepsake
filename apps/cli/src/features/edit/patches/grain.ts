import type { Raster } from '../../../shared/pictures.ts';
import { fading } from '../pixels/frames.ts';
import { type Channel, channels, indexOf } from '../pixels/raster.ts';

// Average over a few pixels so individual specks cannot select themselves.
const radius = 3;
// A two-pixel step also sees the repetition in a fine grid of dots.
const spacing = 2;
// In 8-bit RGB, a few levels of variation are common even in a clear sky.
const grain = 6;
const detail = 12;
// Keep strong changes even on diagonal lines that vary along both axes.
const largestSpeck = 36;
const squaredDifference = (a: number, b: number | undefined) =>
  (a - (b ?? a)) ** 2;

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
  const width = right - left + 1;
  const height = bottom - top + 1;
  const count = 2 * width * height;
  const step = channels.length;
  const stride = step * repaired.width;
  const diagonalPairs = Math.max(1, (width - 1) * (height - 1));
  const varianceOf = (channel: Channel) => {
    let sum = 0;
    let squares = 0;
    let across = 0;
    let down = 0;
    let rising = 0;
    let falling = 0;
    let edges = 0;
    const sample = (row: number, column: number) => {
      const index = indexOf(repaired, column, row) + channel;
      const edit = before[index] ?? 0;
      const change = repaired.pixels[index] ?? 0;
      sum += edit + change;
      squares += edit ** 2 + change ** 2;
      const difference = Math.abs(edit - change);
      edges += difference ** 2 * (1 - fading(difference, largestSpeck, detail));
      if (column >= left + spacing) {
        across += squaredDifference(
          change,
          repaired.pixels[index - step * spacing],
        );
      }
      if (row >= top + spacing) {
        down += squaredDifference(
          change,
          repaired.pixels[index - stride * spacing],
        );
      }
      if (row > top && column > left) {
        falling += squaredDifference(
          change,
          repaired.pixels[index - stride - step],
        );
        rising += squaredDifference(
          repaired.pixels[index - step] ?? 0,
          repaired.pixels[index - stride],
        );
      }
    };
    for (let row = top; row <= bottom; row += 1) {
      for (let column = left; column <= right; column += 1) {
        sample(row, column);
      }
    }
    // Grain varies in every direction. Along a line the colour stays steady.
    const noise = Math.min(
      across / Math.max(1, (width - spacing) * height),
      down / Math.max(1, (height - spacing) * width),
      rising / diagonalPairs,
      falling / diagonalPairs,
    );
    return Math.max(
      edges / count,
      squares / count - (sum / count) ** 2 - noise / 2,
    );
  };
  let variance = 0;
  for (const channel of channels) {
    variance += varianceOf(channel);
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
