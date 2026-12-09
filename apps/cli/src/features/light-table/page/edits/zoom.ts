// How close the edits of a photo are looked at, and which part of them. All
// of them, and the camera's crop, share one look, so the same part of each is
// in view however far it is zoomed and wherever it is moved to.

type Size = { readonly width: number; readonly height: number };
type Point = { readonly x: number; readonly y: number };

export type Look = {
  /** Screen pixels for each pixel of the picture; null shows it whole. */
  readonly scale: number | null;
  /** The point of the picture in the middle of the frame, from 0 to 1 across and down. */
  readonly x: number;
  readonly y: number;
};

const middle = 0.5;

export const whole: Look = { scale: null, x: middle, y: middle };

/** How much closer than its own pixels a picture can be looked at. */
const closest = 4;

const fitOf = (picture: Size, frame: Size) =>
  Math.min(frame.width / picture.width, frame.height / picture.height);

export const scaleOf = (look: Look, picture: Size, frame: Size) =>
  look.scale ?? fitOf(picture, frame);

const between = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

/** Where along one side the middle may be, so no more than needed is empty. */
const middleOn = (at: number, shown: number, frame: number) => {
  if (shown <= frame) {
    return middle;
  }
  const half = frame / 2 / shown;
  return between(at, half, 1 - half);
};

/** The same look, moved so the picture covers as much of the frame as it can. */
export const held = (look: Look, picture: Size, frame: Size): Look => {
  const scale = scaleOf(look, picture, frame);
  return {
    scale: look.scale,
    x: middleOn(look.x, picture.width * scale, frame.width),
    y: middleOn(look.y, picture.height * scale, frame.height),
  };
};

/** Where the picture lies in its frame, in screen pixels. */
export const placeOf = (look: Look, picture: Size, frame: Size) => {
  const scale = scaleOf(look, picture, frame);
  const width = picture.width * scale;
  const height = picture.height * scale;
  return {
    left: frame.width / 2 - look.x * width,
    top: frame.height / 2 - look.y * height,
    width,
    height,
  };
};

/** The look with the picture dragged by so many screen pixels. */
export const moved = (
  look: Look,
  by: Point,
  picture: Size,
  frame: Size,
): Look => {
  const scale = scaleOf(look, picture, frame);
  return held(
    {
      ...look,
      x: look.x - by.x / (picture.width * scale),
      y: look.y - by.y / (picture.height * scale),
    },
    picture,
    frame,
  );
};

/**
 * The look at another scale, with the point of the picture that lies at
 * `at` in the frame staying where it is. Back to the whole picture once it
 * is smaller than the frame.
 */
export const zoomedTo = (
  look: Look,
  scale: number | null,
  at: Point,
  { picture, frame, pixel }: Sizes,
): Look => {
  const fit = fitOf(picture, frame);
  // Its own pixels stay asked for also where they are smaller than the frame.
  if (scale === null || (scale < fit && scale !== pixel)) {
    return whole;
  }
  const wanted = between(
    scale,
    Math.min(fit, pixel),
    Math.max(fit, pixel) * closest,
  );
  const before = scaleOf(look, picture, frame);
  const offset = {
    x: at.x - frame.width / 2,
    y: at.y - frame.height / 2,
  };
  const point = {
    x: look.x + offset.x / (picture.width * before),
    y: look.y + offset.y / (picture.height * before),
  };
  return held(
    {
      scale: wanted,
      x: point.x - offset.x / (picture.width * wanted),
      y: point.y - offset.y / (picture.height * wanted),
    },
    picture,
    frame,
  );
};

export type Sizes = {
  readonly picture: Size;
  readonly frame: Size;
  /** The scale at which a pixel of the picture is one of the screen's. */
  readonly pixel: number;
};

/** From the whole picture to its own pixels at a point, and back. */
export const toggled = (look: Look, at: Point, sizes: Sizes): Look =>
  look.scale === null ? zoomedTo(look, sizes.pixel, at, sizes) : whole;

/** How far from its own pixels a scale still counts as them. */
const nearly = 0.01;

/** Whether the picture is shown at its own pixels. */
export const isAtPixels = (look: Look, pixel: number) =>
  look.scale !== null && Math.abs(look.scale - pixel) < pixel * nearly;

/** The look at the picture's own pixels, at the same point of it. */
export const atPixels =
  (pixel: number) =>
  (look: Look): Look => ({ scale: pixel, x: look.x, y: look.y });
