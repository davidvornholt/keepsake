import type { ComparisonView, EditAnswer, Picture } from '../../contract.ts';

// Which photo comes next, and what an answer about one says.

/**
 * The first photo after `from` that isn't answered, else the first one
 * before it, else the number of photos, which stands for being done.
 */
export const nextOpen = (
  photos: ReadonlyArray<{ readonly photo: string }>,
  answers: ReadonlyMap<string, EditAnswer>,
  from: number,
): number => {
  const open = (at: number) => {
    const photo = photos[at];
    return photo !== undefined && !answers.has(photo.photo);
  };
  const after = photos.findIndex((_, at) => at > from && open(at));
  if (after !== -1) {
    return after;
  }
  const before = photos.findIndex((_, at) => open(at));
  return before === -1 ? photos.length : before;
};

/** The answer, with the best edit among those that would be kept. */
export const answerOf = (
  photo: string,
  kept: ReadonlySet<string>,
  best: string | null,
): EditAnswer => ({
  photo,
  kept: [...new Set(best === null ? kept : [...kept, best])].toSorted(),
  best,
});

/** What is shown large: the camera's crop, or the edit with this label. */
export type Shown = 'camera' | string;

/** The next picture to show large, round from the last one to the first. */
export const turned = (
  order: ReadonlyArray<Shown>,
  shown: Shown,
  by: -1 | 1,
): Shown => {
  const at = order.indexOf(shown);
  return order.at((at + by) % order.length) ?? shown;
};

type Photo = ComparisonView['photos'][number];

export type One = {
  readonly shown: Shown;
  readonly name: string;
  readonly short: string;
  readonly picture: Picture;
  /** The model that made it, once every photo is answered. */
  readonly model: string | null;
};

export const cameraName = 'The camera’s crop';

/** The pictures of the photo, the camera's first. */
export const picturesOf = (photo: Photo): ReadonlyArray<One> => [
  {
    shown: 'camera',
    name: cameraName,
    short: 'Camera',
    picture: photo.camera,
    model: null,
  },
  ...photo.edits.map(({ label, picture, model }) => ({
    shown: label,
    name: `Edit ${label}`,
    short: label,
    picture,
    model,
  })),
];

type Size = { readonly width: number; readonly height: number };

/** The size all pictures of a photo are shown in: that of the largest. */
export const sizeOf = (pictures: ReadonlyArray<One>): Size =>
  pictures.reduce<Size>(
    (largest, { picture }) =>
      picture.width > largest.width ? picture : largest,
    { width: 1, height: 1 },
  );
