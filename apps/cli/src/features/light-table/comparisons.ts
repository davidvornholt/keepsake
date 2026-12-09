import { Effect, Option } from 'effect';
import {
  comparedEdit,
  inLabelOrder,
  inLabels,
  labels,
  type ReadComparison,
  readComparison,
} from '../../shared/edit-comparisons.ts';
import { comparisonResults } from '../../shared/edit-results.ts';
import type { ComparisonView } from './contract.ts';
import { type Gallery, pictureOf, saveLooks } from './pictures.ts';
import type { Shoots } from './shoots.ts';

/** How many photos are looked at together, each with all its edits. */
const photosAtOnce = 2;

type Galleries = ReadonlyMap<string, Gallery>;

/** A shoot's edit of a photo, under its label. */
const editView = Effect.fn('editView')(function* (
  gallery: Gallery,
  photo: string,
  label: string,
  isDone: boolean,
) {
  const edit = yield* comparedEdit(gallery.open, photo);
  if (Option.isNone(edit)) {
    return [];
  }
  const { record, kind } = edit.value;
  return [
    {
      label,
      picture: yield* pictureOf(gallery, photo, kind),
      shoot: isDone ? gallery.open.shoot.name : null,
      model: isDone ? record.model : null,
    },
  ];
});

/** A photo with the camera's crop, which all shoots share, and the edits. */
const photoView = Effect.fn('photoView')(function* (
  { id, shoots }: ReadComparison,
  galleries: Galleries,
  photo: string,
  isDone: boolean,
) {
  const camera = galleries.get(shoots[0] ?? '');
  if (camera === undefined) {
    return [];
  }
  const edits = yield* Effect.forEach(
    inLabelOrder(id, photo, shoots),
    (shoot, at) => {
      const gallery = galleries.get(shoot);
      return gallery === undefined
        ? Effect.succeed([])
        : editView(gallery, photo, labels[at] ?? '', isDone);
    },
  );
  return [
    {
      photo,
      camera: yield* pictureOf(camera, photo, 'input'),
      edits: edits.flat(),
    },
  ];
});

/** The comparison as the page shows it, blind until every photo is answered. */
export const comparisonView = Effect.fn('comparisonView')(function* (
  shoots: Shoots,
  id: string,
) {
  const comparison = yield* readComparison(id);
  const galleries: Galleries = new Map(
    yield* Effect.forEach(comparison.shoots, (shoot) =>
      Effect.map(
        shoots.galleryOf(shoot),
        (gallery) => [shoot, gallery] as const,
      ),
    ),
  );
  const answered = new Set(comparison.answers.map(({ photo }) => photo));
  const isDone = comparison.photos.every((photo) => answered.has(photo));
  const photos = yield* Effect.forEach(
    comparison.photos,
    (photo) => photoView(comparison, galleries, photo, isDone),
    { concurrency: photosAtOnce },
  );
  yield* Effect.forEach(galleries.values(), saveLooks, { discard: true });
  return {
    id,
    photos: photos.flat(),
    answers: comparison.answers.map((answer) => inLabels(comparison, answer)),
    results: isDone ? yield* comparisonResults(comparison) : null,
  } satisfies ComparisonView;
});
