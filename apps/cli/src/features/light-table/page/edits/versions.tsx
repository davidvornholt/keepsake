import { ChevronLeft, ChevronRight } from 'lucide-react';
import { pictureWidths } from '../../contract.ts';
import { Thumb } from '../ui/placed.tsx';
import type { One, Shown } from './answering.ts';
import { keepFocus } from './keyboard.ts';
import { marksOf, saidOf } from './marked.ts';
import { Badges } from './marks.tsx';
import { type Comparing, cameraKey } from './use-comparing.ts';

// Switching between the versions of one photo full screen: the camera's crop
// and the edits as small pictures that stay in sight, and arrows at the
// sides of the picture. Neither leaves the photo.

const [small] = pictureWidths;

const keyOf = (one: One) => (one.shown === 'camera' ? cameraKey : one.shown);

/** The versions of the photo as small pictures, each with its marks. */
export const Strip = ({
  pictures,
  shown,
  isHeld,
  comparing,
}: {
  readonly pictures: ReadonlyArray<One>;
  /** The version chosen, whose marks the buttons beside set. */
  readonly shown: Shown;
  /** Whether the camera's crop is held on screen in its place. */
  readonly isHeld: boolean;
  readonly comparing: Comparing;
}) => (
  <ul
    aria-label="Versions of this photo"
    className="flex max-w-full flex-wrap justify-center gap-1.5"
  >
    {pictures.map((one) => {
      const marked = marksOf(one, comparing);
      const isChosen = shown === one.shown;
      const isHeldUp = isHeld && one.shown === 'camera' && !isChosen;
      return (
        <li key={one.shown}>
          <button
            aria-keyshortcuts={keyOf(one)}
            aria-pressed={isChosen}
            className="group flex flex-col items-center gap-1 px-0.5 pt-1 text-quiet transition-colors duration-150 hover:text-lamp aria-pressed:text-lamp"
            onClick={() => comparing.show(one.shown)}
            onMouseDown={keepFocus}
            title={`${one.name} (${keyOf(one)})`}
            type="button"
          >
            <span
              className={`relative block h-9 w-12 bg-sheet outline-2 outline-offset-2 transition-[outline-color,opacity] duration-150 sm:h-12 sm:w-[4.5rem] ${
                isChosen
                  ? 'outline-lamp'
                  : `opacity-70 group-hover:opacity-100 ${
                      isHeldUp
                        ? 'outline-dashed outline-quiet'
                        : 'outline-transparent'
                    }`
              }`}
            >
              <Thumb
                className="size-full"
                picture={one.picture}
                width={small}
              />
              <span className="absolute top-0 right-0">
                <Badges isSmall={true} marked={marked} one={one} />
              </span>
            </span>
            <span className="sr-only">Show {saidOf(one, marked)}</span>
            <span aria-hidden="true" className="type-label text-xs">
              {one.short}
            </span>
          </button>
        </li>
      );
    })}
  </ul>
);

const arrow =
  'absolute top-1/2 z-10 grid h-20 w-11 -translate-y-1/2 place-items-center bg-ground text-print transition-colors duration-150 hover:bg-raised hover:text-lamp sm:w-12';

/** The arrows at the sides of the picture, to the version before and after. */
export const Arrows = ({
  comparing,
  before,
  after,
}: {
  readonly comparing: Comparing;
  readonly before: One | undefined;
  readonly after: One | undefined;
}) => (
  <>
    <button
      aria-keyshortcuts="ArrowLeft"
      aria-label={`Previous version: ${before?.name ?? ''}`}
      className={`${arrow} left-0`}
      onClick={() => comparing.turn(-1)}
      onMouseDown={keepFocus}
      title={`Previous version: ${before?.name ?? ''} (←)`}
      type="button"
    >
      <ChevronLeft aria-hidden="true" size={30} />
    </button>
    <button
      aria-keyshortcuts="ArrowRight"
      aria-label={`Next version: ${after?.name ?? ''}`}
      className={`${arrow} right-0`}
      onClick={() => comparing.turn(1)}
      onMouseDown={keepFocus}
      title={`Next version: ${after?.name ?? ''} (→)`}
      type="button"
    >
      <ChevronRight aria-hidden="true" size={30} />
    </button>
  </>
);
