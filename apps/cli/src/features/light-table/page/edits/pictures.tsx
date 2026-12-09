import { Maximize2 } from 'lucide-react';
import { tilesFor } from '../rate/grid.ts';
import type { Rect } from '../sheet/layout.ts';
import { quietButton } from '../ui/classes.ts';
import { Placed } from '../ui/placed.tsx';
import { type One, picturesOf, sizeOf } from './answering.ts';
import { Frame } from './frame.tsx';
import { type Marked, marksOf, saidOf } from './marked.ts';
import { Badges } from './marks.tsx';
import { type Comparing, cameraKey } from './use-comparing.ts';

// The camera's crop and the edits of a photo side by side, all of them looked
// at as closely and at the same part. A click on one shows it full screen.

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
  marked,
  onShow,
}: {
  readonly one: One;
  readonly rect: Rect;
  readonly marked: Marked;
  readonly onShow: () => void;
}) => {
  const isCamera = one.shown === 'camera';
  const key = isCamera ? cameraKey : one.shown;
  const name = isCamera ? 'the camera’s crop' : one.name;
  const marks = saidOf(one, marked).slice(one.name.length);
  return (
    <Placed className="flex items-start" rect={rect}>
      <button
        aria-keyshortcuts={key}
        className={`${quietButton} h-9 min-w-0 px-1 text-[0.8125rem]`}
        data-shows={one.shown}
        onClick={onShow}
        title={`Show ${one.name} full screen (${key})`}
        type="button"
      >
        <span className="sr-only">{`Show ${name} full screen${marks}`}</span>
        <span aria-hidden="true" className="truncate">
          {one.short}
          {one.model === null ? null : ` · ${one.model}`}
        </span>
        <Maximize2 aria-hidden="true" size={iconSize} />
      </button>
    </Placed>
  );
};

type Props = {
  readonly comparing: Comparing;
  readonly space: Size;
};

export const Pictures = ({ comparing, space }: Props) => {
  const { photo, look, setLook } = comparing;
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
        if (rect === undefined || below === undefined) {
          return null;
        }
        const marked = marksOf(one, comparing);
        return (
          <li className="contents" key={`${photo.photo}:${one.shown}`}>
            <Frame
              look={look}
              name={one.name}
              onLook={setLook}
              onOpen={() => comparing.show(one.shown)}
              pictures={[{ id: one.shown, picture: one.picture }]}
              rect={rect}
              seen={one.shown}
              size={size}
            />
            <Placed
              className="pointer-events-none flex items-start"
              rect={{ ...rect, h: 0 }}
            >
              <Badges marked={marked} one={one} />
            </Placed>
            <Caption
              marked={marked}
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
