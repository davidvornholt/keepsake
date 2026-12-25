import { describe, expect, it } from 'bun:test';
import { aspectNames, ratioOf } from '../../../shared/domain.ts';
import { geminiFrame, geminiSizes } from './vertex.ts';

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

describe('geminiSizes', () => {
  it.each(aspectNames)('has 4K pictures of %s, without grey', (aspect) => {
    const size = geminiSizes.largest(ratioOf(aspect));
    expect(size.width * size.height).toBeGreaterThan(16_000_000);
    expect(geminiFrame(size)).toEqual({ left: 0, top: 0, ...size });
    expect(geminiSizes.makes(size)).toBe(true);
  });

  it('is what Gemini draws for the photo of a camera', () => {
    expect(geminiSizes.largest(7008 / 4672)).toEqual({
      width: 4992,
      height: 3328,
    });
  });

  it.each([
    [
      { width: 12_000, height: 2000 },
      { width: 5440, height: 907 },
    ],
    [
      { width: 2000, height: 12_000 },
      { width: 907, height: 5440 },
    ],
    [
      { width: 6000, height: 3750 },
      { width: 4992, height: 3120 },
    ],
    // Gemini's 5:4 is a little wider than 5:4.
    [
      { width: 1280, height: 1000 },
      { width: 4544, height: 3550 },
    ],
    [
      { width: 1000, height: 1280 },
      { width: 3550, height: 4544 },
    ],
    [
      { width: 10_000, height: 1 },
      { width: 5440, height: 1 },
    ],
  ])('keeps the shape of a picture of %o', (picture, size) => {
    expect(geminiSizes.largest(picture.width / picture.height)).toEqual(size);
    expect(geminiSizes.makes(size)).toBe(true);
  });

  it('leaves a picture that fits into 4K as it is, and no larger one', () => {
    expect(geminiSizes.makes({ width: 3520, height: 2352 })).toBe(true);
    expect(geminiSizes.makes({ width: 7008, height: 4672 })).toBe(false);
  });
});
