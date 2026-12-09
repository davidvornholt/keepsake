import { describe, expect, it } from 'bun:test';
import { geminiFrame } from './vertex.ts';

describe('geminiFrame', () => {
  it.each([
    { width: 3840, height: 2560 },
    { width: 2560, height: 3840 },
    { width: 3840, height: 2160 },
    { width: 3072, height: 3840 },
    // 1.4936 is too close to 3:2 to be seen stretched.
    { width: 3824, height: 2560 },
  ])('is a picture of %o that has one of its shapes', (size) => {
    expect(geminiFrame(size)).toEqual({ left: 0, top: 0, ...size });
  });

  it.each([
    // 16:10 is drawn as 3:2, so it gets grey above and below.
    [
      { width: 3632, height: 2272 },
      { left: 0, top: -74, width: 3632, height: 2421 },
    ],
    // A panorama is drawn as 16:9, the widest shape.
    [
      { width: 3840, height: 640 },
      { left: 0, top: -760, width: 3840, height: 2160 },
    ],
    [
      { width: 640, height: 3840 },
      { left: -760, top: 0, width: 2160, height: 3840 },
    ],
  ])('adds as much grey to %o as its nearest shape needs', (size, frame) => {
    expect(geminiFrame(size)).toEqual(frame);
  });
});
