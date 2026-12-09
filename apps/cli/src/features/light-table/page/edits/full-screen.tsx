import { Check, ChevronLeft, ChevronRight, Eye, Star, X } from 'lucide-react';
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import type { ComparisonView } from '../../contract.ts';
import { iconButton, quietButton, tab } from '../ui/classes.ts';
import { Key } from '../ui/controls.tsx';
import { useSize } from '../ui/use-size.ts';
import { type One, picturesOf, type Shown, sizeOf } from './answering.ts';
import { Frame } from './frame.tsx';
import { type Comparing, cameraKey } from './use-comparing.ts';

// One picture of a photo filling the screen, and the others of it waiting
// unseen in the same place, so that turning from one to another shows what
// each changed. Which model made an edit is never said here.

type Photo = ComparisonView['photos'][number];

const iconSize = 18;
/** How long the pointer rests before the controls make way for the picture. */
const quietAfter = 2500;
const tool = `${quietButton} h-10 whitespace-nowrap px-2.5 text-sm hover:bg-raised`;

/**
 * Asks the browser to show the element on the whole screen, and calls
 * `onLeave` when the browser stops, such as when Esc is pressed. Where the
 * browser can't, such as on an iPhone, the element still fills the page.
 */
const useWholeScreen = (
  ref: RefObject<HTMLElement | null>,
  onLeave: () => void,
) => {
  const leave = useEffectEvent(onLeave);
  useEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    let isWhole = false;
    const onChange = () => {
      if (isWhole && document.fullscreenElement !== element) {
        leave();
      }
      isWhole = document.fullscreenElement === element;
    };
    document.addEventListener('fullscreenchange', onChange);
    if (document.fullscreenEnabled) {
      element
        .requestFullscreen({ navigationUI: 'hide' })
        .catch(() => undefined);
    }
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      if (document.fullscreenElement === element) {
        document.exitFullscreen().catch(() => undefined);
      }
    };
  }, [ref]);
};

/**
 * Whether the pointer has rested for a while, so the controls can make way.
 * Only a mouse rests; where fingers touch, the controls stay.
 */
const useQuiet = (ref: RefObject<HTMLElement | null>): boolean => {
  const [isQuiet, setIsQuiet] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (
      element === null ||
      !globalThis.matchMedia('(hover: hover) and (pointer: fine)').matches
    ) {
      return;
    }
    let timer = setTimeout(() => setIsQuiet(true), quietAfter);
    const wake = () => {
      setIsQuiet(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIsQuiet(true), quietAfter);
    };
    element.addEventListener('pointermove', wake);
    return () => {
      clearTimeout(timer);
      element.removeEventListener('pointermove', wake);
    };
  }, [ref]);
  return isQuiet;
};

/** What is marked about a picture: kept, and best. */
const marksOf = (one: One, comparing: Comparing) => {
  const { kept, given } = comparing;
  if (one.shown === 'camera') {
    return {
      isKept: false,
      isBest: given !== undefined && given.best === null,
    };
  }
  return { isKept: kept.has(one.shown), isBest: given?.best === one.shown };
};

/** The small marks beside a picture's name. */
const Marks = ({
  isKept,
  isBest,
}: {
  readonly isKept: boolean;
  readonly isBest: boolean;
}) => (
  <>
    {isKept ? <Check aria-hidden="true" size={14} /> : null}
    {isBest ? <Star aria-hidden="true" size={14} /> : null}
  </>
);

/** What the screen reader is told a picture is, with its marks. */
const saidOf = (one: One, isKept: boolean, isBest: boolean) => {
  if (one.shown === 'camera') {
    return `${one.name}${isBest ? ', no edit beats it' : ''}`;
  }
  return `${one.name}${isKept ? ', kept' : ''}${isBest ? ', best' : ''}`;
};

/** Which picture is on screen, small in a corner. */
const Label = ({
  one,
  comparing,
}: {
  readonly one: One;
  readonly comparing: Comparing;
}) => {
  const { isKept, isBest } = marksOf(one, comparing);
  return (
    <p
      aria-live="polite"
      className="absolute top-2 left-2 flex items-center gap-2 bg-ground px-2.5 py-1 text-lamp"
    >
      <span className="sr-only">{saidOf(one, isKept, isBest)}</span>
      <span aria-hidden="true" className="type-name text-[0.9375rem]">
        {one.short}
      </span>
      {isKept ? (
        <span aria-hidden="true" className="type-label text-quiet text-xs">
          Kept
        </span>
      ) : null}
      {isBest ? (
        <span aria-hidden="true" className="type-label text-quiet text-xs">
          {one.shown === 'camera' ? 'No edit beats it' : 'Best'}
        </span>
      ) : null}
    </p>
  );
};

/** The pictures to turn to, each with its marks. */
const Turns = ({
  pictures,
  seen,
  comparing,
}: {
  readonly pictures: ReadonlyArray<One>;
  readonly seen: Shown;
  readonly comparing: Comparing;
}) => (
  <ul aria-label="The pictures of this photo" className="flex">
    {pictures.map((one) => {
      const { isKept, isBest } = marksOf(one, comparing);
      const key = one.shown === 'camera' ? cameraKey : one.shown;
      return (
        <li key={one.shown}>
          <button
            aria-keyshortcuts={key}
            aria-pressed={seen === one.shown}
            className={`${tab} inline-flex items-center gap-1`}
            onClick={() => comparing.show(one.shown)}
            type="button"
          >
            <span className="sr-only">Show {saidOf(one, isKept, isBest)}</span>
            <span aria-hidden="true">{one.short}</span>
            <Marks isBest={isBest} isKept={isKept} />
            {one.shown === 'camera' ? <Key>{cameraKey}</Key> : null}
          </button>
        </li>
      );
    })}
  </ul>
);

/** The answer about the picture on screen, also while the camera's is held. */
const Marking = ({
  one,
  comparing,
  isHeld,
  onHold,
}: {
  readonly one: One;
  readonly comparing: Comparing;
  readonly isHeld: boolean;
  readonly onHold: (isHeld: boolean) => void;
}) => {
  const { isSaving } = comparing;
  const { isKept, isBest } = marksOf(one, comparing);
  const isCamera = one.shown === 'camera';
  const release = () => onHold(false);
  return (
    <div className="flex items-center">
      <button
        aria-keyshortcuts="K"
        aria-pressed={isKept}
        className={tool}
        disabled={isSaving || isCamera}
        onClick={() => comparing.toggleKept(one.shown)}
        type="button"
      >
        <Check aria-hidden="true" size={iconSize} />
        Keep<span className="sr-only"> edit {one.shown}</span>
        <Key>K</Key>
      </button>
      <button
        aria-keyshortcuts="Enter"
        aria-pressed={isBest}
        className={tool}
        disabled={isSaving}
        onClick={() => comparing.choose(isCamera ? null : one.shown)}
        type="button"
      >
        <Star aria-hidden="true" size={iconSize} />
        {isCamera ? (
          'No edit beats it'
        ) : (
          <>
            <span className="sr-only">Best: edit {one.shown}</span>
            <span aria-hidden="true">Best</span>
          </>
        )}
        <Key>Enter</Key>
      </button>
      <button
        aria-keyshortcuts="Space"
        aria-pressed={isHeld}
        className={`${tool} pointer-coarse:hidden touch-none select-none`}
        disabled={isCamera}
        onContextMenu={(event) => event.preventDefault()}
        onPointerCancel={release}
        onPointerDown={() => onHold(true)}
        onPointerLeave={release}
        onPointerUp={release}
        type="button"
      >
        <Eye aria-hidden="true" size={iconSize} />
        Hold for the camera <Key>Space</Key>
      </button>
    </div>
  );
};

/** To the photo before and after, without leaving the screen. */
const Photos = ({ comparing }: { readonly comparing: Comparing }) => (
  <div className="flex items-center">
    <button
      aria-keyshortcuts="Shift+ArrowLeft"
      aria-label="The photo before"
      className={tool}
      disabled={comparing.at === 0}
      onClick={comparing.back}
      type="button"
    >
      <ChevronLeft aria-hidden="true" size={iconSize} />
    </button>
    <span className="type-edge tabular text-quiet">
      Photo {comparing.at + 1} of {comparing.photos.length}
    </span>
    <button
      aria-keyshortcuts="Shift+ArrowRight"
      aria-label="The photo after"
      className={tool}
      onClick={comparing.forward}
      type="button"
    >
      <ChevronRight aria-hidden="true" size={iconSize} />
    </button>
  </div>
);

type Props = {
  readonly comparing: Comparing;
  readonly photo: Photo;
  readonly shown: Shown;
  readonly isHeld: boolean;
  readonly onHold: (isHeld: boolean) => void;
};

export const FullScreen = ({
  comparing,
  photo,
  shown,
  isHeld,
  onHold,
}: Props) => {
  const ref = useRef<HTMLDivElement>(null);
  const space = useSize(ref);
  const isQuiet = useQuiet(ref);
  useWholeScreen(ref, () => comparing.show(null));
  // The keyboard starts on the picture, and goes back to its name after.
  const lastRef = useRef(shown);
  lastRef.current = shown;
  useEffect(() => {
    ref.current?.focus();
    return () => {
      const name = CSS.escape(lastRef.current);
      document.querySelector<HTMLElement>(`[data-shows="${name}"]`)?.focus();
    };
  }, []);
  const pictures = picturesOf(photo);
  const seen = isHeld && shown !== 'camera' ? 'camera' : shown;
  const one = pictures.find((each) => each.shown === seen);
  const marked = pictures.find((each) => each.shown === shown);
  // A problem saving stays in sight, also when the pointer rests.
  const fade = `transition-opacity duration-300 motion-reduce:duration-[1ms] focus-within:opacity-100 hover:opacity-100 ${
    isQuiet && comparing.problem === null ? 'pointer-events-none opacity-0' : ''
  }`;

  return (
    <div
      aria-label={`Photo ${comparing.at + 1} of ${comparing.photos.length}, full screen`}
      aria-modal="true"
      className="fixed inset-0 z-40 bg-sheet outline-none"
      ref={ref}
      role="dialog"
      tabIndex={-1}
    >
      {space.width > 0 && one !== undefined ? (
        <Frame
          isFull={true}
          key={photo.photo}
          look={comparing.look}
          name={one.name}
          onLook={comparing.setLook}
          onSwipe={comparing.turn}
          pictures={pictures.map(({ shown: id, picture }) => ({
            id,
            picture,
          }))}
          rect={{ x: 0, y: 0, w: space.width, h: space.height }}
          seen={seen}
          size={sizeOf(pictures)}
        />
      ) : null}
      {one === undefined ? null : <Label comparing={comparing} one={one} />}
      <button
        aria-keyshortcuts="Escape"
        aria-label="Back to all pictures"
        className={`${iconButton} absolute top-1 right-1 bg-ground ${fade}`}
        onClick={() => comparing.show(null)}
        title="Back to all pictures (Esc)"
        type="button"
      >
        <X aria-hidden="true" size={20} />
      </button>
      <div
        className={`absolute inset-x-0 bottom-0 flex justify-center px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] ${fade}`}
      >
        <div className="flex max-w-full flex-wrap items-center justify-center gap-x-3 bg-ground px-2">
          <Photos comparing={comparing} />
          <Turns comparing={comparing} pictures={pictures} seen={shown} />
          {marked === undefined ? null : (
            <Marking
              comparing={comparing}
              isHeld={isHeld}
              onHold={onHold}
              one={marked}
            />
          )}
          {comparing.problem === null ? null : (
            <p
              className="basis-full pb-1 text-center text-sm text-wax-red"
              role="alert"
            >
              {comparing.problem}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
