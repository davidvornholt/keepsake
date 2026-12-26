import { describe, expect, it, setDefaultTimeout } from 'bun:test';
import { wholePicture } from '../../shared/boxes.ts';
import { putBack } from './keep-originals.ts';
import {
  box,
  editWith,
  isMark,
  letters,
  nothing,
  offset,
  person,
  photoWith,
  place,
  scale,
  sign,
  size,
  skin,
  wall,
} from './keep-originals-fixtures.ts';
import { picture, valueAt } from './pixels/test-pictures.ts';

/** Looking for the photo in an edit takes seconds on a slow machine. */
const slow = 30_000;
setDefaultTimeout(slow);

describe('putBack', () => {
  it.each([
    { name: 'a sign', marks: letters, originals: sign },
    { name: 'a person', marks: skin, originals: person },
  ])('puts $name where the edit shows the photo', ({ marks, originals }) => {
    for (const crop of [
      wholePicture,
      { left: 0, top: 0, right: 1, bottom: 1.2 },
    ]) {
      const edit = editWith(marks);
      putBack(originals, photoWith(marks), edit, { crop });
      const values: Array<{ mark: boolean; value: number }> = [];
      // Away from the edges, which the enlargement softens.
      for (let y = place.top + 25; y < place.bottom - 20; y += 10) {
        for (let x = place.left + 25; x < place.right - 20; x += 10) {
          const column = Math.round(scale * x + offset.x);
          const row = Math.round(scale * y + offset.y);
          const value = valueAt(edit, column, row);
          values.push({ mark: isMark(x, y), value });
        }
      }
      const of = (wanted: boolean) =>
        values.filter(({ mark }) => mark === wanted).map(({ value }) => value);
      expect(Math.min(...of(true))).toBeGreaterThan(Math.max(...of(false)));
    }
  });

  it('leaves what is written on a person to the person', () => {
    const chest = {
      left: box.left + 0.05,
      top: box.top + 0.08,
      right: box.right - 0.05,
      bottom: box.bottom - 0.08,
    };
    const edits = [[], [{ text: 'A', box: chest }]].map((signs) => {
      const edit = editWith(skin);
      putBack({ ...person, signs }, photoWith(skin), edit, {
        crop: wholePicture,
      });
      return edit.pixels;
    });
    expect(edits[1]).toEqual(edits[0]);
  });

  it('brings nothing back where something was removed', () => {
    const removed = { ...box, right: (box.left + box.right) / 2 };
    const edit = editWith(letters);
    const before = editWith(letters);
    putBack({ ...sign, gone: [removed] }, photoWith(letters), edit, {
      crop: wholePicture,
    });
    const changed = (column: number) =>
      Array.from({ length: 100 }, (_, index) =>
        Math.round(scale * (place.top + 30 + index) + offset.y),
      ).filter(
        (row) => valueAt(edit, column, row) !== valueAt(before, column, row),
      ).length;
    expect(changed(Math.round(scale * (place.left + 40) + offset.x))).toBe(0);
    expect(
      changed(Math.round(scale * (place.right - 40) + offset.x)),
    ).toBeGreaterThan(0);
  });

  it('mends a fault where the edit shows it', () => {
    // The edit shows the photo further to the side, and is broken in a box.
    const shift = { x: -100, y: -40 };
    const broken = { left: 540, top: 360, right: 660, bottom: 440 };
    const isBroken = (x: number, y: number) =>
      x >= broken.left &&
      x < broken.right &&
      y >= broken.top &&
      y < broken.bottom;
    const edit = picture(size, (x, y) =>
      isBroken(x, y) ? 255 : wall(x - shift.x, y - shift.y),
    );
    const patch = {
      left: broken.left / size.width,
      top: broken.top / size.height,
      right: broken.right / size.width,
      bottom: broken.bottom / size.height,
    };
    putBack(nothing, picture(size, wall), edit, {
      crop: wholePicture,
      mending: { patches: [patch], textures: [] },
    });
    for (let y = broken.top + 10; y < broken.bottom - 10; y += 10) {
      for (let x = broken.left + 10; x < broken.right - 10; x += 10) {
        const wanted = wall(x - shift.x, y - shift.y);
        expect(Math.abs(valueAt(edit, x, y) - wanted)).toBeLessThan(10);
      }
    }
  });
});
