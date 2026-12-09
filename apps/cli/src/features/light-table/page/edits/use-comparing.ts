import { useEffect, useState } from 'react';
import type { ComparisonView, EditAnswer } from '../../contract.ts';
import { saveEditAnswer } from '../data/api.ts';
import { prepare, urlOf } from '../data/pictures.ts';
import type { Keys } from '../ui/keys.ts';
import {
  answerOf,
  nextOpen,
  picturesOf,
  type Shown,
  turned,
} from './answering.ts';
import { draftOf, keepDraft } from './drafts.ts';
import { type Look, whole } from './zoom.ts';

// Where the owner is in the comparison, what is shown, and what each answer
// does.

type Photo = ComparisonView['photos'][number];

/** The pictures to go through: the camera's crop, then the edits. */
const orderOf = (photo: Photo | undefined): ReadonlyArray<Shown> => [
  'camera',
  ...(photo?.edits.map(({ label }) => label) ?? []),
];

export const useComparing = (
  view: ComparisonView,
  onAllAnswered: () => void,
) => {
  const { photos } = view;
  const [answers, setAnswers] = useState(
    () =>
      new Map<string, EditAnswer>(view.answers.map((one) => [one.photo, one])),
  );
  const [at, setAt] = useState(() => nextOpen(photos, answers, -1));
  const photo = photos[at];
  const keptOf = (index: number): ReadonlySet<string> => {
    const name = photos[index]?.photo ?? '';
    return draftOf(view.id, name) ?? new Set(answers.get(name)?.kept ?? []);
  };
  const [kept, setKept] = useState<ReadonlySet<string>>(() => keptOf(at));
  /** The picture shown full screen, or null while all lie side by side. */
  const [shown, setShown] = useState<Shown | null>(null);
  const [look, setLook] = useState<Look>(whole);
  const [isSaving, setIsSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const order = orderOf(photo);
  const given = answers.get(photo?.photo ?? '');
  const answered = photos.filter((one) => answers.has(one.photo)).length;
  /**
   * Where the next photo is: the one after, or past the last the first that
   * is open. That is this photo when no other is open, and the results,
   * the number of photos, when none is.
   */
  const ahead = at + 1 < photos.length ? at + 1 : nextOpen(photos, answers, at);

  /** Another photo, full screen still if it was, and seen whole. */
  const goTo = (index: number) => {
    setAt(index);
    setKept(keptOf(index));
    if (index >= photos.length) {
      setShown(null);
    }
    setLook(whole);
    setProblem(null);
    if (index === photos.length) {
      onAllAnswered();
    }
  };

  /**
   * Saves the answer about the photo. Side by side, the next open photo
   * follows; full screen, the owner stays to see what they marked.
   */
  const save = async (wanted: EditAnswer) => {
    if (photo === undefined || isSaving) {
      return;
    }
    setIsSaving(true);
    try {
      await saveEditAnswer(view.id, wanted);
      keepDraft(view.id, photo.photo, null);
      const known = new Map(answers).set(photo.photo, wanted);
      setAnswers(known);
      setProblem(null);
      if (shown === null) {
        goTo(nextOpen(photos, known, at));
      } else {
        setKept(new Set(wanted.kept));
      }
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : 'The answer wasn’t saved.',
      );
    } finally {
      setIsSaving(false);
    }
  };
  const saving = (wanted: EditAnswer) => {
    save(wanted).catch(() => setIsSaving(false));
  };

  return {
    photos,
    photo,
    at,
    answers,
    kept,
    shown,
    look,
    setLook,
    isSaving,
    problem,
    order,
    /** What was answered about the photo, if anything. */
    given,
    /** How many photos are answered. */
    answered,
    ahead,
    show: setShown,
    turn: (by: -1 | 1) =>
      setShown((now) => (now === null ? null : turned(order, now, by))),
    toggleKept: (label: string) => {
      // The answer being saved would put back what the marks were before.
      if (photo === undefined || isSaving) {
        return;
      }
      const next = new Set(kept);
      if (!next.delete(label)) {
        next.add(label);
      }
      // An answered photo is answered again at once, its best still kept.
      if (given !== undefined) {
        saving(answerOf(photo.photo, next, given.best));
        return;
      }
      setKept(next);
      keepDraft(view.id, photo.photo, next);
    },
    choose: (best: string | null) => {
      if (photo !== undefined) {
        saving(answerOf(photo.photo, kept, best));
      }
    },
    back: () => {
      if (at > 0 && !isSaving) {
        goTo(at - 1);
      }
    },
    forward: () => {
      if (!isSaving && photo !== undefined && ahead !== at) {
        goTo(ahead);
      }
    },
    /** To the results, once every photo is answered. */
    finish: () => {
      if (!isSaving && answered === photos.length) {
        goTo(photos.length);
      }
    },
  };
};

export type Comparing = ReturnType<typeof useComparing>;

/**
 * Whether the camera's crop is held in place of the edit shown, for as long
 * as the space bar is held down.
 */
export const useHeld = (): readonly [boolean, (isHeld: boolean) => void] => {
  const [isHeld, setIsHeld] = useState(false);
  useEffect(() => {
    const onKey = (isDown: boolean) => (event: KeyboardEvent) => {
      if (event.key !== ' ' || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      // It would press the button the keyboard is on, or scroll.
      event.preventDefault();
      setIsHeld(isDown);
    };
    const down = onKey(true);
    const up = onKey(false);
    const letGo = () => setIsHeld(false);
    globalThis.addEventListener('keydown', down);
    globalThis.addEventListener('keyup', up);
    globalThis.addEventListener('blur', letGo);
    return () => {
      globalThis.removeEventListener('keydown', down);
      globalThis.removeEventListener('keyup', up);
      globalThis.removeEventListener('blur', letGo);
    };
  }, []);
  return [isHeld, setIsHeld];
};

/**
 * Has the files of all pictures of the photo ready, so that full screen
 * shows each at every pixel it has from the moment it is turned to.
 */
export const useFiles = (photo: Photo | undefined): void => {
  const urls = (photo === undefined ? [] : picturesOf(photo))
    .map(({ picture }) => urlOf(picture, null))
    .join('\n');
  useEffect(() => {
    for (const url of urls.split('\n')) {
      if (url !== '') {
        prepare(url).catch(() => undefined);
      }
    }
  }, [urls]);
};

/** The key that shows the camera's crop, as the letters show the edits. */
export const cameraKey = '0';

/** What the keys do, side by side and full screen. */
export const keysOf = (
  comparing: Comparing,
  {
    onClose,
    onZoom,
    onHelp,
    isHeld,
  }: {
    readonly onClose: () => void;
    readonly onZoom: () => void;
    /** Shows or hides the list of keys. */
    readonly onHelp: () => void;
    /** Whether the camera's crop is held in place of the picture shown. */
    readonly isHeld: boolean;
  },
): Keys => {
  const { photo, shown } = comparing;
  if (photo === undefined) {
    return [
      ['Backspace', comparing.back],
      ['Escape', onClose],
      ['?', onHelp],
    ];
  }
  const labels = photo.edits.map(({ label }) => label);
  const both: Keys = [
    ['Backspace', comparing.back],
    ['shift+ArrowLeft', comparing.back],
    ['shift+ArrowRight', comparing.forward],
    ['n', () => comparing.choose(null)],
    ['z', onZoom],
    ['?', onHelp],
    [cameraKey, () => comparing.show('camera')],
    ...labels.map(
      (label) => [label.toLowerCase(), () => comparing.show(label)] as const,
    ),
  ];
  if (shown === null) {
    return [...both, ['Escape', onClose]];
  }
  const isEdit = labels.includes(shown);
  // While the camera's crop is held, the picture marked would be another
  // than the one on screen, so nothing is marked.
  const marks = (act: () => void) => (isHeld ? undefined : act);
  return [
    ...both,
    ['Escape', () => comparing.show(null)],
    ['ArrowLeft', () => comparing.turn(-1)],
    ['ArrowRight', () => comparing.turn(1)],
    ['k', isEdit ? marks(() => comparing.toggleKept(shown)) : undefined],
    // The best of the camera's crop is that no edit beats it.
    ['Enter', marks(() => comparing.choose(isEdit ? shown : null))],
  ];
};
