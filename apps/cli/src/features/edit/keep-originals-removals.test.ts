import { describe, expect, it, setDefaultTimeout } from 'bun:test';
import { wholePicture } from '../../shared/boxes.ts';
import type { Box } from '../../shared/domain.ts';
import { putBack, removedIn } from './keep-originals.ts';
import {
  box,
  editWith,
  isInPlace,
  isRedrawn,
  letters,
  nothing,
  offset,
  person,
  photoWith,
  place,
  scale,
  size,
  skin,
  wall,
} from './keep-originals-fixtures.ts';
import { isBlock, picture, valueAt } from './pixels/test-pictures.ts';

/** Looking for the photo in an edit takes seconds on a slow machine. */
const slow = 30_000;
setDefaultTimeout(slow);

it.each([
  ['patch', 4],
  ['patch', 18],
  ['texture', 4],
] as const)(
  'keeps a smooth background when repairing a %s with noise of ±%i',
  (kind, noise) => {
    const area = { left: 0.3, top: 0.25, right: 0.7, bottom: 0.75 };
    const outline = [
      { x: area.left, y: area.top },
      { x: area.right, y: area.top },
      { x: area.right, y: area.bottom },
      { x: area.left, y: area.bottom },
    ];
    const scene = { width: 960, height: 400 };
    const sky = (x: number) => 140 + Math.floor(x / 20);
    const camera = picture(scene, (x, y) => {
      const stripe = Math.abs(y - 200) < 8 && x >= 430 && x < 530;
      if (stripe && kind === 'patch' && y === 200) {
        return 40;
      }
      if (kind === 'patch' && x >= 390 && x <= 410 && y === x - 200) {
        return sky(x) - 60;
      }
      if (stripe && kind === 'texture') {
        return sky(x) + ((x + y) % 2 === 0 ? -26 : 26);
      }
      return sky(x) + (isBlock(x * 5, y * 5) ? noise : -noise);
    });
    const edit = picture(scene, sky);
    putBack(nothing, camera, edit, {
      crop: wholePicture,
      mending:
        kind === 'patch'
          ? { patches: [area], textures: [] }
          : { patches: [], textures: [outline] },
    });

    // Sample both the interior and the feathered border.
    for (const y of [90, 130, 180, 230, 290, 310]) {
      for (let x = 250; x < 710; x += 3) {
        expect(Math.abs(valueAt(edit, x, y) - sky(x))).toBeLessThanOrEqual(1);
      }
    }
    expect(valueAt(edit, 480, 200)).toBeLessThan(
      sky(480) - (kind === 'patch' ? 45 : 15),
    );
    expect(valueAt(edit, 400, 200)).toBeLessThanOrEqual(
      sky(400) - (kind === 'patch' ? 40 : 0),
    );
  },
);

/** A person whose face is the top of the place, and the edit in place. */
const face = { ...box, bottom: box.top + (box.bottom - box.top) / 4 };
const faceBottom = Math.round(face.bottom * size.height);
const lowerHalf = Math.round(((box.top + box.bottom) / 2) * size.height);
const redrawnSkin = (x: number, y: number) =>
  isRedrawn(x, y) ? skin.bright : skin.dark;
const stillEdit = () =>
  picture(size, (x, y) => (isInPlace(x, y) ? redrawnSkin(x, y) : wall(x, y)));
const movedTo = (x: number, y: number) => ({
  column: Math.round(scale * x + offset.x),
  row: Math.round(scale * y + offset.y),
});
const stillAt = (x: number, y: number) => ({ column: x, row: y });

describe.each([
  { name: 'shifted', edited: () => editWith(skin), shown: movedTo },
  { name: 'in place', edited: stillEdit, shown: stillAt },
])('putBack, with a person and a removal, $name', ({ edited, shown }) => {
  /** How many pixels of the place between two rows a removal leaves changed. */
  const changes = (gone: Box) => {
    const edit = edited();
    const before = edited();
    const outline = person.people[0]?.outline ?? [];
    putBack(
      { ...person, people: [{ face, outline }], gone: [gone] },
      photoWith(skin),
      edit,
      { crop: wholePicture },
    );
    return (from: number, to: number) => {
      let changed = 0;
      for (let y = from; y < to; y += 2) {
        for (let x = place.left + 30; x < place.right - 30; x += 2) {
          const { column, row } = shown(x, y);
          const isSame =
            valueAt(edit, column, row) === valueAt(before, column, row);
          changed += isSame ? 0 : 1;
        }
      }
      return changed;
    };
  };

  it('brings the person back only outside it', () => {
    const changed = changes({ ...box, top: (box.top + box.bottom) / 2 });
    expect(changed(lowerHalf + 20, place.bottom - 10)).toBe(0);
    expect(changed(place.top + 10, lowerHalf - 20)).toBeGreaterThan(0);
  });

  it('brings back only their face when it reaches it', () => {
    const changed = changes({ ...box, top: face.top });
    expect(changed(place.top + 10, faceBottom - 10)).toBeGreaterThan(0);
    expect(changed(faceBottom + 20, place.bottom - 10)).toBe(0);
  });
});

describe('removedIn', () => {
  it('says where an edit that moved the photo shows what was removed', () => {
    const [removed] = removedIn(photoWith(letters), editWith(letters), {
      crop: wholePicture,
      removals: [{ what: 'a bin', box }],
    });
    const shown = (position: number, along: 'x' | 'y', side: number) =>
      (position * side * scale + offset[along]) / side;
    expect(removed?.what).toBe('a bin');
    expect(removed?.box.left).toBeCloseTo(shown(box.left, 'x', size.width), 2);
    expect(removed?.box.top).toBeCloseTo(shown(box.top, 'y', size.height), 2);
    expect(removed?.box.right).toBeCloseTo(
      shown(box.right, 'x', size.width),
      2,
    );
    expect(removed?.box.bottom).toBeCloseTo(
      shown(box.bottom, 'y', size.height),
      2,
    );
  });
});
