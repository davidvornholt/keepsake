import { Effect, Schema } from 'effect';
import { rendered } from '../../../shared/pictures.ts';
import { asking } from '../../../shared/vision.ts';
import { listed } from '../removals.ts';

const pictureSide = 1024;

/** Why a wish to change people isn't carried out. */
export const keptPeople =
  'It would change people, and keepsake keeps them as the photo shows them, apart from their light';

/** What no edit can do, for a model that reads what the user wants. */
export const peopleStay =
  'Whatever the retoucher does, the people in the photo are put back afterwards as the photo shows them, and only their light follows the edit. So nobody can be made sharper or brought into focus, and nobody’s face, expression, gaze, skin, hair, body, pose or clothes can change. It is possible to make people brighter, darker, warmer or cooler, to change everything around them, and to take away a whole person, something they hold or wear, or something on their clothes, such as a logo or a stain, but nothing that is on a face, such as glasses or a sticker.';

/** How to name a part of a wish that isn't possible. */
export const notPossibleItem =
  'What they want and can’t have, as a short instruction in their words that says whom it is about';

const role =
  'You read what someone wants to be done with their photo, before a retoucher gets it, and find what of it isn’t possible.';

const Answer = Schema.Struct({
  notPossible: Schema.Array(
    Schema.String.annotate({ description: notPossibleItem }),
  ),
});

/** What of a wish can't be done. */
export const NotPossible = Schema.Array(Schema.String);

const question = (wish: string, known: ReadonlyArray<string>): string =>
  `Whoever took this photo wants this: “${wish}”

${peopleStay}

List each part of what they want that isn’t possible because of that, and nothing else. Where they want something for the whole photo that is possible only around the people, such as more sharpness, list it for the people alone. Animals, statues and pictures of people aren’t people here. The list is empty when all of it is possible.${
    known.length === 0
      ? ''
      : `\n\nIt is known already that the following stays, so don’t list it:\n${listed(known)}`
  }`;

/**
 * Finds what of a wish can't be done, since people come back from the photo,
 * and answers with that after what was known of it.
 */
export const findNotPossible = Effect.fn('findNotPossible')(function* (
  file: string,
  wish: string,
  {
    known,
    onFaces,
  }: {
    /** What is known already to be not possible. */
    readonly known: ReadonlyArray<string>;
    /** What stays although it was to be removed. */
    readonly onFaces: ReadonlyArray<string>;
  },
) {
  return asking(
    {
      role,
      name: 'not-possible',
      schema: Answer,
      pieces: [
        yield* rendered(file, { longSide: pictureSide }),
        question(wish, [...onFaces, ...known]),
      ],
    },
    ({ notPossible }) => [...known, ...notPossible],
  );
});
