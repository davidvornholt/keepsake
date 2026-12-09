import { X } from 'lucide-react';
import { useId, useRef } from 'react';
import type { ComparisonView } from '../../contract.ts';
import type { Route } from '../app/route.ts';
import { goBack } from '../app/router.ts';
import { readComparison } from '../data/api.ts';
import { useLoaded } from '../new/use-loaded.ts';
import { iconButton, mainButton, sideButton } from '../ui/classes.ts';
import { type Keys, useKeys } from '../ui/keys.ts';
import { useSize } from '../ui/use-size.ts';
import { useTitle } from '../ui/use-title.ts';
import { Answer } from './answer-bar.tsx';
import { FullScreen } from './full-screen.tsx';
import { hideShortcuts, toggleShortcuts } from './keyboard.ts';
import { PhotoSteps } from './photo-steps.tsx';
import { Pictures } from './pictures.tsx';
import { Results } from './results.tsx';
import { Shortcuts, ShortcutsButton } from './shortcuts.tsx';
import { keysOf, useComparing, useFiles, useHeld } from './use-comparing.ts';
import { atPixels, whole } from './zoom.ts';
import { ZoomControls } from './zoom-controls.tsx';

// Comparing what image models made of the same photos, without knowing which
// made which: for each photo, the edits the owner would keep, and the best.
// Which model made an edit is said once every photo is answered.

const iconSize = 20;
const shelf: Route = { screen: 'shoots' };
const close = () => goBack(shelf);

const Done = ({
  view,
  onBack,
}: {
  readonly view: ComparisonView;
  readonly onBack: () => void;
}) => (
  <div className="absolute inset-0 overflow-y-auto px-4 py-8">
    <div className="mx-auto flex max-w-[52rem] flex-col items-start gap-6">
      {view.results === null ? (
        <p className="text-quiet">Keepsake is counting the answers…</p>
      ) : (
        <Results results={view.results} />
      )}
      <div className="flex flex-wrap gap-3">
        <button className={mainButton} onClick={close} type="button">
          Back to the albums
        </button>
        <button
          aria-keyshortcuts="Backspace"
          className={sideButton}
          onClick={onBack}
          title="The photo before (Backspace)"
          type="button"
        >
          The photo before
        </button>
      </div>
    </div>
  </div>
);

const questionOf = (at: number, count: number) =>
  at >= count
    ? `All ${count} photos are judged.`
    : 'Which edits would you keep, and which is best?';

const Comparison = ({
  view,
  onAllAnswered,
}: {
  readonly view: ComparisonView;
  readonly onAllAnswered: () => void;
}) => {
  const comparing = useComparing(view, onAllAnswered);
  const [isHeld, setIsHeld] = useHeld();
  const mainRef = useRef<HTMLDivElement>(null);
  const space = useSize(mainRef);
  const questionId = useId();
  const shortcutsId = useId();
  const { photos, at } = comparing;
  // From the whole picture to its own pixels in the middle, and back.
  const zoom = () =>
    comparing.setLook((before) =>
      before.scale === null
        ? atPixels(1 / globalThis.devicePixelRatio)(before)
        : whole,
    );
  useTitle('Compare edits');
  const keys = keysOf(comparing, {
    onClose: close,
    onZoom: zoom,
    onHelp: () => toggleShortcuts(shortcutsId),
    isHeld,
  });
  // Esc puts the list of keys away before it leaves anything.
  useKeys(
    keys.map(([name, act]): Keys[number] =>
      name === 'Escape' && act !== undefined
        ? [name, () => hideShortcuts(shortcutsId) || act()]
        : [name, act],
    ),
  );
  useFiles(comparing.photo);

  const { photo, shown } = comparing;
  const isFull = photo !== undefined && shown !== null;

  return (
    <section
      aria-labelledby={questionId}
      className="fixed inset-0 z-30 flex flex-col bg-dark"
    >
      {isFull ? (
        <FullScreen
          comparing={comparing}
          isHeld={isHeld}
          onHold={setIsHeld}
          photo={photo}
          shortcuts={shortcutsId}
          shown={shown}
        />
      ) : null}
      {/* Full screen has its own, as nothing outside it can take the keyboard. */}
      {isFull ? null : (
        <Shortcuts
          id={shortcutsId}
          isFull={false}
          labels={photo?.edits.map(({ label }) => label) ?? []}
        />
      )}
      <div className="flex min-h-0 flex-1 flex-col" inert={isFull}>
        <header className="flex shrink-0 flex-wrap items-center gap-x-2 px-1.5 sm:min-h-[52px] sm:px-3">
          <button
            aria-label="Back to the albums"
            className={iconButton}
            onClick={close}
            title="Back to the albums"
            type="button"
          >
            <X aria-hidden="true" size={iconSize} />
          </button>
          <h1
            aria-live="polite"
            className="type-name min-w-0 flex-1 px-2 text-[1.0625rem] text-lamp max-sm:order-last max-sm:basis-full max-sm:px-3 max-sm:pb-2.5"
            id={questionId}
          >
            {questionOf(at, photos.length)}
          </h1>
          {photo === undefined ? null : (
            <div className="flex shrink-0 py-1.5 max-sm:ml-auto">
              <PhotoSteps comparing={comparing} />
            </div>
          )}
          <ShortcutsButton id={shortcutsId} />
        </header>
        <div className="relative min-h-0 flex-1" ref={mainRef}>
          {photo === undefined ? (
            <Done onBack={comparing.back} view={view} />
          ) : null}
          {space.width > 0 ? (
            <Pictures comparing={comparing} space={space} />
          ) : null}
        </div>
        {photo === undefined ? null : (
          <footer className="flex shrink-0 flex-col items-center gap-1 px-2 pt-1 pb-2">
            <ZoomControls look={comparing.look} onLook={comparing.setLook} />
            <Answer comparing={comparing} labelledBy={questionId} />
          </footer>
        )}
      </div>
    </section>
  );
};

type Props = { readonly comparison: string };

export const Comparing = ({ comparison }: Props) => {
  const { loaded, retry } = useLoaded(comparison, () =>
    readComparison(comparison),
  );
  if (loaded.status === 'ready') {
    return <Comparison onAllAnswered={retry} view={loaded.value} />;
  }
  return (
    <main className="fixed inset-0 grid place-content-center justify-items-center gap-4 bg-dark px-6 text-center">
      <h1 className="type-name text-[1.375rem] text-lamp">
        {loaded.status === 'loading'
          ? 'Keepsake gets the edits ready…'
          : loaded.problem}
      </h1>
      {loaded.status === 'failed' ? (
        <button className={sideButton} onClick={retry} type="button">
          Try again
        </button>
      ) : null}
    </main>
  );
};
