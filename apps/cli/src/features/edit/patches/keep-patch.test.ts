import { describe, expect, it } from 'bun:test';
import type { Raster } from '../../../shared/pictures.ts';
import { isBlock, picture, valueAt } from '../pixels/test-pictures.ts';
import { keepPatch } from './keep-patch.ts';

const size = { width: 600, height: 400 };
const place = { left: 280, top: 160, right: 320, bottom: 240 };
const box = {
  left: place.left / size.width,
  top: place.top / size.height,
  right: place.right / size.width,
  bottom: place.bottom / size.height,
};
const shift = { x: 6, y: -4 };

const isPlace = (x: number, y: number) =>
  x >= place.left && x < place.right && y >= place.top && y < place.bottom;
const wall = (x: number, y: number) => (isBlock(x, y) ? 90 : 50);
/** Somebody, and the stripes an image model made of them. */
const somebody = (x: number, y: number) => (isBlock(x * 2, y * 2) ? 80 : 40);
const stripes = (x: number) => (Math.floor(x / 7) % 2 === 0 ? 220 : 10);

const original = picture(size, (x, y) =>
  isPlace(x, y) ? somebody(x, y) : wall(x, y),
);
const edited = (light: (value: number) => number) =>
  picture(size, (column, row) => {
    const x = column - shift.x;
    const y = row - shift.y;
    return isPlace(x, y) ? stripes(x) : light(wall(x, y));
  });
const brighter = (value: number) => value * 1.4;

describe('keepPatch', () => {
  it('puts somebody where the edit has them, in its light', () => {
    const edit = edited(brighter);
    expect(
      keepPatch(original, edit, box, { boxes: [box], byOutline: false }),
    ).toBe(true);
    for (let y = place.top + 4; y < place.bottom - 4; y += 5) {
      for (let x = place.left + 4; x < place.right - 4; x += 5) {
        const value = valueAt(edit, x + shift.x, y + shift.y);
        expect(Math.abs(value - brighter(somebody(x, y)))).toBeLessThan(25);
      }
    }
  });

  it('changes nothing elsewhere', () => {
    const edit = edited(brighter);
    const before = edited(brighter);
    keepPatch(original, edit, box, { boxes: [box], byOutline: false });
    for (const [x, y] of [
      [250, 200],
      [360, 200],
      [300, 130],
      [300, 270],
    ] as const) {
      expect(valueAt(edit, x, y)).toBe(valueAt(before, x, y));
    }
  });

  it('leaves an edit that shows something else there', () => {
    const other = (x: number, y: number) => (isBlock(y, x + 300) ? 230 : 20);
    const edit = picture(size, other);
    const before = picture(size, other);
    expect(
      keepPatch(original, edit, box, { boxes: [box], byOutline: false }),
    ).toBe(false);
    expect(edit.pixels).toEqual(before.pixels);
  });

  it('leaves an edit of what is almost black', () => {
    const dark = picture(size, (x, y) =>
      isPlace(x, y) ? 4 : Math.round(wall(x, y) / 12),
    );
    const edit = edited(brighter);
    const before = edited(brighter);
    expect(keepPatch(dark, edit, box, { boxes: [box], byOutline: false })).toBe(
      false,
    );
    expect(edit.pixels).toEqual(before.pixels);
  });
});

describe('keepPatch by outline', () => {
  const isOn = (x: number, y: number, more = 0) =>
    ((x - 300) / (12 + more)) ** 2 + ((y - 200) / (36 + more)) ** 2 <= 1;
  const ground = (x: number, y: number) => (isBlock(x, y) ? 200 : 150);
  const isWire = (x: number, y: number) => x % 9 === 0 || y % 9 === 0;
  /** Somebody in front of a wire net, which the edit removed. */
  const behindNet = picture(size, (x, y) => {
    if (isOn(x, y)) {
      return somebody(x, y);
    }
    return isWire(x, y) ? 20 : ground(x, y);
  });
  const withoutNet = () =>
    picture(size, (x, y) => (isOn(x, y) ? stripes(x) : ground(x, y)));
  const near = { left: 270, top: 150, right: 330, bottom: 250 };
  /** How much two edits differ at most near somebody, where it counts. */
  const mostDifference = (
    left: Raster,
    right: Raster,
    counts: (x: number, y: number) => boolean,
  ) => {
    let most = 0;
    for (let y = near.top; y < near.bottom; y += 1) {
      for (let x = near.left; x < near.right; x += 1) {
        const difference = Math.abs(valueAt(left, x, y) - valueAt(right, x, y));
        most = counts(x, y) ? Math.max(most, difference) : most;
      }
    }
    return most;
  };

  /**
   * The share of dark pixels where the edit drew somebody larger, up to 6
   * pixels beyond the box, all of which the whole box puts back. Neither the
   * ground nor the net is dark there.
   */
  const darkBeyond = (edit: Raster, more: number) => {
    const values: Array<number> = [];
    for (let y = place.top - 6; y < place.bottom + 6; y += 1) {
      for (let x = place.left - 6; x < place.right + 6; x += 1) {
        if (isOn(x, y, more) && !isOn(x, y, 1) && !isWire(x, y)) {
          values.push(valueAt(edit, x, y));
        }
      }
    }
    return values.filter((value) => value < 50).length / values.length;
  };

  it('leaves out what the edit removed around somebody', () => {
    const edit = withoutNet();
    keepPatch(behindNet, edit, box, { boxes: [box], byOutline: true });
    const differences: Array<number> = [];
    for (let y = near.top; y < near.bottom; y += 1) {
      for (let x = near.left; x < near.right; x += 1) {
        if (!isOn(x, y, 3)) {
          differences.push(Math.abs(valueAt(edit, x, y) - ground(x, y)));
        }
      }
    }
    const seen = differences.filter((difference) => difference > 20);
    // The whole box would show the net in two of three.
    expect(seen.length).toBeLessThan(differences.length * 0.05);
  });

  it('puts somebody back as the whole box would', () => {
    const outlined = withoutNet();
    const whole = withoutNet();
    keepPatch(behindNet, outlined, box, { boxes: [box], byOutline: true });
    keepPatch(behindNet, whole, box, { boxes: [box], byOutline: false });
    expect(
      mostDifference(outlined, whole, (x, y) => isOn(x, y, -4)),
    ).toBeLessThan(12);
  });

  it('leaves nothing of how the edit drew somebody beyond them', () => {
    const edit = picture(size, (x, y) =>
      isOn(x, y, 8) ? stripes(x) : ground(x, y),
    );
    keepPatch(behindNet, edit, box, { boxes: [box], byOutline: true });
    expect(darkBeyond(edit, 8)).toBeLessThan(0.05);
  });

  it('leaves nothing of how the edit drew somebody beyond their box', () => {
    const edit = picture(size, (x, y) =>
      isOn(x, y, 12) ? stripes(x) : ground(x, y),
    );
    keepPatch(behindNet, edit, box, { boxes: [box], byOutline: true });
    expect(darkBeyond(edit, 12)).toBeLessThan(0.05);
  });

  it('leaves nothing of how the edit drew somebody next to something like them', () => {
    // Something as dark as them, where the edit is looked at around them.
    const isThing = (x: number, y: number) =>
      x >= place.right + 11 && x < place.right + 21 && y >= 180 && y < 220;
    const edit = picture(size, (x, y) =>
      isOn(x, y, 8) || isThing(x, y) ? 30 : ground(x, y),
    );
    keepPatch(behindNet, edit, box, { boxes: [box], byOutline: true });
    expect(darkBeyond(edit, 8)).toBeLessThan(0.05);
  });

  it('puts back all of the box where somebody looks like what is around', () => {
    const alike = picture(size, (x, y) => {
      if (isOn(x, y)) {
        return ground(x + 2, y);
      }
      return isWire(x, y) ? 20 : ground(x, y);
    });
    const outlined = withoutNet();
    const whole = withoutNet();
    keepPatch(alike, outlined, box, { boxes: [box], byOutline: true });
    keepPatch(alike, whole, box, { boxes: [box], byOutline: false });
    expect(outlined.pixels).toEqual(whole.pixels);
  });
});
