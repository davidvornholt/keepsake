import { ChevronLeft, ChevronRight, Eye, Maximize, Scan } from 'lucide-react';
import { quietButton } from '../ui/classes.ts';
import { Key } from '../ui/controls.tsx';
import { cameraName, picturesOf } from './answering.ts';
import type { Comparing } from './use-comparing.ts';

// Below the pictures: what can be done with the one shown large, and the
// answer about the photo.

const iconSize = 18;
const tool = `${quietButton} h-10 whitespace-nowrap px-2.5 text-sm hover:bg-raised`;

type ToolsProps = {
  readonly comparing: Comparing;
  readonly isHeld: boolean;
  readonly onHold: (isHeld: boolean) => void;
  readonly isClose: boolean;
  readonly onZoom: () => void;
};

/** What is done with the picture shown large. */
export const Tools = ({
  comparing,
  isHeld,
  onHold,
  isClose,
  onZoom,
}: ToolsProps) => {
  const { photo, shown } = comparing;
  const large =
    photo === undefined
      ? undefined
      : picturesOf(photo).find((one) => one.shown === shown);
  const zoom = (
    <button
      aria-keyshortcuts="Z"
      aria-pressed={isClose}
      className={tool}
      onClick={onZoom}
      type="button"
    >
      <Maximize aria-hidden="true" size={iconSize} />
      Full size <Key>Z</Key>
    </button>
  );
  if (large === undefined) {
    return (
      <div className="flex flex-wrap items-center justify-center gap-x-2">
        {zoom}
      </div>
    );
  }
  const release = () => onHold(false);
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-2">
      <button
        aria-keyshortcuts="Escape"
        className={tool}
        onClick={() => comparing.show(null)}
        type="button"
      >
        <Scan aria-hidden="true" size={iconSize} />
        All <Key>Esc</Key>
      </button>
      <button
        aria-keyshortcuts="ArrowLeft"
        aria-label="The picture before"
        className={tool}
        onClick={() => comparing.turn(-1)}
        type="button"
      >
        <ChevronLeft aria-hidden="true" size={iconSize} />
      </button>
      <p
        aria-live="polite"
        className="type-label min-w-24 text-center text-lamp text-sm"
      >
        {isHeld ? cameraName : large.name}
        {large.model === null ? null : (
          <span className="block text-quiet text-xs">{large.model}</span>
        )}
      </p>
      <button
        aria-keyshortcuts="ArrowRight"
        aria-label="The picture after"
        className={tool}
        onClick={() => comparing.turn(1)}
        type="button"
      >
        <ChevronRight aria-hidden="true" size={iconSize} />
      </button>
      {large.shown === 'camera' ? null : (
        <button
          aria-keyshortcuts="Space"
          aria-pressed={isHeld}
          className={`${tool} touch-none select-none`}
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
      )}
      {zoom}
    </div>
  );
};

/** Which edits the owner would keep, and the best of them. */
export const Answer = ({
  comparing,
  labelledBy,
}: {
  readonly comparing: Comparing;
  readonly labelledBy: string;
}) => {
  const { photo, kept, given, shown, isSaving, problem } = comparing;
  if (photo === undefined) {
    return null;
  }
  return (
    <fieldset
      aria-busy={isSaving}
      aria-labelledby={labelledBy}
      className="m-0 flex min-w-0 flex-wrap items-center justify-center gap-x-5 gap-y-1 border-0 p-0"
    >
      {photo.edits.map(({ label }) => (
        <div
          className="flex items-center gap-0.5 data-[shown=true]:bg-raised"
          data-shown={shown === label}
          key={label}
        >
          <span className="type-name w-6 text-center text-lamp">{label}</span>
          <button
            aria-pressed={kept.has(label)}
            className={tool}
            disabled={isSaving}
            onClick={() => comparing.toggleKept(label)}
            type="button"
          >
            Keep<span className="sr-only"> edit {label}</span>
            {shown === label ? <Key>K</Key> : null}
          </button>
          <button
            aria-pressed={given?.best === label}
            className={tool}
            disabled={isSaving}
            onClick={() => comparing.choose(label)}
            type="button"
          >
            <span className="sr-only">Best: edit {label}</span>
            <span aria-hidden="true">Best</span>
            {shown === label ? <Key>Enter</Key> : null}
          </button>
        </div>
      ))}
      <button
        aria-keyshortcuts="N"
        aria-pressed={given?.best === null}
        className={tool}
        disabled={isSaving}
        onClick={() => comparing.choose(null)}
        type="button"
      >
        None beats the camera <Key>N</Key>
      </button>
      {problem === null ? null : (
        <p className="basis-full text-center text-sm text-wax-red" role="alert">
          {problem}
        </p>
      )}
    </fieldset>
  );
};
