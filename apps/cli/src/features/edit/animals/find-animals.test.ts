import { describe, expect, it } from 'bun:test';
import { isTooSmall } from './find-animals.ts';

const picture = { width: 3840, height: 2160 };
const box = (width: number, height: number) => ({
  left: 0.5,
  top: 0.5,
  right: 0.5 + width / picture.width,
  bottom: 0.5 + height / picture.height,
});

describe('an animal too small for the image model', () => {
  it('is a heron sitting far away in a palm', () => {
    expect(isTooSmall(box(18, 32), picture)).toBe(true);
  });

  it('is not a bird that fills a good part of the photo', () => {
    expect(isTooSmall(box(400, 300), picture)).toBe(false);
    expect(isTooSmall(box(60, 128), picture)).toBe(false);
  });

  it('is as small in a finer picture that shows it with more pixels', () => {
    const finer = { width: 5440, height: 3060 };
    expect(isTooSmall(box(60, 120), finer)).toBe(true);
    expect(isTooSmall(box(60, 130), finer)).toBe(false);
  });

  it('is as small in a finer panorama', () => {
    const tall = { left: 0.5, top: 0.4, right: 0.51, bottom: 0.4 + 110 / 1280 };
    expect(isTooSmall(tall, { width: 3840, height: 1280 })).toBe(true);
    expect(isTooSmall(tall, { width: 5440, height: 1813 })).toBe(true);
  });

  it('is not a speck', () => {
    expect(isTooSmall(box(4, 6), picture)).toBe(false);
  });
});
