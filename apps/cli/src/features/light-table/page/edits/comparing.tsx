import { X } from 'lucide-react';
import { useId, useRef } from 'react';
import type { ComparisonView } from '../../contract.ts';
import type { Route } from '../app/route.ts';
import { goBack } from '../app/router.ts';
import { readComparison } from '../data/api.ts';
import { useLoaded } from '../new/use-loaded.ts';
import { iconButton, mainButton, sideButton } from '../ui/classes.ts';
import { Key, Meter } from '../ui/controls.tsx';
import { useKeys } from '../ui/keys.ts';
import { useSize } from '../ui/use-size.ts';
import { useTitle } from '../ui/use-title.ts';
import { Answer, Zoom } from './answer-bar.tsx';
import { FullScreen } from './full-screen.tsx';
import { Pictures } from './pictures.tsx';
import { Results } from './results.tsx';
import { keysOf, useComparing, useFiles, useHeld } from './use-comparing.ts';
import { isAtPixels, whole } from './zoom.ts';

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
          type="button"
        >
          The photo before <Key>Backspace</Key>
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
  const { photos, at, look } = comparing;
  const pixel = 1 / globalThis.devicePixelRatio;
  const isClose = look.scale !== null;
  // From the whole picture to its own pixels in the middle, and back.
  const zoom = () =>
    comparing.setLook((before) =>
      before.scale === null
        ? { scale: pixel, x: before.x, y: before.y }
        : whole,
    );
  useTitle('Compare edits');
  useKeys(keysOf(comparing, { onClose: close, onZoom: zoom, isHeld }));
  useFiles(comparing.photo);
  const answered = photos.filter((one) =>
    comparing.answers.has(one.photo),
  ).length;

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
          shown={shown}
        />
      ) : null}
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
          <p className="type-edge tabular flex shrink-0 items-center gap-3 px-2 text-quiet max-sm:ml-auto">
            <Meter
              className="w-20 sm:w-28"
              label={`${answered} of ${photos.length} judged`}
              share={photos.length === 0 ? 0 : answered / photos.length}
            />
            <span>
              Photo {Math.min(at + 1, photos.length)} of {photos.length}
            </span>
          </p>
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
          <footer className="flex shrink-0 flex-col gap-1 px-2 pt-1 pb-2">
            <Zoom isClose={isClose && isAtPixels(look, pixel)} onZoom={zoom} />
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
