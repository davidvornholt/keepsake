import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { Picture } from '../../contract.ts';
import { blurOf } from '../data/pictures.ts';
import { useFile, usePicture } from '../photo/use-picture.ts';
import type { Rect } from '../sheet/layout.ts';
import { Img, Placed } from '../ui/placed.tsx';
import {
  type Look,
  moved,
  placeOf,
  type Sizes,
  toggled,
  zoomedTo,
} from './zoom.ts';

// A picture in a frame that is dragged and zoomed like the others: what is
// done to one look is done to all of them. A frame can hold several pictures
// in the same place, one of them seen, so that turning to another moves
// nothing and waits for nothing.

/** How far a pointer moves before a click becomes a drag, in pixels. */
const dragFrom = 4;
/** How far a finger moves sideways over the whole picture to turn to another. */
const swipeFrom = 48;
/** How much one step of the wheel zooms. */
const wheelStep = 1.0015;

type Size = { readonly width: number; readonly height: number };

/** A picture the frame holds, by what it is. */
export type Layered = { readonly id: string; readonly picture: Picture };

type Props = {
  readonly pictures: ReadonlyArray<Layered>;
  /** The id of the picture seen; the others wait unseen in the same place. */
  readonly seen: string;
  /** Whether the pictures are shown from their files, at every pixel they have. */
  readonly isFull?: boolean;
  /** A finger moved sideways over the whole picture: to the one after, or before. */
  readonly onSwipe?: (by: -1 | 1) => void;
  /** A click on the picture opens it, rather than zooming. */
  readonly onOpen?: () => void;
  /** The size all pictures of the photo are shown in. */
  readonly size: Size;
  readonly rect: Rect;
  readonly name: string;
  readonly look: Look;
  readonly onLook: (change: (look: Look) => Look) => void;
};

type Drag = {
  readonly pointer: number;
  readonly isMouse: boolean;
  readonly from: { readonly x: number; readonly y: number };
  x: number;
  y: number;
  isMoving: boolean;
};

/** Which way a finger swept sideways over the picture, if it did. */
const swipeOf = (
  drag: Drag,
  to: { readonly clientX: number; readonly clientY: number },
): -1 | 1 | null => {
  const by = to.clientX - drag.from.x;
  const isSideways =
    Math.abs(by) > swipeFrom &&
    Math.abs(by) > Math.abs(to.clientY - drag.from.y);
  if (drag.isMouse || !isSideways) {
    return null;
  }
  return by < 0 ? 1 : -1;
};

/** What the pointer looks like over the picture, by what a click or drag does. */
const cursorOf = (look: Look, opens: boolean, isDragging: boolean) => {
  if (isDragging) {
    return 'cursor-grabbing';
  }
  if (look.scale !== null) {
    return 'cursor-grab';
  }
  return opens ? 'cursor-pointer' : 'cursor-zoom-in';
};

/** The picture's place, at the pixels of the screen it covers. */
const Layer = ({
  picture,
  place,
  isHidden,
  isFull,
}: {
  readonly picture: Picture;
  readonly place: ReturnType<typeof placeOf>;
  readonly isHidden: boolean;
  readonly isFull: boolean;
}) => {
  const copy = usePicture(picture, place.width * globalThis.devicePixelRatio);
  // The file itself shows what a copy may smooth over, such as artifacts.
  const file = useFile(isFull ? picture : null, true);
  const src = file ?? copy;
  return (
    <Placed
      blur={blurOf(picture)}
      className={isHidden ? 'invisible' : ''}
      rect={{ x: place.left, y: place.top, w: place.width, h: place.height }}
    >
      {src === null ? null : <Img className="size-full" src={src} />}
    </Placed>
  );
};

export const Frame = ({
  pictures,
  seen,
  isFull = false,
  onSwipe,
  onOpen,
  size,
  rect,
  name,
  look,
  onLook,
}: Props) => {
  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const sizes: Sizes = {
    picture: size,
    frame: { width: rect.w, height: rect.h },
    pixel: 1 / globalThis.devicePixelRatio,
  };
  const place = placeOf(look, size, sizes.frame);
  const pointIn = (event: { clientX: number; clientY: number }) => {
    const box = frameRef.current?.getBoundingClientRect();
    return {
      x: event.clientX - (box?.left ?? 0),
      y: event.clientY - (box?.top ?? 0),
    };
  };

  const onWheel = useEffectEvent((event: WheelEvent) => {
    event.preventDefault();
    const at = pointIn(event);
    onLook((before) => {
      const now =
        before.scale ?? placeOf(before, size, sizes.frame).width / size.width;
      return zoomedTo(before, now * wheelStep ** -event.deltaY, at, sizes);
    });
  });
  useEffect(() => {
    const element = frameRef.current;
    // Only a listener that isn't passive may keep the page from scrolling.
    element?.addEventListener('wheel', onWheel, { passive: false });
    return () => element?.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <Placed className="overflow-hidden bg-sheet" rect={rect}>
      <div
        aria-label={name}
        className={`relative size-full touch-none select-none ${cursorOf(
          look,
          onOpen !== undefined,
          isDragging,
        )}`}
        onPointerCancel={() => {
          dragRef.current = null;
          setIsDragging(false);
        }}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) {
            return;
          }
          event.currentTarget.setPointerCapture(event.pointerId);
          dragRef.current = {
            pointer: event.pointerId,
            isMouse: event.pointerType === 'mouse',
            from: { x: event.clientX, y: event.clientY },
            x: event.clientX,
            y: event.clientY,
            isMoving: false,
          };
        }}
        onPointerMove={(event) => {
          const now = dragRef.current;
          if (now === null || now.pointer !== event.pointerId) {
            return;
          }
          const by = { x: event.clientX - now.x, y: event.clientY - now.y };
          if (!now.isMoving && Math.hypot(by.x, by.y) < dragFrom) {
            return;
          }
          if (!now.isMoving) {
            now.isMoving = true;
            setIsDragging(true);
          }
          now.x = event.clientX;
          now.y = event.clientY;
          onLook((before) => moved(before, by, size, sizes.frame));
        }}
        onPointerUp={(event) => {
          const was = dragRef.current;
          dragRef.current = null;
          setIsDragging(false);
          if (was === null) {
            return;
          }
          if (!was.isMoving) {
            if (onOpen !== undefined) {
              onOpen();
              return;
            }
            const at = pointIn(event);
            onLook((before) => toggled(before, at, sizes));
            return;
          }
          // Over the whole picture a finger's drag moves nothing, so it
          // turns. A mouse has the arrows and the strip for that.
          const by = swipeOf(was, event);
          if (onSwipe !== undefined && look.scale === null && by !== null) {
            onSwipe(by);
          }
        }}
        ref={frameRef}
        role="img"
      >
        {pictures.map(({ id, picture }) => (
          <Layer
            isFull={isFull}
            isHidden={id !== seen}
            key={id}
            picture={picture}
            place={place}
          />
        ))}
      </div>
    </Placed>
  );
};
