import { expect, it } from 'bun:test';
import { picture, valueAt } from '../pixels/test-pictures.ts';
import { keepGrain } from './grain.ts';

it.each([-1, 1])(
  'preserves two-pixel diagonal stripes with slope %i',
  (slope) => {
    const size = { width: 32, height: 32 };
    const edit = picture(size, () => 160);
    const stripes = picture(size, (x, y) => {
      const band = Math.floor((x + slope * y) / 2);
      return band % 2 === 0 ? 134 : 186;
    });
    keepGrain(edit.pixels, stripes);
    expect(valueAt(stripes, 16, 16)).toBe(134);
    expect(valueAt(stripes, 18, 16)).toBe(186);
  },
);
