import { Effect } from 'effect';
import { wholePicture } from '../../shared/boxes.ts';
import type { Box } from '../../shared/domain.ts';
import type { StoreFailed } from '../../shared/errors/errors.ts';
import {
  cutOut,
  type Frame,
  rendered,
  type Size,
  sizeOf,
} from '../../shared/pictures.ts';
import { atomically, readBytes } from '../../shared/store.ts';
import { ImageModel } from './image-model.ts';
import { versionsOf } from './versions.ts';

const inputQuality = 95;
const half = 2;

type Wanted = {
  /** The picture, a JPEG of the given size. */
  readonly input: string;
  readonly size: Size;
  /**
   * What the model is asked, for a picture that shows this part of the input.
   * It reaches beyond the input where grey is added.
   */
  readonly prompt: (shown: Box) => string;
};

const isPadded = (size: Size, frame: Size): boolean =>
  frame.width !== size.width || frame.height !== size.height;

/**
 * Whether a frame read from a version is the picture's, within one of the
 * version's own pixels.
 */
const isPictureWithin = (size: Size, frame: Size, pixel: number): boolean =>
  Math.abs(frame.width - size.width) <= pixel &&
  Math.abs(frame.height - size.height) <= pixel;

/** The versions the image model makes, at the size of its frame. */
const edited = Effect.fn('edited')(function* <R>(
  { input, size, prompt }: Wanted,
  versions: number,
  keep: (version: Uint8Array) => Effect.Effect<void, StoreFailed, R>,
) {
  const image = yield* ImageModel;
  const frame = image.frameOf(size);
  if (!isPadded(size, frame)) {
    return yield* image.edit(
      {
        picture: new Uint8Array(yield* readBytes(input)),
        prompt: prompt(wholePicture),
        size,
        versions,
      },
      keep,
    );
  }
  return yield* image.edit(
    {
      picture: new Uint8Array(
        yield* rendered(input, { frame, quality: inputQuality }),
      ),
      prompt: prompt({
        left: frame.left / size.width,
        top: frame.top / size.height,
        right: (frame.left + frame.width) / size.width,
        bottom: (frame.top + frame.height) / size.height,
      }),
      size: { width: frame.width, height: frame.height },
      versions,
    },
    keep,
  );
});

/**
 * The frame a version was made in around a picture of the given size: the
 * version's shape, scaled to just cover the picture. It is read from the
 * version, since an earlier command may have saved it with another image model.
 * `scale` is how many of the picture's pixels one of the version's spans.
 */
const frameOfVersion = (size: Size, made: Size) => {
  const scale = Math.max(size.width / made.width, size.height / made.height);
  const width = Math.round(made.width * scale);
  const height = Math.round(made.height * scale);
  const frame: Frame = {
    left: Math.ceil((size.width - width) / half),
    top: Math.ceil((size.height - height) / half),
    width,
    height,
  };
  return { frame, scale };
};

/** Cuts a version back to the picture, unless it is already. */
const cutBack = Effect.fn('cutBack')(function* (version: string, size: Size) {
  const { frame, scale } = frameOfVersion(size, yield* sizeOf(version));
  if (isPictureWithin(size, frame, scale)) {
    return;
  }
  yield* atomically(version, (draft) =>
    cutOut(version, draft, {
      size: frame,
      frame: { left: -frame.left, top: -frame.top, ...size },
    }),
  );
});

/**
 * The numbers of an attempt's versions of a picture, made by the image model
 * unless they are there, each of the picture's size. One wider or taller than
 * the model makes gets plain grey beside it, as a crop beyond the photo does,
 * and its versions lose that part again, so that all of the picture is edited
 * and nothing more is kept. They are saved as the model made them before they
 * are cut, since they were paid for.
 */
export const pictureVersions = Effect.fn('pictureVersions')(function* (
  files: Parameters<typeof versionsOf>[0],
  attempt: Parameters<typeof versionsOf>[1],
  wanted: Wanted,
) {
  const numbers = yield* versionsOf(files, attempt, (count, keep) =>
    edited(wanted, count, keep),
  );
  yield* Effect.forEach(numbers, (number) =>
    cutBack(files.version(number), wanted.size),
  );
  return numbers;
});
