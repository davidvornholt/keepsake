import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { Picture } from '../../contract.ts';
import { blurOf } from '../data/pictures.ts';
import { usePicture } from '../photo/use-picture.ts';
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
// done to one look is done to all of them.

/** How far a pointer moves before a click becomes a drag, in pixels. */
const dragFrom = 4;
/** How much one step of the wheel zooms. */
const wheelStep = 1.0015;

type Size = { readonly width: number; readonly height: number };

type Props = {
  readonly picture: Picture;
  /** Shown in its place while `isUnder` is true, from the same pixels on. */
  readonly under: Picture | null;
  readonly isUnder: boolean;
  /** The size all pictures of the photo are shown in. */
  readonly size: Size;
  readonly rect: Rect;
  readonly name: string;
  readonly look: Look;
  readonly onLook: (change: (look: Look) => Look) => void;
};

type Drag = {
  readonly pointer: number;
  x: number;
  y: number;
  isMoving: boolean;
};

/** The picture's place, at the pixels of the screen it covers. */
const Layer = ({
  picture,
  place,
  isHidden = false,
}: {
  readonly picture: Picture;
  readonly place: ReturnType<typeof placeOf>;
  readonly isHidden?: boolean;
}) => {
  const src = usePicture(picture, place.width * globalThis.devicePixelRatio);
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
  picture,
  under,
  isUnder,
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
        className={`relative size-full touch-none select-none ${
          look.scale === null ? 'cursor-zoom-in' : 'cursor-grab'
        } ${isDragging ? 'cursor-grabbing' : ''}`}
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
          if (was !== null && !was.isMoving) {
            const at = pointIn(event);
            onLook((before) => toggled(before, at, sizes));
          }
        }}
        ref={frameRef}
        role="img"
      >
        {under === null ? null : <Layer picture={under} place={place} />}
        <Layer isHidden={isUnder} picture={picture} place={place} />
      </div>
    </Placed>
  );
};
