import { Effect, Option, Schema } from 'effect';
import { wholePicture } from '../../shared/boxes.ts';
import { developed } from '../../shared/develop.ts';
import {
  Box,
  Crop,
  Outline,
  Person,
  type Photo,
  Removal,
  Sign,
} from '../../shared/domain.ts';
import type { EditFiles } from '../../shared/edit-files.ts';
import {
  type Frame,
  renderExactly,
  type Size,
  sizeOf,
} from '../../shared/pictures.ts';
import { isOnFace } from '../../shared/removed.ts';
import { askReviewer } from '../../shared/review-vision.ts';
import {
  atomically,
  exists,
  type OpenShoot,
  readJson,
  writeBytes,
  writeJson,
} from '../../shared/store.ts';
import { answered } from '../../shared/vision.ts';
import { findSmallAnimals } from './animals/find-animals.ts';
import { chooseCrop } from './crop.ts';
import { descriptionOf } from './describe.ts';
import { type CameraData, copyCameraData } from './finish.ts';
import { exactFrame, outputSize, within } from './geometry.ts';
import { ImageModel } from './image-model.ts';
import type { Originals } from './keep-originals.ts';
import { findBystanders } from './people/find-bystanders.ts';
import { findPeople } from './people/find-people.ts';
import { findNotPossible, NotPossible } from './people/not-possible.ts';
import { findRemovals } from './removals.ts';
import { findSigns } from './signs/find-signs.ts';
import { findTextures } from './textures/find-textures.ts';

export const cameraQuality = 95;
const inputQuality = 95;

/** A photo with everything needed to prepare its edit. */
export type ToPrepare = {
  readonly open: OpenShoot;
  readonly photo: Photo;
  readonly files: EditFiles;
  readonly camera: CameraData;
  /** What the photo shows, for framing it. */
  readonly description: string;
  /** What the user wants to be done with it. */
  readonly wish: string | null;
  /** What of that is known already to be not possible. */
  readonly notPossible: ReadonlyArray<string>;
};

/** What is known about a photo before the image model gets it. */
export type Prepared = {
  readonly crop: Crop;
  readonly size: Size;
  readonly removed: ReadonlyArray<Removal>;
  /** What was to be removed and stays, since it is on someone's face. */
  readonly onFaces: ReadonlyArray<string>;
  /** What else of the wish can't be done, since people stay as they are. */
  readonly peopleStay: ReadonlyArray<string>;
  /** What the finished photo shows. */
  readonly description: string;
  readonly originals: Originals;
};

/** All that is wanted and that no version can show. */
export const notPossibleIn = ({
  onFaces,
  peopleStay,
}: Pick<Prepared, 'onFaces' | 'peopleStay'>): ReadonlyArray<string> => [
  ...onFaces,
  ...peopleStay,
];

/** What was found out before, or else what is found out now. */
export const remembered = <S extends Schema.Constraint, E, R>(
  schema: S,
  file: string,
  find: Effect.Effect<S['Type'], E, R>,
) =>
  Effect.gen(function* () {
    const before = yield* readJson(schema, file);
    if (Option.isSome(before)) {
      return before.value;
    }
    const found = yield* find;
    yield* writeJson(schema, file, found);
    return found;
  });

const cameraPicture = Effect.fn('cameraPicture')(function* (job: ToPrepare) {
  const { files, open, photo, camera } = job;
  if (!(yield* exists(files.camera))) {
    const bytes = yield* developed(open.shoot, photo, {
      quality: cameraQuality,
    });
    yield* atomically(files.camera, (draft) =>
      Effect.andThen(writeBytes(draft, bytes), copyCameraData(camera, draft)),
    );
  }
});

/**
 * Writes the picture that is edited, unless it is there. One that was made for
 * an image model with other sizes is written anew.
 */
export const writeInput = Effect.fn('writeInput')(function* (
  source: string,
  input: string,
  { frame, size }: { readonly frame: Frame; readonly size: Size },
) {
  if (yield* exists(input)) {
    const { width, height } = yield* sizeOf(input);
    if (width === size.width && height === size.height) {
      return;
    }
  }
  yield* atomically(input, (draft) =>
    renderExactly(source, draft, { frame, size, quality: inputQuality }),
  );
});

const imageInput = Effect.fn('imageInput')(function* (
  files: EditFiles,
  crop: Crop,
) {
  const camera = yield* sizeOf(files.camera);
  const { sizes } = yield* ImageModel;
  const size = outputSize(crop.box, camera, sizes);
  const frame = exactFrame(crop.box, camera, size);
  yield* writeInput(files.camera, files.input, { frame, size });
  return size;
});

/**
 * The people and signs that are in a photo to stay, and the animals too small
 * for the image model to draw, which come back like people far away.
 */
export const peopleAndSigns = Effect.fn('peopleAndSigns')(function* (
  files: EditFiles,
  /** What the picture shows of the photo. */
  crop: Box,
  {
    removed,
    wish,
  }: { readonly removed: ReadonlyArray<string> } & Pick<ToPrepare, 'wish'>,
) {
  const people = yield* answered(
    Schema.Array(Person),
    files.people,
    findPeople(files.input, within(wholePicture, crop), removed),
  );
  const bystanders = yield* answered(
    Schema.Array(Box),
    files.bystanders,
    findBystanders(files.input, people, removed, wish),
  );
  const animals = yield* answered(
    Schema.Array(Box),
    files.animals,
    findSmallAnimals(files.input, removed, wish),
  );
  const signs = yield* answered(
    Schema.Array(Sign),
    files.signs,
    findSigns(files.input, removed),
  );
  return {
    hasPeople: people.length + bystanders.length > 0,
    kept: { people, bystanders: [...bystanders, ...animals], signs },
  };
});

const originalsOf = Effect.fn('originalsOf')(function* (
  { files, wish }: ToPrepare,
  crop: Crop,
  removals: ReadonlyArray<Removal>,
) {
  const removed = removals.map(({ what }) => what);
  const { kept, hasPeople } = yield* peopleAndSigns(files, crop.box, {
    removed,
    wish,
  });
  const textures = yield* answered(
    Schema.Array(Outline),
    files.textures,
    findTextures(files.input, removed),
  );
  // A face always comes back, and with it what is on it.
  const stays = ({ box }: Removal) => isOnFace(kept.people, box);
  const gone = removals.filter((removal) => !stays(removal));
  return {
    hasPeople,
    removed: gone,
    onFaces: removals.filter(stays).map(({ what }) => what),
    originals: {
      ...kept,
      textures,
      gone: gone.map(({ box }) => box),
    } satisfies Originals,
  };
});

/** What of the wish can't be done, which is asked only where people are kept. */
const peopleStayIn = Effect.fn('peopleStayIn')(function* (
  { files, wish, notPossible: known }: ToPrepare,
  {
    hasPeople,
    onFaces,
  }: {
    readonly hasPeople: boolean;
    readonly onFaces: ReadonlyArray<string>;
  },
) {
  return wish === null || !hasPeople
    ? known
    : yield* answered(
        NotPossible,
        files.notPossible,
        findNotPossible(files.input, wish, { known, onFaces }),
      );
});

/** Frames a photo and finds out what is in it and what isn't to stay. */
export const prepared = Effect.fn('prepared')(function* (job: ToPrepare) {
  const { open, files, wish } = job;
  yield* cameraPicture(job);
  const crop = yield* remembered(
    Crop,
    files.crop,
    chooseCrop(open.shoot, files, job),
  );
  const size = yield* imageInput(files, crop);
  return yield* askReviewer(
    Effect.gen(function* () {
      const removals = yield* answered(
        Schema.Array(Removal),
        files.removals,
        findRemovals(files.input, crop.box, wish),
      );
      const found = yield* originalsOf(job, crop, removals);
      const { removed, onFaces, originals } = found;
      const peopleStay = yield* peopleStayIn(job, found);
      const description = yield* descriptionOf(
        open.shoot,
        files,
        crop.box,
        removed.map(({ what }) => what),
      );
      return {
        crop,
        size,
        removed,
        onFaces,
        peopleStay,
        description,
        originals,
      } satisfies Prepared;
    }),
  );
});
