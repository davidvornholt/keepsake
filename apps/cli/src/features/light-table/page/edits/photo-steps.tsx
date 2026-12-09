import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { mainButton, sideButton } from '../ui/classes.ts';
import { keepFocus } from './keyboard.ts';
import type { Comparing } from './use-comparing.ts';

// Going from one photo to another, which is a step through the comparison,
// kept apart from turning between the pictures of one photo: it lies in the
// top bar, its buttons have words and edges, and it says how far it is.

const step = `${sideButton} h-9 gap-1 px-2 whitespace-nowrap sm:gap-1.5 sm:px-2.5 disabled:border-raised disabled:text-rule disabled:hover:border-raised`;
const iconSize = 18;
/** Each photo's mark in the progress, and the line under the current one. */
const markWidth = 3;
const markStep = 4;
const markHeight = 4;
const lineTop = 6;
const lineHeight = 2;

/** Which photos are answered, one mark each, with the current one underlined. */
const Progress = ({ comparing }: { readonly comparing: Comparing }) => {
  const { photos, answers, at, answered } = comparing;
  return (
    <svg
      aria-label={`${answered} of ${photos.length} photos answered`}
      className="block h-2 w-10 sm:w-28"
      preserveAspectRatio="none"
      role="img"
      viewBox={`0 0 ${photos.length * markStep} ${lineTop + lineHeight}`}
    >
      {photos.map((one, index) => (
        <g key={one.photo}>
          <rect
            className={answers.has(one.photo) ? 'fill-lamp' : 'fill-rule'}
            height={markHeight}
            width={markWidth}
            x={index * markStep}
            y="0"
          />
          {index === at ? (
            <rect
              className="fill-lamp"
              height={lineHeight}
              width={markWidth}
              x={index * markStep}
              y={lineTop}
            />
          ) : null}
        </g>
      ))}
    </svg>
  );
};

/** Whether the photo counts yet: only once a best is chosen. */
const Standing = ({ comparing }: { readonly comparing: Comparing }) => {
  if (comparing.answered === comparing.photos.length) {
    return (
      <button
        className={`${mainButton} h-7 gap-1 px-2.5 text-xs`}
        disabled={comparing.isSaving}
        onClick={comparing.finish}
        type="button"
      >
        All answered: see the results
        <ChevronRight aria-hidden="true" size={14} />
      </button>
    );
  }
  return comparing.given === undefined ? (
    <span className="inline-flex items-center gap-1.5 text-wax-yellow">
      <span
        aria-hidden="true"
        className="size-2 shrink-0 rounded-full border-2 border-wax-yellow"
      />
      Needs a best<span className="max-sm:hidden"> to count</span>
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-quiet">
      <Check aria-hidden="true" size={14} strokeWidth={2.5} />
      Answered
    </span>
  );
};

/** The way to the photo after: the one after, or the first still open. */
const nextName = (comparing: Comparing) =>
  comparing.ahead < comparing.at ? 'Next open' : 'Next';

export const PhotoSteps = ({
  comparing,
}: {
  readonly comparing: Comparing;
}) => {
  const { at, photos, ahead, isSaving } = comparing;
  const count = photos.length;
  const next = nextName(comparing);
  return (
    <nav
      aria-label="Photos"
      className="flex min-w-0 items-center justify-center gap-2 sm:gap-3"
    >
      <button
        aria-keyshortcuts="Shift+ArrowLeft Backspace"
        className={step}
        disabled={at === 0 || isSaving}
        onClick={comparing.back}
        onMouseDown={keepFocus}
        title="Previous photo (Shift+← or Backspace)"
        type="button"
      >
        <ChevronLeft aria-hidden="true" size={iconSize} />
        <span>
          Previous<span className="max-sm:sr-only"> photo</span>
        </span>
      </button>
      <div className="flex min-w-0 flex-col items-center gap-1">
        <p className="type-edge tabular flex items-center gap-2 whitespace-nowrap text-print">
          <span>
            Photo {at + 1} of {count}
          </span>
          <Progress comparing={comparing} />
        </p>
        <p aria-live="polite" className="whitespace-nowrap text-xs">
          <Standing comparing={comparing} />
        </p>
      </div>
      {/* Past the last photo lie the results, which the line above leads to. */}
      <button
        aria-keyshortcuts="Shift+ArrowRight"
        className={`${step} ${ahead === count ? 'invisible' : ''}`}
        disabled={ahead === at || ahead === count || isSaving}
        onClick={comparing.forward}
        onMouseDown={keepFocus}
        title={`${next} photo (Shift+→)`}
        type="button"
      >
        <span>
          {next}
          <span className="max-sm:sr-only"> photo</span>
        </span>
        <ChevronRight aria-hidden="true" size={iconSize} />
      </button>
    </nav>
  );
};
