import { Maximize, Minimize } from 'lucide-react';
import { quietButton } from '../ui/classes.ts';
import { keepFocus } from './keyboard.ts';
import { atPixels, isAtPixels, type Look, whole } from './zoom.ts';

// How closely the pictures are looked at, as buttons: back to the whole
// picture, or to its own pixels. The wheel and a drag do the rest.

const tool = `${quietButton} h-9 whitespace-nowrap px-2.5 text-sm hover:bg-raised aria-pressed:bg-raised`;
const iconSize = 16;
const percent = 100;

export const ZoomControls = ({
  look,
  onLook,
  className = '',
}: {
  readonly look: Look;
  readonly onLook: (change: (look: Look) => Look) => void;
  readonly className?: string;
}) => {
  const pixel = 1 / globalThis.devicePixelRatio;
  const isWhole = look.scale === null;
  const isPixels = isAtPixels(look, pixel);
  return (
    <fieldset
      aria-label="Zoom"
      className={`m-0 flex min-w-0 items-center border-0 p-0 ${className}`}
    >
      <button
        aria-keyshortcuts="Z"
        aria-pressed={isWhole}
        className={tool}
        onClick={() => onLook(() => whole)}
        onMouseDown={keepFocus}
        title="See the whole picture (Z)"
        type="button"
      >
        <Minimize aria-hidden="true" size={iconSize} />
        Fit
      </button>
      <button
        aria-keyshortcuts="Z"
        aria-pressed={isPixels}
        className={tool}
        onClick={() => onLook(atPixels(pixel))}
        onMouseDown={keepFocus}
        title="One pixel of the picture to each of the screen (Z). The wheel zooms too, and a drag moves the picture."
        type="button"
      >
        <Maximize aria-hidden="true" size={iconSize} />
        Full size
      </button>
      {look.scale === null || isPixels ? null : (
        <span className="type-edge tabular px-2 text-quiet">
          {Math.round((look.scale / pixel) * percent)}%
        </span>
      )}
    </fieldset>
  );
};
