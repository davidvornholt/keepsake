import type { Page } from './page.ts';

type Locator = ReturnType<Page['locator']>;

// What a mouse and a finger do on the page, beyond a click.

const middleOf = async (target: Locator) => {
  const box = await target.boundingBox();
  if (box === null) {
    throw new Error('The picture isn’t on screen.');
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** Turns the wheel over a picture, as to zoom in. */
export const wheelIn = async (page: Page, picture: Locator) => {
  const at = await middleOf(picture);
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, -900);
};

/** Drags a picture by so many pixels with the mouse. */
export const drag = async (
  page: Page,
  picture: Locator,
  by: { readonly x: number; readonly y: number },
) => {
  const from = await middleOf(picture);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 5 });
  await page.mouse.up();
};

/** A finger moving across the screen from one point to another. */
export const swipe = async (
  page: Page,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
) => {
  const session = await page.context().newCDPSession(page);
  const steps = 6;
  const touch = (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    at: typeof from | null,
  ) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: at === null ? [] : [{ x: at.x, y: at.y }],
    });
  await touch('touchStart', from);
  for (let step = 1; step <= steps; step += 1) {
    await touch('touchMove', {
      x: from.x + ((to.x - from.x) * step) / steps,
      y: from.y + ((to.y - from.y) * step) / steps,
    });
  }
  await touch('touchEnd', null);
  await session.detach();
};
