import { Check } from 'lucide-react';
import { tilesFor } from '../rate/grid.ts';
import type { Rect } from '../sheet/layout.ts';
import { quietButton } from '../ui/classes.ts';
import { Key } from '../ui/controls.tsx';
import { Placed } from '../ui/placed.tsx';
import { type One, picturesOf, sizeOf } from './answering.ts';
import { Frame } from './frame.tsx';
import { type Comparing, cameraKey } from './use-comparing.ts';

// The camera's crop and the edits of a photo side by side, all of them looked
// at as closely and at the same part.

const gap = 8;
/** The strip below each picture, with its name. */
const strip = 36;
const pad = 12;
const iconSize = 16;

type Size = { readonly width: number; readonly height: number };

/** The name below a picture, which shows it full screen. */
const Caption = ({
  one,
  rect,
  isKept,
  onShow,
}: {
  readonly one: One;
  readonly rect: Rect;
  readonly isKept: boolean;
  readonly onShow: () => void;
}) => {
  const isCamera = one.shown === 'camera';
  const name = isCamera ? 'the camera’s crop' : one.name;
  return (
    <Placed className="flex items-start" rect={rect}>
      <button
        aria-keyshortcuts={isCamera ? cameraKey : one.shown}
        className={`${quietButton} h-9 min-w-0 px-1 text-[0.8125rem]`}
        data-shows={one.shown}
        onClick={onShow}
        type="button"
      >
        <span className="sr-only">
          {`Show ${name} full screen${isKept ? ', kept' : ''}`}
        </span>
        <span aria-hidden="true" className="truncate">
          {one.short}
          {one.model === null ? null : ` · ${one.model}`}
        </span>
        {isKept ? <Check aria-hidden="true" size={iconSize} /> : null}
        <Key>{isCamera ? cameraKey : one.shown}</Key>
      </button>
    </Placed>
  );
};

type Props = {
  readonly comparing: Comparing;
  readonly space: Size;
};

export const Pictures = ({ comparing, space }: Props) => {
  const { photo, look, setLook, kept } = comparing;
  if (photo === undefined) {
    return null;
  }
  const pictures = picturesOf(photo);
  const size = sizeOf(pictures);
  const tiles = tilesFor(
    pictures.map(() => size.width / size.height),
    space,
    { gap, strip, pad },
  );
  return (
    <ol aria-label="The camera’s crop and the edits" className="contents">
      {pictures.map((one, at) => {
        const rect = tiles.photos[at];
        const below = tiles.below[at];
        return rect === undefined || below === undefined ? null : (
          <li className="contents" key={`${photo.photo}:${one.shown}`}>
            <Frame
              look={look}
              name={one.name}
              onLook={setLook}
              pictures={[{ id: one.shown, picture: one.picture }]}
              rect={rect}
              seen={one.shown}
              size={size}
            />
            <Caption
              isKept={kept.has(one.shown)}
              one={one}
              onShow={() => comparing.show(one.shown)}
              rect={below}
            />
          </li>
        );
      })}
    </ol>
  );
};
