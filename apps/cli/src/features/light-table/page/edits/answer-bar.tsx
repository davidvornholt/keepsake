import { Check, Star } from 'lucide-react';
import { quietButton } from '../ui/classes.ts';
import type { Comparing } from './use-comparing.ts';

// Below the pictures side by side: the answer about the photo.

const iconSize = 16;
const tool = `${quietButton} h-10 whitespace-nowrap px-2.5 text-sm hover:bg-raised aria-pressed:bg-raised`;

/** Which edits the owner would keep, and the best of them. */
export const Answer = ({
  comparing,
  labelledBy,
}: {
  readonly comparing: Comparing;
  readonly labelledBy: string;
}) => {
  const { photo, kept, given, isSaving, problem } = comparing;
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
        <div className="flex items-center gap-0.5" key={label}>
          <span className="type-name w-6 text-center text-lamp">{label}</span>
          <button
            aria-pressed={kept.has(label)}
            className={tool}
            disabled={isSaving}
            onClick={() => comparing.toggleKept(label)}
            type="button"
          >
            <Check aria-hidden="true" size={iconSize} strokeWidth={2.5} />
            Keep<span className="sr-only"> edit {label}</span>
          </button>
          <button
            aria-pressed={given?.best === label}
            className={tool}
            disabled={isSaving}
            onClick={() => comparing.choose(label)}
            type="button"
          >
            <Star
              aria-hidden="true"
              fill={given?.best === label ? 'currentColor' : 'none'}
              size={iconSize}
            />
            <span className="sr-only">Best: edit {label}</span>
            <span aria-hidden="true">Best</span>
          </button>
        </div>
      ))}
      <button
        aria-keyshortcuts="N"
        aria-pressed={given?.best === null}
        className={tool}
        disabled={isSaving}
        onClick={() => comparing.choose(null)}
        title="None beats the camera (N)"
        type="button"
      >
        None beats the camera
      </button>
      {problem === null ? null : (
        <p className="basis-full text-center text-sm text-wax-red" role="alert">
          {problem}
        </p>
      )}
    </fieldset>
  );
};
