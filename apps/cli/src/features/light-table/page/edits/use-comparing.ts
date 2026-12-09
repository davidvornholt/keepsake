import { useEffect, useState } from 'react';
import type { ComparisonView, EditAnswer } from '../../contract.ts';
import { saveEditAnswer } from '../data/api.ts';
import type { Keys } from '../ui/keys.ts';
import { answerOf, nextOpen, type Shown, turned } from './answering.ts';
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
  /** The picture shown large, or null while all lie side by side. */
  const [shown, setShown] = useState<Shown | null>(null);
  const [look, setLook] = useState<Look>(whole);
  const [isSaving, setIsSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const order = orderOf(photo);

  const goTo = (index: number) => {
    setAt(index);
    setKept(keptOf(index));
    setShown(null);
    setLook(whole);
    setProblem(null);
  };

  const answer = async (best: string | null) => {
    if (photo === undefined || isSaving) {
      return;
    }
    const given = answerOf(photo.photo, kept, best);
    setIsSaving(true);
    try {
      await saveEditAnswer(view.id, given);
      keepDraft(view.id, photo.photo, null);
      const known = new Map(answers).set(photo.photo, given);
      setAnswers(known);
      const next = nextOpen(photos, known, at);
      goTo(next);
      if (next === photos.length) {
        onAllAnswered();
      }
    } catch (error) {
      setProblem(
        error instanceof Error ? error.message : 'The answer wasn’t saved.',
      );
    } finally {
      setIsSaving(false);
    }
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
    /** What was answered about the photo before, if anything. */
    given: answers.get(photo?.photo ?? ''),
    show: setShown,
    turn: (by: -1 | 1) =>
      setShown((now) => (now === null ? null : turned(order, now, by))),
    toggleKept: (label: string) => {
      const next = new Set(kept);
      if (!next.delete(label)) {
        next.add(label);
      }
      setKept(next);
      if (photo !== undefined) {
        keepDraft(view.id, photo.photo, next);
      }
    },
    choose: (best: string | null) => {
      answer(best).catch(() => setIsSaving(false));
    },
    back: () => {
      if (at > 0 && !isSaving) {
        goTo(at - 1);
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

/** What the keys do, depending on whether one picture is shown or all. */
export const keysOf = (
  comparing: Comparing,
  {
    onClose,
    onZoom,
  }: { readonly onClose: () => void; readonly onZoom: () => void },
): Keys => {
  const { photo, shown } = comparing;
  if (photo === undefined) {
    return [
      ['Backspace', comparing.back],
      ['Escape', onClose],
    ];
  }
  const labels = photo.edits.map(({ label }) => label);
  const isEdit = shown !== null && labels.includes(shown);
  return [
    ['Backspace', comparing.back],
    ['n', () => comparing.choose(null)],
    ['z', onZoom],
    ...labels.map(
      (label) => [label.toLowerCase(), () => comparing.show(label)] as const,
    ),
    ...(shown === null
      ? ([['Escape', onClose]] as const)
      : ([
          ['Escape', () => comparing.show(null)],
          ['ArrowLeft', () => comparing.turn(-1)],
          ['ArrowRight', () => comparing.turn(1)],
          ['k', isEdit ? () => comparing.toggleKept(shown) : undefined],
          ['Enter', isEdit ? () => comparing.choose(shown) : undefined],
        ] as const)),
  ];
};
