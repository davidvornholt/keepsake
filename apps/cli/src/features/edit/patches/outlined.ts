import type { Frame, Raster, Size } from '../../../shared/pictures.ts';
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
/** How far beyond a box all is around what is in it. */
const beyond = 1;
/**
 * How far, in parts of a box, from its middle all is what is in it, apart
 * from colours this close to one around it, such as the sky around a bird.
 */
const core = { reach: 0.4, alike: 0.05 };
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

/**
 * How much of each pixel of a small view of a picture is whoever or whatever a
 * box is around, from its colours: its middle is, all beyond the box isn't,
 * and between, a pixel belongs to the side with colours like its own. Where
 * all of the middle looks like what is around it, nobody is there.
 */
const outlineOf = (
  picture: Raster,
  { frame, exact }: Pick<Patch['place'], 'frame' | 'exact'>,
  size: Size,
): Plane => {
  const scale = frame.width / size.width;
  const points = pointsOf(frame, size);
  const oval = ovalOf(exact);
  const mask = (isOfKind: (point: (typeof points)[number]) => boolean) =>
    Float32Array.from(points, (point) => (isOfKind(point) ? 1 : 0));
  const colours = mapPlanes(shrunkLight(picture, frame, size), (plane) =>
    plane.map(srgbOf),
  );
  const outside = mask(
    ({ x, y }) => distanceFrom(exact, x, y) > beyond * scale,
  );
  const around = pixelsWhere(outside, (part) => part > half).map((pixel) =>
    colourAt(colours, pixel),
  );
  const isLikeAround = (pixel: number) => {
    const colour = colourAt(colours, pixel);
    return around.some((other) => distanceOf(colour, other) < core.alike);
  };
  const inside = mask((point) => oval(point) <= core.reach).map(
    (part, pixel) => (part > half && !isLikeAround(pixel) ? 1 : 0),
  );
  if (inside.every((part) => part === 0)) {
    return new Float32Array(points.length);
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
  return matte;
};

/**
 * The part of a patch to put back: of all that `part` puts back, only whoever
 * or whatever the box is around, by their outline in the original and in the
 * edit. So what the edit changed around them, such as a fence it removed or
 * grain it smoothed, stays changed, and nothing of how the edit drew them is
 * left over at their edge.
 */
export const outlined = (
  { original, edit }: { readonly original: Raster; readonly edit: Raster },
  patch: Patch,
  part: Part,
): Part => {
  const { frame, exact } = patch.place;
  const scale = Math.max(1, Math.max(exact.width, exact.height) / boxSide);
  const size = {
    width: Math.max(1, Math.round(frame.width / scale)),
    height: Math.max(1, Math.round(frame.height / scale)),
  };
  const moved = ({ left, top, width, height }: Frame): Frame => ({
    left: left + patch.place.shift.x,
    top: top + patch.place.shift.y,
    width,
    height,
  });
  const inEdit = outlineOf(
    edit,
    { frame: moved(frame), exact: moved(exact) },
    size,
  );
  const outline = outlineOf(original, patch.place, size).map((share, pixel) =>
    Math.max(share, inEdit[pixel] ?? 0),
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
    // A pixel half of them is all theirs, so none of their edge is the edit's.
    return share * Math.min(read(outline) * 2, 1);
  };
};
