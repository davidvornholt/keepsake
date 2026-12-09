import { Check, Eye, Star, X } from 'lucide-react';
import { type RefObject, useEffect, useEffectEvent, useRef } from 'react';
import type { ComparisonView } from '../../contract.ts';
import { quietButton } from '../ui/classes.ts';
import { useSize } from '../ui/use-size.ts';
import {
  type One,
  picturesOf,
  type Shown,
  sizeOf,
  turned,
} from './answering.ts';
import { Frame } from './frame.tsx';
import { keepFocus } from './keyboard.ts';
import { marksOf, saidOf } from './marked.ts';
import { Badges } from './marks.tsx';
import { PhotoSteps } from './photo-steps.tsx';
import { Shortcuts, ShortcutsButton } from './shortcuts.tsx';
import type { Comparing } from './use-comparing.ts';
import { Arrows, Strip } from './versions.tsx';
import { ZoomControls } from './zoom-controls.tsx';

// One version of a photo filling the screen, and the others of it waiting
// unseen in the same place, so that switching from one to another shows what
// each changed. Which model made an edit is never said here.
//
// The photo steps lie in the top bar, the versions of the photo below it, so
// that switching versions and going to another photo can't be mistaken.

type Photo = ComparisonView['photos'][number];

const iconSize = 20;
/** A large button that marks the version on screen, filled while it is on. */
const mark =
  'type-label inline-flex h-11 items-center gap-2 border border-rule px-3 sm:h-12 sm:px-4 text-print whitespace-nowrap transition-colors duration-150 hover:border-quiet hover:text-lamp aria-pressed:border-lamp aria-pressed:bg-lamp aria-pressed:text-sheet disabled:border-raised disabled:text-rule disabled:hover:border-raised';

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

/** Which version is on screen, small in a corner of the picture. */
const Label = ({
  one,
  comparing,
  isHeld,
}: {
  readonly one: One;
  readonly comparing: Comparing;
  readonly isHeld: boolean;
}) => {
  const marked = marksOf(one, comparing);
  return (
    <p
      aria-live="polite"
      className="pointer-events-none absolute top-2 left-2 z-10 flex items-center gap-1 bg-ground py-0.5 pl-2.5 text-lamp"
    >
      <span className="sr-only">{saidOf(one, marked)}</span>
      <span aria-hidden="true" className="type-name text-[0.9375rem]">
        {one.short}
        {isHeld ? (
          <span className="type-label pl-2 text-quiet text-xs">held</span>
        ) : null}
      </span>
      <Badges marked={marked} one={one} />
      {marked.isKept || marked.isBest ? null : <span className="w-1.5" />}
    </p>
  );
};

/** The answer about the version chosen, also while the camera's is held. */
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
    <div className="flex flex-wrap items-center justify-center gap-2">
      <button
        aria-keyshortcuts="Space"
        aria-pressed={isHeld}
        className={`${mark} touch-none select-none [-webkit-touch-callout:none]`}
        disabled={isCamera}
        onContextMenu={(event) => event.preventDefault()}
        onMouseDown={keepFocus}
        onPointerCancel={release}
        onPointerDown={(event) => {
          if (event.button === 0) {
            onHold(true);
          }
        }}
        onPointerLeave={release}
        onPointerUp={release}
        title="Hold to see the camera’s crop in place of the edit (Space)"
        type="button"
      >
        <Eye aria-hidden="true" size={iconSize} />
        Hold for the camera
      </button>
      <button
        aria-keyshortcuts="K"
        aria-pressed={isKept}
        className={mark}
        disabled={isSaving || isCamera}
        onClick={() => comparing.toggleKept(one.shown)}
        onMouseDown={keepFocus}
        title={isCamera ? 'Only an edit can be kept' : 'Keep this edit (K)'}
        type="button"
      >
        <Check aria-hidden="true" size={iconSize} strokeWidth={2.5} />
        {isCamera ? (
          'Keep'
        ) : (
          <>
            Keep <span className="sr-only">edit </span>
            {one.shown}
          </>
        )}
      </button>
      <button
        aria-keyshortcuts="Enter"
        aria-pressed={isBest}
        className={mark}
        disabled={isSaving}
        onClick={() => comparing.choose(isCamera ? null : one.shown)}
        onMouseDown={keepFocus}
        title={
          isCamera
            ? 'No edit is better than the camera’s crop (Enter)'
            : 'This edit is the best (Enter). That answers the photo.'
        }
        type="button"
      >
        <Star
          aria-hidden="true"
          fill={isBest ? 'currentColor' : 'none'}
          size={iconSize}
        />
        {isCamera ? (
          'No edit beats the camera'
        ) : (
          <>
            <span className="sr-only">Best: edit {one.shown}</span>
            <span aria-hidden="true">Best</span>
          </>
        )}
      </button>
    </div>
  );
};

type Props = {
  readonly comparing: Comparing;
  readonly photo: Photo;
  readonly shown: Shown;
  readonly isHeld: boolean;
  readonly onHold: (isHeld: boolean) => void;
  /** The id of the list of keys. */
  readonly shortcuts: string;
};

export const FullScreen = ({
  comparing,
  photo,
  shown,
  isHeld,
  onHold,
  shortcuts,
}: Props) => {
  const ref = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const space = useSize(areaRef);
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
  const chosen = pictures.find((each) => each.shown === shown);
  const neighbour = (by: -1 | 1) =>
    pictures.find((each) => each.shown === turned(comparing.order, shown, by));

  return (
    <div
      aria-label={`Photo ${comparing.at + 1} of ${comparing.photos.length}, full screen`}
      aria-modal="true"
      className="fixed inset-0 z-40 flex flex-col bg-sheet outline-none"
      ref={ref}
      role="dialog"
      tabIndex={-1}
    >
      <header className="flex shrink-0 items-center gap-2 bg-dark p-1.5 sm:px-3">
        <button
          aria-keyshortcuts="Escape"
          aria-label="Back to all pictures"
          className={`${quietButton} h-10 shrink-0 px-2.5 hover:bg-raised`}
          onClick={() => comparing.show(null)}
          title="Back to all pictures (Esc)"
          type="button"
        >
          <X aria-hidden="true" size={iconSize} />
          <span aria-hidden="true" className="text-sm max-sm:hidden">
            All pictures
          </span>
        </button>
        <div className="flex min-w-0 flex-1 justify-center">
          <PhotoSteps comparing={comparing} />
        </div>
        <ShortcutsButton id={shortcuts} />
      </header>
      <div className="relative min-h-0 flex-1 overflow-hidden" ref={areaRef}>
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
        {one === undefined ? null : (
          <Label comparing={comparing} isHeld={isHeld} one={one} />
        )}
        <Arrows
          after={neighbour(1)}
          before={neighbour(-1)}
          comparing={comparing}
        />
        <ZoomControls
          className="absolute right-2 bottom-2 z-10 bg-ground"
          look={comparing.look}
          onLook={comparing.setLook}
        />
      </div>
      <footer className="flex shrink-0 flex-wrap items-end justify-center gap-x-8 gap-y-2 bg-dark px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <Strip
          comparing={comparing}
          isHeld={isHeld}
          pictures={pictures}
          shown={shown}
        />
        {chosen === undefined ? null : (
          <Marking
            comparing={comparing}
            isHeld={isHeld}
            onHold={onHold}
            one={chosen}
          />
        )}
        {comparing.problem === null ? null : (
          <p
            className="basis-full text-center text-sm text-wax-red"
            role="alert"
          >
            {comparing.problem}
          </p>
        )}
      </footer>
      <Shortcuts
        id={shortcuts}
        isFull={true}
        labels={photo.edits.map(({ label }) => label)}
      />
    </div>
  );
};
