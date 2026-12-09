import { Check } from 'lucide-react';
import { tilesFor } from '../rate/grid.ts';
import type { Rect } from '../sheet/layout.ts';
import { quietButton } from '../ui/classes.ts';
import { Key } from '../ui/controls.tsx';
import { Placed } from '../ui/placed.tsx';
import { cameraName, type One, picturesOf } from './answering.ts';
import { Frame } from './frame.tsx';
import type { Comparing } from './use-comparing.ts';

// The camera's crop and the edits of a photo: side by side, or one of them
// large. All of them are looked at as closely and at the same part.

const gap = 8;
/** The strip below each picture, with its name. */
const strip = 36;
const pad = 12;
const iconSize = 16;

type Size = { readonly width: number; readonly height: number };

/** The size all of them are shown in: that of the largest. */
const sizeOf = (pictures: ReadonlyArray<One>): Size =>
  pictures.reduce<Size>(
    (largest, { picture }) =>
      picture.width > largest.width ? picture : largest,
    { width: 1, height: 1 },
  );

/** The name below a picture, which shows it large. */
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
        className={`${quietButton} h-9 min-w-0 px-1 text-[0.8125rem]`}
        onClick={onShow}
        type="button"
      >
        <span className="sr-only">
          {`Show ${name} large${isKept ? ', kept' : ''}`}
        </span>
        <span aria-hidden="true" className="truncate">
          {one.short}
          {one.model === null ? null : ` · ${one.model}`}
        </span>
        {isKept ? <Check aria-hidden="true" size={iconSize} /> : null}
        {isCamera ? null : <Key>{one.shown}</Key>}
      </button>
    </Placed>
  );
};

type Props = {
  readonly comparing: Comparing;
  readonly space: Size;
  readonly isHeld: boolean;
};

export const Pictures = ({ comparing, space, isHeld }: Props) => {
  const { photo, shown, look, setLook, kept } = comparing;
  if (photo === undefined) {
    return null;
  }
  const pictures = picturesOf(photo);
  const size = sizeOf(pictures);
  const large = pictures.find((one) => one.shown === shown);
  if (large !== undefined) {
    const under = large.shown === 'camera' ? null : photo.camera;
    const isUnder = isHeld && under !== null;
    return (
      <Frame
        key={`${photo.photo}:${large.shown}`}
        look={look}
        name={isUnder ? cameraName : large.name}
        onLook={setLook}
        picture={large.picture}
        rect={{
          x: pad,
          y: 0,
          w: Math.max(1, space.width - pad * 2),
          h: Math.max(1, space.height),
        }}
        size={size}
        isUnder={isUnder}
        under={under}
      />
    );
  }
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
              picture={one.picture}
              rect={rect}
              size={size}
              isUnder={false}
              under={null}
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
