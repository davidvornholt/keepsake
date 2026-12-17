// Writes the edit of a made-up photo.
import { join } from 'node:path';
import type { EditRecord } from '../../src/shared/domain.ts';
import { write } from './files.ts';
import type { MadeUp } from './moments.ts';
import { drawn } from './pictures.ts';
import type { Wanted } from './shoot.ts';

/** A moment to edit, with its number and the photo of it that is edited. */
type ToEdit = MadeUp & { readonly index: number; readonly id: string };

const size = { width: 720, height: 480 };
const readAt = '2026-05-09T12:00:00.000Z';

const whole = { left: 0, top: 0, right: 1, bottom: 1 };
const subject = { left: 0.3, top: 0.3, right: 0.7, bottom: 0.75 };

export const usualModel = {
  name: 'azure/gpt-image-2.5-sunburst',
  strength: 1.12,
};

const recordOf = (told: ToEdit, imageModel: string): EditRecord => ({
  photo: told.id,
  version: told.version ?? 'ai',
  model: imageModel,
  crop: {
    box: told.crop ?? whole,
    subject,
    reason: 'It leaves out the empty edge and gives the subject room.',
  },
  review:
    told.version === undefined
      ? 'The light is warmer, and everything is where it was.'
      : 'Both versions changed the trees, so this is the camera’s picture.',
  attempts: 2,
  removed: [],
});

/** Writes the edit of a photo, as `keepsake edit` would have left it. */
export const writeEdit = (root: string, told: ToEdit, wanted: Wanted) => {
  const { id } = told;
  const folder = join('edits', id);
  const { crop = whole, version, removed: gone = [], earlier = 0 } = told;
  const imageModel = wanted.imageModel ?? usualModel;
  const own = {
    seed: wanted.seed + told.index,
    part: crop,
    width: Math.round(size.width * (crop.right - crop.left)),
    height: Math.round(size.height * (crop.bottom - crop.top)),
  };
  const look = version === 'camera' ? 'camera' : 'edited';
  // What the image model drew, which the review didn't let pass.
  const tried =
    version === 'camera'
      ? [
          write(root, join(folder, 'attempt-1.json'), [1]),
          write(root, join(folder, 'attempt-1-review.json'), {
            good: [],
            notes: 'The trees changed.',
          }),
          write(
            root,
            join(folder, 'version-1.png'),
            drawn({ ...own, look: 'edited', strength: imageModel.strength }),
          ),
        ]
      : [];
  const replaced = Array.from({ length: earlier }, (_, index) =>
    write(
      root,
      join(folder, 'earlier', `${Date.parse(readAt) + index}.jpg`),
      drawn({ ...own, look: 'camera' }),
    ),
  );
  return Promise.all([
    write(root, join(folder, 'edit.json'), recordOf(told, imageModel.name)),
    write(root, join(folder, 'removals.json'), gone),
    write(root, join(folder, 'wish.json'), { wish: told.wish ?? '' }),
    write(root, join(folder, 'description.json'), {
      description: told.description,
    }),
    write(
      root,
      join(folder, `${id}.jpg`),
      drawn({ ...size, seed: own.seed, look: 'camera' }),
    ),
    write(
      root,
      join(folder, `${id}-keepsake.jpg`),
      drawn({ ...own, look, strength: imageModel.strength }),
    ),
    write(root, join(folder, 'input.jpeg'), drawn({ ...own, look: 'camera' })),
    ...tried,
    ...replaced,
  ]);
};
