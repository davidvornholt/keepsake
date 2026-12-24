import { Effect, Schema } from 'effect';
import { Box, PublishedPhoto, Removed } from '../../shared/domain.ts';
import { defaultImageModel } from '../../shared/models.ts';
import { gptImage } from './editors.ts';

const ImageModel = Schema.Literals([defaultImageModel, gptImage]);

/** What came of a mark. */
export const Answer = Schema.Struct({
  outcome: Schema.Literals(['done', 'not-done']),
  note: Schema.String,
  at: Schema.String,
});

/**
 * How the owner wants a photo to change, as it is saved: what keepsake acts
 * on once it is handed over, by editing the photo again, or for the first
 * time when it is only chosen. A photo has at most one mark that isn't
 * handed over.
 */
export const SavedMark = Schema.Struct({
  id: Schema.String,
  photo: Schema.String,
  note: Schema.String,
  /** What the change is about, in fractions of the finished photo. */
  boxes: Schema.Array(Box),
  madeAt: Schema.String,
  answer: Schema.NullOr(Answer),
  /** When the owner looked at what came of it. */
  seenAt: Schema.NullOr(Schema.String),
});
export type SavedMark = typeof SavedMark.Type;

/** A mark, with when it was handed over, which only a hand-over says. */
export const Mark = Schema.Struct({
  ...SavedMark.fields,
  handedOverAt: Schema.NullOr(Schema.String),
});
export type Mark = typeof Mark.Type;

/** What the page sends to make a mark: PUT /api/shoots/<shoot>/marks */
export const NewMark = Schema.Struct({
  photo: Schema.String,
  note: Schema.String,
  boxes: Schema.Array(Box),
});
export type NewMark = typeof NewMark.Type;

/**
 * Whether the owner wants a photo in the album, or chosen for it while it
 * has no edit, or out of it. That costs nothing, so the page does it at once.
 */
const Wants = Schema.Literals(['in', 'out']);

/**
 * What the page sends to put a photo in or take one out: POST
 * /api/shoots/<shoot>/choices. With `instead`, the photo comes in in the
 * place of that one, which goes out.
 */
export const NewChoice = Schema.Struct({
  photo: Schema.String,
  wants: Wants,
  /** Why the photo goes out, or why `instead` does. */
  because: Schema.NullOr(Schema.String),
  instead: Schema.NullOr(Schema.String),
});
export type NewChoice = typeof NewChoice.Type;

/**
 * A photo the owner wants in or out that isn't yet, because a command was
 * changing the choice or editing the photo then. Done as soon as it can be.
 */
/** Where a photo stood before it came in for another. */
export const Before = Schema.Struct({
  removed: Schema.Array(Removed),
  picked: Schema.Boolean,
  published: Schema.NullOr(PublishedPhoto),
  /** Whether it was in the album then, which the swap leaves it in. */
  inAlbum: Schema.Boolean,
});
export type Before = typeof Before.Type;

export const Choice = Schema.Struct({
  /** The same for both photos of a swap. */
  action: Schema.String,
  photo: Schema.String,
  wants: Wants,
  /** Why it goes out. */
  because: Schema.NullOr(Schema.String),
  madeAt: Schema.String,
  /** Why it couldn't be done. It stays undone until the owner chooses again. */
  failed: Schema.NullOr(Schema.String),
  /**
   * Where the photo that comes in for another stood, noted before anything
   * of the swap is done, so it goes back there should the other stay.
   */
  before: Schema.optionalKey(Before),
});
export type Choice = typeof Choice.Type;

/** What the page sends to label a photo: PUT /api/shoots/<shoot>/labels */
export const NewLabels = Schema.Struct({
  photo: Schema.String,
  labels: Schema.Array(Schema.String),
});
export type NewLabels = typeof NewLabels.Type;

/** What the page sends when the owner likes a photo of the album most: PUT /api/shoots/<shoot>/favorites */
export const Favorite = Schema.Struct({
  photo: Schema.String,
  favorite: Schema.Boolean,
});
export type Favorite = typeof Favorite.Type;

/** What the page sends to hand everything over: POST /api/shoots/<shoot>/hand-over */
export const HandOver = Schema.Struct({
  /** Null when this hands over no new edits. */
  imageModel: Schema.NullOr(ImageModel),
  /** What the edits cost at most, as the owner was told. */
  dollars: Schema.Finite,
  /** The ids of the marks the owner looked over, all that aren't handed over. */
  marks: Schema.Array(Schema.String),
  /**
   * The chosen photos the owner ordered edited and put into an album, or null
   * when they ordered none.
   */
  album: Schema.NullOr(Schema.Array(Schema.String)),
});
export type HandOver = typeof HandOver.Type;

/**
 * What the owner handed over at once. It is saved in one go, so that whoever
 * reads it finds all of it or nothing.
 */
export const HandOverRecord = Schema.Struct({
  /** Hand-overs from before the choice always used Nano Banana 3. */
  imageModel: ImageModel.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(defaultImageModel)),
  ),
  /** Wishes for first edits that an earlier order pays for, on its model. */
  orderedWishes: Schema.optionalKey(
    Schema.Struct({
      handOver: Schema.String,
      imageModel: ImageModel,
      photos: Schema.Array(Schema.String),
    }),
  ),
  id: Schema.String,
  at: Schema.String,
  /** What the owner agreed to pay for it, which only its own edits spend. */
  dollars: Schema.Finite,
  marks: Schema.Array(Schema.String),
  album: Schema.NullOr(Schema.Array(Schema.String)),
  /** When none of the ordered photos waited to be put into the album any more. */
  fulfilledAt: Schema.NullOr(Schema.String),
  /**
   * The stops for want of money that the owner paid more for, noted with
   * `dollars` at once, so their word counts only once.
   */
  approved: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type HandOverRecord = typeof HandOverRecord.Type;

/**
 * What the page sends to go on with what stopped and waits for the owner:
 * POST /api/shoots/<shoot>/go-on. With more money when it ran out of it.
 */
export const GoOn = Schema.Struct({
  /** The stop the page showed, which the owner's word is about. */
  stop: Schema.String,
  /** What the owner agrees to pay on top, as they were told. */
  dollars: Schema.Finite,
});
export type GoOn = typeof GoOn.Type;

/**
 * What the page sends once the owner looked at what is new about a photo:
 * POST /api/shoots/<shoot>/seen. Only what it showed, by the keys of
 * `newsItemsOf`, so what came later stays new.
 */
export const Seen = Schema.Struct({ items: Schema.Array(Schema.String) });
export type Seen = typeof Seen.Type;

/** What the page sends to make an album of a folder: POST /api/shoots */
export const NewShoot = Schema.Struct({
  /** The path of one of the folders it was told of. */
  folder: Schema.String,
  /** The album's name: "Lisbon" */
  title: Schema.String,
  /** Where and when, for the models: "Lisbon, May 2026" */
  about: Schema.String,
  /** Where the photos were taken, if the camera's clock was set elsewhere. */
  timeZone: Schema.NullOr(Schema.String),
  /** How many photos the album has at most. */
  maximum: Schema.NullOr(Schema.Int),
});
export type NewShoot = typeof NewShoot.Type;
