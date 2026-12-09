import { describe, expect, it } from 'bun:test';
import { modelFrame, widestForGptImage } from './geometry.ts';
import { geminiFrame } from './image-api/vertex.ts';
import { paddingOf } from './padded.ts';

const panorama = { width: 3840, height: 640 };

describe('the frame a version was made in', () => {
  it('is GPT-Image’s for a version it made, whatever model asks', () => {
    const frame = modelFrame(panorama, widestForGptImage);
    expect(paddingOf(panorama, frame)).toEqual(frame);
  });

  it('is Gemini’s for a version it made', () => {
    const frame = geminiFrame(panorama);
    expect(paddingOf(panorama, frame)).toEqual(frame);
  });

  it('is found also when the version is drawn at another scale', () => {
    expect(paddingOf(panorama, { width: 1920, height: 640 })).toEqual({
      left: 0,
      top: -320,
      width: 3840,
      height: 1280,
    });
  });

  it('keeps a single column of grey to cut away', () => {
    const small = { width: 80, height: 144 };
    const frame = geminiFrame(small);
    expect(frame.width).toBe(81);
    expect(paddingOf(small, frame)).toEqual(frame);
  });

  it('is nothing for a version of the picture itself', () => {
    expect(paddingOf(panorama, panorama)).toBeUndefined();
  });
});
