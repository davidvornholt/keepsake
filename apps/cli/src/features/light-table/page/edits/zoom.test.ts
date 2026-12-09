import { describe, expect, it } from 'bun:test';
import {
  held,
  isAtPixels,
  moved,
  placeOf,
  toggled,
  whole,
  zoomedTo,
} from './zoom.ts';

const picture = { width: 4000, height: 2000 };
const frame = { width: 1000, height: 1000 };
const sizes = { picture, frame, pixel: 0.5 };
const middle = { x: 500, y: 500 };

describe('the look at the edits', () => {
  it('shows the whole picture in the middle of its frame', () => {
    expect(placeOf(whole, picture, frame)).toEqual({
      left: 0,
      top: 250,
      width: 1000,
      height: 500,
    });
  });

  it('goes to the picture’s own pixels where it was clicked, and back', () => {
    // The top left corner of the picture is clicked.
    const close = toggled(whole, { x: 0, y: 250 }, sizes);
    expect(isAtPixels(close, sizes.pixel)).toBe(true);
    // The corner stays as near to where it was as the frame allows.
    expect(placeOf(close, picture, frame)).toMatchObject({ left: 0, top: 0 });
    expect(toggled(close, middle, sizes)).toEqual(whole);
  });

  it('keeps the point under the pointer still while it zooms', () => {
    const close = zoomedTo(whole, 0.5, middle, sizes);
    const closer = zoomedTo(close, 1, { x: 700, y: 400 }, sizes);
    const before = placeOf(close, picture, frame);
    const after = placeOf(closer, picture, frame);
    const pointBefore = {
      x: (700 - before.left) / before.width,
      y: (400 - before.top) / before.height,
    };
    const pointAfter = {
      x: (700 - after.left) / after.width,
      y: (400 - after.top) / after.height,
    };
    expect(pointAfter.x).toBeCloseTo(pointBefore.x);
    expect(pointAfter.y).toBeCloseTo(pointBefore.y);
  });

  it('goes back to the whole picture once it is smaller than the frame', () => {
    const close = zoomedTo(whole, 0.5, middle, sizes);
    expect(zoomedTo(close, 0.1, middle, sizes)).toEqual(whole);
    // But not much closer than four screen pixels for each of its own.
    expect(zoomedTo(close, 100, middle, sizes).scale).toBe(2);
  });

  it('shows its own pixels also when they are smaller than the frame', () => {
    const small = { ...sizes, picture: { width: 400, height: 200 }, pixel: 1 };
    expect(toggled(whole, middle, small).scale).toBe(1);
  });

  it('can’t be dragged beyond the edges of the picture', () => {
    const close = zoomedTo(whole, 0.5, middle, sizes);
    const left = moved(close, { x: 100_000, y: 0 }, picture, frame);
    expect(placeOf(left, picture, frame)).toMatchObject({ left: 0, top: 0 });
    const right = moved(close, { x: -100_000, y: 0 }, picture, frame);
    expect(placeOf(right, picture, frame).left).toBe(-1000);
    // A side that fits the frame stays in its middle.
    expect(held({ scale: 0.1, x: 0, y: 0 }, picture, frame)).toEqual({
      scale: 0.1,
      x: 0.5,
      y: 0.5,
    });
  });
});
