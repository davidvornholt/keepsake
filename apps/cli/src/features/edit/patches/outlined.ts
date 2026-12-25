import type { Frame, Raster, Size } from '../../../shared/pictures.ts';
import { fineness } from '../geometry.ts';
import { matteBetween } from '../people/matte.ts';
import { pixelsWhere } from '../people/spread.ts';
import { distanceFrom } from '../pixels/frames.ts';
import {
  channels,
  mapPlanes,
  type Plane,
  type Planes,
  readerAt,
  shrunkLight,
  srgbOf,
} from '../pixels/raster.ts';
import { averaging } from '../pixels/smooth.ts';
import type { Part, Patch } from './keep-patch.ts';

// In pixels of a small view in which a box is at most this long.
const boxSide = 24;
/**
 * A box longer than this many times that, in pixels of the picture, comes
 * back whole: in a small enough view, the outline of somebody that large
 * misses parts of them, such as legs in front of a hedge.
 */
const mostScale = 4;
/** How far beyond a box all is around what is in it. */
const beyond = 1;
/** How far beyond that is right next to it. */
const next = 2;
/** How far, in parts of a box, from its middle all is what is in it, */
const middle = 0.4;
/**
 * apart from colours this close to one right next to the box, such as the sky
 * around a bird. Twice as far, a colour is theirs in any case.
 */
const alike = 0.05;
/** The share of them in such colours from which their outline is clear. */
const clear = 0.7;
const half = 0.5;

const colourAt = (colours: Planes, pixel: number): ReadonlyArray<number> =>
  channels.map((channel) => colours[channel][pixel] ?? 0);

const distanceOf = (
  left: ReadonlyArray<number>,
  right: ReadonlyArray<number>,
): number =>
  Math.hypot(
    ...channels.map((channel) => (left[channel] ?? 0) - (right[channel] ?? 0)),
  );

/** Where in a frame each pixel of a small view of it is. */
const pointsOf = (frame: Frame, size: Size) =>
  Array.from({ length: size.width * size.height }, (_, index) => ({
    x: frame.left + ((index % size.width) + half) * (frame.width / size.width),
    y:
      frame.top +
      (Math.floor(index / size.width) + half) * (frame.height / size.height),
  }));

/** How far a point is from the middle of a frame, 1 at the edge of its oval. */
const ovalOf =
  ({ left, top, width, height }: Frame) =>
  ({ x, y }: { readonly x: number; readonly y: number }): number =>
    Math.hypot(
      (x - left - width * half) / (width * half),
      (y - top - height * half) / (height * half),
    );

/** What a small view of a picture shows of whoever a box is around. */
type Outline = {
  /** How much of each pixel is them, from where it is and its colour. */
  readonly matte: Plane;
  /** How much each pixel is unlike all that is right next to the box. */
  readonly unlike: Plane;
};

/**
 * Finds whoever or whatever a box is around in a small view of a picture, from
 * its colours: the middle of the box is them, all beyond the box isn't, and
 * between, a pixel belongs to the side with colours like its own. Up to
 * `further` pixels beyond the box may still be them. Null where nothing is
 * right next to that, or all of the middle looks like it.
 */
const outlineOf = (
  picture: Raster,
  { frame, exact }: Pick<Patch['place'], 'frame' | 'exact'>,
  size: Size,
  further = 0,
): Outline | null => {
  const scale = frame.width / size.width;
  const points = pointsOf(frame, size);
  const oval = ovalOf(exact);
  const mask = (isOfKind: (point: (typeof points)[number]) => boolean) =>
    Float32Array.from(points, (point) => (isOfKind(point) ? 1 : 0));
  const colours = mapPlanes(shrunkLight(picture, frame, size), (plane) =>
    plane.map(srgbOf),
  );
  const outside = mask(
    ({ x, y }) => distanceFrom(exact, x, y) > beyond * scale + further,
  );
  const nextTo = mask(({ x, y }) => {
    const distance = distanceFrom(exact, x, y) - further;
    return distance > beyond * scale && distance <= (beyond + next) * scale;
  });
  const around = pixelsWhere(nextTo, (part) => part > half).map((pixel) =>
    colourAt(colours, pixel),
  );
  if (around.length === 0) {
    return null;
  }
  const unlike = Float32Array.from(points, (_, pixel) => {
    const colour = colourAt(colours, pixel);
    const nearest = Math.min(
      ...around.map((other) => distanceOf(colour, other)),
    );
    return Math.min(Math.max(nearest / alike - 1, 0), 1);
  });
  const inside = mask((point) => oval(point) <= middle).map((part, pixel) =>
    part > half && (unlike[pixel] ?? 0) > 0 ? 1 : 0,
  );
  if (inside.every((part) => part === 0)) {
    return null;
  }
  const everywhere = new Float32Array(points.length).fill(1);
  const { matte } = matteBetween(
    colours,
    { inside, outside },
    {
      guess: averaging(everywhere, size, 2)(mask((point) => oval(point) <= 1)),
      size,
    },
  );
  return { matte, unlike };
};

/**
 * Whether an outline can be trusted: most of whoever it outlines has colours
 * unlike all right next to their box, as a bird has in the sky, and unlike
 * somebody in a reflection or a crowd, whose outline misses parts of them.
 */
const isClear = ({ matte, unlike }: Outline): boolean => {
  const them = pixelsWhere(matte, (part) => part > half);
  const distinct = them.filter((pixel) => (unlike[pixel] ?? 0) >= 1);
  return distinct.length >= clear * them.length;
};

/**
 * The part of a patch to put back: of all that `part` puts back, whoever or
 * whatever the box is around, by their outline in the original and in the
 * edit, and all in colours unlike those right next to the box. So what the
 * edit changed around them, such as a fence it removed or grain it smoothed,
 * stays changed, and nothing of how the edit drew them is left at their edge.
 */
export const outlined = (
  { original, edit }: { readonly original: Raster; readonly edit: Raster },
  patch: Patch,
  part: Part,
): Part => {
  const { frame, exact, shift, room } = patch.place;
  const scale = Math.max(1, Math.max(exact.width, exact.height) / boxSide);
  if (scale > mostScale * fineness(original)) {
    return part;
  }
  const size = {
    width: Math.max(1, Math.round(frame.width / scale)),
    height: Math.max(1, Math.round(frame.height / scale)),
  };
  const by = ({ left, top, width, height }: Frame): Frame => ({
    left: left + shift.x,
    top: top + shift.y,
    width,
    height,
  });
  const moved = { frame: by(frame), exact: by(exact) };
  const inOriginal = outlineOf(original, patch.place, size);
  if (inOriginal === null || !isClear(inOriginal)) {
    return part;
  }
  // The edit may draw them larger, as far as all of the box puts back,
  // unless something like them is there.
  const inEdit =
    outlineOf(edit, moved, size, room * half) ?? outlineOf(edit, moved, size);
  // A pixel half of them is all theirs, so none of their edge is the edit's.
  const kept = inOriginal.matte.map((share, pixel) =>
    Math.min(
      Math.max(
        share * 2,
        inOriginal.unlike[pixel] ?? 0,
        (inEdit?.matte[pixel] ?? 0) * 2,
      ),
      1,
    ),
  );
  return (column, row) => {
    const share = part(column, row);
    if (share === 0) {
      return 0;
    }
    const read = readerAt(frame, size, {
      x: column - frame.left,
      y: row - frame.top,
    });
    return share * read(kept);
  };
};
