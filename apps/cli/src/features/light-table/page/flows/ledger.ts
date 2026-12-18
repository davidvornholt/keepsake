import type { CarryingOut, Mark, PhotoView } from '../../contract.ts';
import { limitFor } from '../../headroom.ts';
import { newsOf } from '../../news-of.ts';
import { type Index, isChosen } from '../data/derive.ts';

// The changes keepsake is to carry out, as a list to go over before they are
// handed over, and to follow afterwards; and what handing over costs, with
// the order of the chosen photos' edits.

export type Line = {
  readonly mark: Mark;
  readonly photo: PhotoView;
  /** Whether acting on it means one more photo to edit, which costs money. */
  readonly costs: boolean;
};

export type Editor = Index['shoot']['editors'][number];

export type Ledger = {
  readonly editor: Editor | null;
  readonly blocked: boolean;
  /** Not handed over yet, in the order of the shoot. */
  readonly open: ReadonlyArray<Line>;
  /** Handed over, and not answered yet. */
  readonly waiting: ReadonlyArray<Line>;
  /** The photos with something new to look at. */
  readonly news: number;
  /**
   * Whether handing over orders the album too: the chosen photos are edited
   * and published. So it is while photos are chosen and that wasn't asked for.
   */
  readonly ordersAlbum: boolean;
  /** Whether there is no album yet, so that ordering makes one. */
  readonly isFirst: boolean;
  /** How many photos are chosen and not in the album yet. */
  readonly picked: number;
  /** How many of them are edited for the first time when the album is ordered. */
  readonly firstEdits: number;
  /** The photos edited when everything is handed over, and about what they cost. */
  readonly edits: number;
  readonly dollars: number;
  /** The most the owner agrees to pay for them, which leaves room for surprises. */
  readonly limit: number;
};

const none: ReadonlySet<string> = new Set();

const isPicked = (photo: PhotoView | null | undefined): boolean =>
  photo?.standing.kind === 'picked';

/** Whether a photo is chosen and waits for its first edit. */
const awaitsEdit = (photo: PhotoView | null | undefined): boolean =>
  isPicked(photo) && photo?.edit === null;

/** Whether a change means one more photo to edit. */
const costsOf = ({ photo }: Omit<Line, 'costs'>): boolean =>
  // A wish for a photo that isn't edited yet is part of its first edit.
  !awaitsEdit(photo);

/** The photos that wait for their first edit: the chosen ones, once the album is ordered. */
const toEditOf = (
  { shoot }: Index,
  ordersAlbum: boolean,
): ReadonlySet<string> =>
  new Set(
    ordersAlbum ? shoot.photos.filter(awaitsEdit).map(({ id }) => id) : [],
  );

/**
 * Whether a wish for the first edit of a photo waits for the photo to be
 * ordered: it is done with the photo's edit, which only an order pays for.
 */
const awaitsOrder = (
  { shoot }: Index,
  ordersAlbum: boolean,
  { mark, photo }: Omit<Line, 'costs'>,
): boolean =>
  mark.handedOverAt === null &&
  awaitsEdit(photo) &&
  !ordersAlbum &&
  !(shoot.ordered?.photos.includes(photo.id) ?? false);

const linesOf = (index: Index, ordersAlbum: boolean): ReadonlyArray<Line> => {
  const { shoot, byId, numberOf } = index;
  return shoot.marks
    .filter((mark) => mark.answer === null)
    .flatMap((mark): ReadonlyArray<Line> => {
      const photo = byId.get(mark.photo);
      // A photo that went out of the album is edited no more.
      if (photo === undefined || !isChosen(photo)) {
        return [];
      }
      const line = { mark, photo };
      return awaitsOrder(index, ordersAlbum, line)
        ? []
        : [{ ...line, costs: costsOf(line) }];
    })
    .toSorted(
      (left, right) =>
        (numberOf.get(left.photo.id) ?? 0) -
          (numberOf.get(right.photo.id) ?? 0) ||
        left.mark.madeAt.localeCompare(right.mark.madeAt),
    );
};

/**
 * Sorts the marks of a shoot. The marks in `held` count as not handed over,
 * for as long as the page shows them going.
 */
export const ledgerOf = (
  index: Index,
  held: ReadonlySet<string> = none,
  editor: Editor | null = index.shoot.editors[0] ?? null,
): Ledger => {
  const { shoot } = index;
  const picked = shoot.photos.filter(isPicked).length;
  const ordersAlbum = picked > 0 && shoot.ordered === null;
  const lines = linesOf(index, ordersAlbum);
  const isOpen = ({ mark }: Line) =>
    mark.handedOverAt === null || held.has(mark.id);
  const open = lines.filter(isOpen);
  const toEdit = toEditOf(index, ordersAlbum);
  const firstEdits = shoot.photos.filter(
    (photo) => awaitsEdit(photo) && toEdit.has(photo.id),
  ).length;
  // The marks that have a photo edited again, beside the first edits.
  const changes = open.filter(
    ({ photo, costs }) => costs && !toEdit.has(photo.id),
  ).length;
  const edits = toEdit.size + changes;
  return {
    open,
    waiting: lines.filter((line) => !isOpen(line)),
    news: newsOf(shoot.marks, shoot.added, shoot.carrying).length,
    ordersAlbum,
    isFirst: !index.hasAlbum,
    picked,
    firstEdits,
    edits,
    editor,
    blocked: edits > 0 && editor === null,
    dollars: edits * (editor?.perEdit ?? 0),
    limit: editor === null ? 0 : limitOf(editor, edits),
  };
};

/** How long after the first mark the pencil gets to each one, in milliseconds. */
export const staggerOf = (
  marks: number,
  whole: number,
  most: number,
): number => (marks <= 1 ? 0 : Math.min(most, whole / (marks - 1)));

/** How what was handed over is carried out, as the page shows it. */
export type CarryingState =
  /** keepsake works on it, or is about to. */
  | { readonly is: 'at-work' }
  /** It can't go on without the owner. */
  | {
      readonly is: 'stopped';
      readonly stopped: NonNullable<CarryingOut['stopped']>;
    }
  /** Nothing is handed over. */
  | { readonly is: 'idle' };

/** What finishing so many photos may cost at most, as the owner agrees to it. */
export const limitOf = (
  dollars: Pick<Editor, 'perEdit' | 'hold'>,
  photos: number,
): number => limitFor(photos * dollars.perEdit, dollars);

/**
 * How what was handed over goes. `since` is when the last of it was handed
 * over, or null when nothing waits.
 */
export const carryingStateOf = (
  carrying: CarryingOut,
  since: string | null,
): CarryingState => {
  const { stopped } = carrying;
  if (stopped !== null) {
    return { is: 'stopped', stopped };
  }
  return since === null && carrying.since === null
    ? { is: 'idle' }
    : { is: 'at-work' };
};

/** When the last of what waits was handed over. */
export const handedOverSince = (
  { ordered }: Index['shoot'],
  waiting: ReadonlyArray<Line>,
): string | null => {
  const times = [
    ...waiting.flatMap(({ mark }) => mark.handedOverAt ?? []),
    ...(ordered === null ? [] : [ordered.at]),
  ];
  return times.toSorted().at(-1) ?? null;
};
