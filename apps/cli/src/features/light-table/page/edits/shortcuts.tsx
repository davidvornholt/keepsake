import { CircleHelp, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { iconButton } from '../ui/classes.ts';
import { keepFocus } from './keyboard.ts';
import { cameraKey } from './use-comparing.ts';

// The keys, for whoever wants them: everything they do can be done with the
// mouse or a finger, so they are listed only here and in the tooltips.

/** The button that shows the list of keys. */
export const ShortcutsButton = ({ id }: { readonly id: string }) => (
  <button
    aria-keyshortcuts="?"
    aria-label="Keyboard shortcuts"
    className={`${iconButton} pointer-coarse:hidden`}
    onMouseDown={keepFocus}
    popoverTarget={id}
    title="Keyboard shortcuts (?)"
    type="button"
  >
    <CircleHelp aria-hidden="true" size={20} />
  </button>
);

const Row = ({
  keys,
  does,
}: {
  readonly keys: ReadonlyArray<string>;
  readonly does: string;
}) => (
  <div className="contents">
    <dt className="flex flex-wrap justify-end gap-1">
      {keys.map((key) => (
        <kbd
          className="type-edge border border-rule px-1.5 py-0.5 font-sans text-[0.6875rem] text-print"
          key={key}
        >
          {key}
        </kbd>
      ))}
    </dt>
    <dd className="m-0 text-print">{does}</dd>
  </div>
);

/** The list of keys, over everything else, also full screen. */
export const Shortcuts = ({
  id,
  labels,
  isFull,
}: {
  readonly id: string;
  /** The letters of the edits of the photo. */
  readonly labels: ReadonlyArray<string>;
  /** Whether a version is shown full screen, where more keys work. */
  readonly isFull: boolean;
}) => {
  const letters =
    labels.length > 1 ? `${labels[0]}–${labels.at(-1)}` : (labels[0] ?? 'A');
  const listRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // The keyboard goes to the list while it is shown, so Enter closes it
  // rather than answering, and goes back to where it was after.
  useEffect(() => {
    const list = listRef.current;
    const onToggle = (event: Event) => {
      if (event instanceof ToggleEvent && event.newState === 'open') {
        closeRef.current?.focus();
      }
    };
    list?.addEventListener('toggle', onToggle);
    return () => list?.removeEventListener('toggle', onToggle);
  }, []);
  return (
    <div
      aria-labelledby={`${id}-title`}
      className="m-auto max-w-[min(30rem,calc(100vw-2rem))] border border-rule bg-sheet p-5 text-sm backdrop:bg-shade"
      id={id}
      popover="auto"
      ref={listRef}
      role="dialog"
    >
      <div className="mb-3 flex items-start justify-between gap-4">
        <h2 className="type-name text-[1.0625rem] text-lamp" id={`${id}-title`}>
          Keyboard shortcuts
        </h2>
        <button
          aria-label="Close"
          className={`${iconButton} -mt-2 -mr-2`}
          popoverTarget={id}
          popoverTargetAction="hide"
          ref={closeRef}
          type="button"
        >
          <X aria-hidden="true" size={20} />
        </button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2">
        <Row
          does={isFull ? 'Switch to a version' : 'Show a version full screen'}
          keys={[cameraKey, letters]}
        />
        {isFull ? (
          <>
            <Row
              does="Previous or next version of this photo"
              keys={['←', '→']}
            />
            <Row does="See the camera’s crop while held" keys={['Space']} />
            <Row does="Keep the edit on screen" keys={['K']} />
            <Row does="Make the version on screen best" keys={['Enter']} />
          </>
        ) : null}
        <Row does="No edit beats the camera" keys={['N']} />
        <Row does="Fit, or full size" keys={['Z']} />
        <Row does="Previous or next photo" keys={['Shift+←', 'Shift+→']} />
        <Row does="Previous photo" keys={['Backspace']} />
        <Row
          does={isFull ? 'Back to all pictures' : 'Back to the albums'}
          keys={['Esc']}
        />
        <Row does="Show or hide this list" keys={['?']} />
      </dl>
    </div>
  );
};
