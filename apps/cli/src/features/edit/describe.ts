import { createHash } from 'node:crypto';
import { Effect } from 'effect';
import { Description, whatToDescribe } from '../../shared/describing.ts';
import type { Box, Shoot } from '../../shared/domain.ts';
import type { EditFiles } from '../../shared/edit-files.ts';
import { rendered } from '../../shared/pictures.ts';
import { readBytes } from '../../shared/store.ts';
import { answered, asking } from '../../shared/vision.ts';
import { edgesBeyond } from './beyond.ts';
import { withoutRemoved } from './removals.ts';

const pictureSide = 1024;

const role =
  'You describe photos for someone who edits them without having seen them, so say only what each one really shows.';

/**
 * Says what a photo shows once it is framed, unless it has said so before. What
 * the frame leaves out, or what is removed, isn't mentioned, or the image model
 * would bring it back.
 */
export const descriptionOf = Effect.fn('descriptionOf')(function* (
  shoot: Shoot,
  files: Pick<EditFiles, 'description' | 'input'>,
  frame: Box,
  removed: ReadonlyArray<string>,
) {
  const about = shoot.about === null ? '' : `The shoot: ${shoot.about}. `;
  const edges = edgesBeyond(frame);
  const beyond =
    edges === null
      ? ''
      : ` The plain grey area at the ${edges} is not part of it. The finished photo will show there what is cut off now, so mention neither the grey area nor that anything is cut off at it.`;
  const question = Effect.map(
    rendered(files.input, { longSide: pictureSide }),
    (picture) =>
      asking(
        {
          role,
          name: 'description',
          schema: Description,
          pieces: [
            `${about}Here is one photo.${beyond}`,
            picture,
            ...withoutRemoved(removed),
            `Describe ${whatToDescribe}`,
          ],
        },
        (answer) => answer,
      ),
  );
  const { description } = yield* answered(
    Description,
    files.description,
    question,
  );
  return description;
});

/**
 * Says what a finished picture shows, apart from what is removed from it. Each
 * picture is described once for what it leaves out.
 */
export const shownIn = Effect.fn('shownIn')(function* (
  shoot: Shoot,
  files: Pick<EditFiles, 'shown'>,
  { file, frame }: { readonly file: string; readonly frame: Box },
  removed: ReadonlyArray<string>,
) {
  const key = createHash('sha256')
    .update(yield* readBytes(file))
    .update(JSON.stringify({ frame, removed }))
    .digest('hex');
  return yield* descriptionOf(
    shoot,
    { input: file, description: files.shown(key) },
    frame,
    removed,
  );
});
