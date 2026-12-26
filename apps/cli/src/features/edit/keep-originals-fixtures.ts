import { isBlock, picture } from './pixels/test-pictures.ts';

export const size = { width: 1200, height: 800 };
/** The edit shows the scene larger and further to the side. */
export const scale = 1.08;
export const offset = { x: -60, y: -20 };

export const place = { left: 480, top: 320, right: 640, bottom: 480 };
export const box = {
  left: place.left / size.width,
  top: place.top / size.height,
  right: place.right / size.width,
  bottom: place.bottom / size.height,
};

export const isInPlace = (x: number, y: number) =>
  x >= place.left && x < place.right && y >= place.top && y < place.bottom;
/** Letters or features, and what an image model made of them. */
export const isMark = (x: number, y: number) => isBlock(x / 2, y / 2);
/** Two places in the pattern far from the marks, which decide what is redrawn. */
const elsewhere = { near: 500, far: 900 };
const isBlockAt = (x: number, y: number, away: number) =>
  isBlock(x / 2 + away, y / 2 + away);
export const isRedrawn = (x: number, y: number) =>
  isBlockAt(x, y, elsewhere.near) && isBlockAt(x, y, elsewhere.far)
    ? !isMark(x, y)
    : isMark(x, y);
/** The wall's blocks are larger than the marks. */
const wallBlock = 4;
const wallGrey = { light: 90, dark: 40 };
export const wall = (x: number, y: number) =>
  isBlock(x / wallBlock, y / wallBlock) ? wallGrey.light : wallGrey.dark;

export type Marks = { readonly bright: number; readonly dark: number };

export const photoWith = ({ bright, dark }: Marks) =>
  picture(size, (x, y) => {
    if (!isInPlace(x, y)) {
      return wall(x, y);
    }
    return isMark(x, y) ? bright : dark;
  });

/** The edit also brightens the wall. */
const brighter = 1.4;
export const editWith = ({ bright, dark }: Marks) =>
  picture(size, (column, row) => {
    const x = (column - offset.x) / scale;
    const y = (row - offset.y) / scale;
    if (!isInPlace(x, y)) {
      return wall(x, y) * brighter;
    }
    return isRedrawn(x, y) ? bright : dark;
  });

export const letters: Marks = { bright: 230, dark: 30 };
export const skin: Marks = { bright: 190, dark: 130 };

export const nothing = {
  people: [],
  signs: [],
  bystanders: [],
  textures: [],
  gone: [],
};
export const sign = { ...nothing, signs: [{ text: 'HOTEL', box }] };
export const person = {
  ...nothing,
  people: [
    {
      face: box,
      outline: [
        { x: box.left, y: box.top },
        { x: box.right, y: box.top },
        { x: box.right, y: box.bottom },
        { x: box.left, y: box.bottom },
      ],
    },
  ],
};
