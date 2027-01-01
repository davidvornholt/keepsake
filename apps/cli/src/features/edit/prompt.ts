import type { Box, Photo, Pick, Shoot } from '../../shared/domain.ts';
import { edgesBeyond } from './beyond.ts';
import { keepingFirst, listed } from './removals.ts';

/** A text that ends like a sentence. */
export const sentence = (text: string): string => {
  const trimmed = text.trim();
  return trimmed === '' || trimmed.endsWith('.') ? trimmed : `${trimmed}.`;
};

/**
 * What the image model is asked about the grey where a picture shows more
 * than the photo, as a crop beyond the photo does.
 */
export const continuing = (shown: Box): string => {
  const edges = edgesBeyond(shown);
  return edges === null
    ? ''
    : `\n\nThe plain grey area at the ${edges} is not part of the photo. Fill all of it by continuing the scene as it would have looked there, and complete what the edge of the photo cuts off. Nothing may show where the photo ended. Add no people, no further animals, no text, and nothing else there that draws attention.`;
};

type Wanted = {
  readonly shoot: Shoot;
  readonly photo: Photo;
  readonly pick: Pick;
  /** What the picture shows of the photo. */
  readonly crop: Box;
  /** What isn't to be in the finished photo. */
  readonly removed: ReadonlyArray<string>;
  /** What the user wants to be done. */
  readonly wish: string | null;
  /** What of that can't be done. */
  readonly notPossible: ReadonlyArray<string>;
  /** What was wrong with an earlier attempt. */
  readonly problems: string | null;
  /** Whether the image model's edits are timid unless it is told otherwise. */
  readonly timid: boolean;
};

// Without it, Nano Banana's edits were faithful but often too cautious to be
// the owner's favourite; GPT-Image is bold on its own.
const bold =
  ' Be confident: grade it as a skilled photographer would for a large print, with rich, natural colour, deep shadows and clean highlights, clear local contrast, and light that shapes the subject and draws the eye to it. The improvement should be obvious at a glance, not timid.';

const removing = (removed: ReadonlyArray<string>): string =>
  removed.length === 0
    ? ''
    : `

Remove all of the following, each with its shadow and reflection, and continue what is behind it as it would look there, without a trace, a blur or a gap. Put nothing else in its place:
${listed(removed)}
${keepingFirst} Should the list name any of that, leave it as it is, unless I ask below for it to be removed.`;

const leavingOut = (notPossible: ReadonlyArray<string>): string =>
  notPossible.length === 0
    ? ''
    : ` Do all of it except the following, where the people stay as they are:\n${listed(notPossible)}`;

/** What the image model is asked to do with a photo. */
export const editPrompt = ({
  shoot,
  photo,
  pick,
  crop,
  removed,
  wish,
  notPossible,
  problems,
  timid,
}: Wanted): string => {
  const origin = [
    shoot.about === null ? '' : ` from ${shoot.about}`,
    photo.camera === null ? '' : `, taken with a ${photo.camera}`,
  ].join('');
  const wanted =
    wish === null
      ? ''
      : `\n\nAbove all, this is what I want: ${sentence(wish)}${leavingOut(notPossible)}`;
  const avoid =
    problems === null
      ? ''
      : `\n\nAn earlier attempt had these problems. Avoid them: ${sentence(problems)}`;
  return `This is a personal photograph${origin}. ${sentence(pick.description)} Make it a beautiful photograph I would want to print and hang on the wall.${timid ? bold : ''}

You may freely improve light, colour, contrast, sky, sharpness and detail; invent fine detail; fix soft focus, blur and noise; calm or tidy distracting parts of the background; straighten. Keep the framing. Foliage, grass, water and other natural textures stay as fine and irregular as they are, without hard outlines or a repeated pattern.${continuing(crop)}${removing(removed)}${wanted}

Keep it recognisably the same moment: the same subject in the same pose, in the same place, at the same time of day and in the same weather. Distracting parts may become softer, calmer and more pleasing, but the background stays what it is: don't open up a sky, water or a view where the photo shows none, and don't replace trees, walls, rocks or buildings with something else. Every ${removed.length === 0 ? '' : 'other '}person keeps exactly the same face, body, hair and clothes and stays exactly where they are in the frame, and every ${removed.length === 0 ? '' : 'other '}text and sign keeps the same words.

No added sun rays, no fantasy light, no stylisation. It should look like an exceptional photograph, not a painting or a render.${avoid}`;
};
