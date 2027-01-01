import { mobileDeviceTag } from '@davidvornholt/browser-testing/playwright-config';
import { expect, test } from '@playwright/test';
import { drag, swipe, wheelIn } from './gestures.ts';
import {
  comparison,
  mouseComparison,
  twoComparison,
} from './made-up/comparison.ts';
import { type Page, pressed, scan, title } from './page.ts';

// Comparing the edits that image models made of the same photos, blind: the
// owner sees which model made which only once every photo is answered.

const question = 'Which edits would you keep, and which is best?';
const otherModel = 'openai/gpt-image-2.6@high';
const cameraName = 'The camera’s crop';

/** A copy of a picture at a width, rather than its file. */
const aCopy = /width=/u;

const fullScreenName = /, full screen$/u;
const nextVersion = /^Next version/u;

const fullScreen = (page: Page) =>
  page.getByRole('dialog', { name: fullScreenName });

/** Which picture the label in the corner says is on screen, and its marks. */
const label = (page: Page) => fullScreen(page).locator('[aria-live] .sr-only');

/** A button full screen that is pressed. */
const lit = (page: Page, name: string) =>
  fullScreen(page).getByRole('button', { name, pressed: true });

/** Where the picture on screen lies, which turning must not move. */
const placeOf = (page: Page) =>
  fullScreen(page).locator('img:visible').boundingBox();

/** The file the picture on screen is shown from, once it is the file itself. */
const fileOf = async (page: Page) => {
  const src = fullScreen(page).locator('img:visible');
  await expect(src).not.toHaveAttribute('src', aCopy);
  return src.getAttribute('src');
};

/** Lets the page draw what the last key changed. */
const drawn = (page: Page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));

const isWholeScreen = (page: Page) =>
  page.evaluate(() => document.fullscreenElement?.role === 'dialog');

type Holding = {
  saves: number;
  letGo: () => void;
};

/**
 * Counts the page's saves and holds them until `letGo` is called, inside the
 * page. Playwright's `route` and `request` event both missed a save now and
 * then, which let it through unheld and uncounted (issue #158).
 */
const holdSaves = (page: Page) =>
  page.evaluate(() => {
    const send = globalThis.fetch;
    let letGo: () => void = () => undefined;
    const held = new Promise<void>((done) => {
      letGo = done;
    });
    const holding: Holding = { saves: 0, letGo };
    Object.assign(globalThis, { holding });
    const holdingSend = async (...args: Parameters<typeof send>) => {
      if (args[1]?.method === 'POST') {
        holding.saves += 1;
        await held;
      }
      return send(...args);
    };
    globalThis.fetch = Object.assign(holdingSend, send);
  });

const savesOf = (page: Page) =>
  page.evaluate(
    () => (globalThis as unknown as { holding: Holding }).holding.saves,
  );

const letSavesGo = (page: Page) =>
  page.evaluate(() =>
    (globalThis as unknown as { holding: Holding }).holding.letGo(),
  );

/**
 * Marks edit A of the first photo best, full screen, past two ways a mark
 * could go astray: while the camera's crop is held in its place, which is
 * then on screen, and while the best is being saved, which would put the
 * marks back as they were.
 */
const marksBestFullScreen = async (page: Page) => {
  await holdSaves(page);
  await page.keyboard.down('Space');
  await expect(label(page)).toHaveText(cameraName);
  await page.keyboard.press('Enter');
  await page.keyboard.press('k');
  await page.keyboard.up('Space');
  await expect(label(page)).toHaveText('Edit A, kept');
  expect(await savesOf(page)).toBe(0);

  await page.keyboard.press('Enter');
  await expect.poll(() => savesOf(page)).toBe(1);
  await page.keyboard.press('b');
  await page.keyboard.press('k');
  await drawn(page);
  await expect(lit(page, 'Keep edit B')).toHaveCount(0);
  await letSavesGo(page);
  await page.keyboard.press('a');
  await expect(lit(page, 'Best: edit A')).toBeVisible();
  await page.keyboard.press('b');
  await expect(lit(page, 'Keep edit B')).toHaveCount(0);
  await page.keyboard.press('a');
  expect(await savesOf(page)).toBe(1);
};

test('judges the edits of two photos blind, then shows which model did best', async ({
  page,
}) => {
  await page.goto(`/?edits=${comparison}`);
  await expect(title(page)).toHaveText(question);
  await expect(page.getByText('Photo 1 of 2')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Edit C' })).toBeVisible();
  await expect(page.getByText(otherModel)).toHaveCount(0);
  await scan(page);
  // The list of keys has only those that work where it is opened.
  await page.keyboard.press('?');
  const keys = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(keys).toContainText('Back to the albums');
  await expect(keys).not.toContainText('Keep the edit on screen');
  await page.keyboard.press('?');
  await expect(keys).toBeHidden();

  // One edit fills the screen, and the others take its place as they are
  // turned to, as closely looked at and at the same spot.
  await page.keyboard.press('b');
  await expect(fullScreen(page)).toBeVisible();
  await expect(label(page)).toHaveText('Edit B');
  await expect.poll(() => isWholeScreen(page)).toBe(true);
  const fitted = await placeOf(page);
  const fileB = await fileOf(page);
  await fullScreen(page)
    .getByRole('img', { name: 'Edit B' })
    .click({ position: { x: 500, y: 300 } });
  await expect.poll(() => placeOf(page)).not.toEqual(fitted);
  const zoomed = await placeOf(page);
  await page.keyboard.press('ArrowRight');
  await expect(label(page)).toHaveText('Edit C');
  expect(await placeOf(page)).toEqual(zoomed);
  expect(await fileOf(page)).not.toBe(fileB);
  await page.keyboard.press('0');
  await expect(label(page)).toHaveText(cameraName);
  expect(await placeOf(page)).toEqual(zoomed);
  await page.keyboard.press('a');
  await expect(label(page)).toHaveText('Edit A');
  expect(await placeOf(page)).toEqual(zoomed);
  await page.keyboard.down('Space');
  await expect(label(page)).toHaveText(cameraName);
  await page.keyboard.up('Space');
  await expect(label(page)).toHaveText('Edit A');
  await page.keyboard.press('k');
  await expect(label(page)).toHaveText('Edit A, kept');
  await expect(lit(page, 'Keep edit A')).toBeVisible();
  await scan(page);

  // To the other photo and back, still full screen, with the mark kept.
  await page.keyboard.press('Shift+ArrowRight');
  await expect(fullScreen(page)).toContainText('Photo 2 of 2');
  await expect(label(page)).toHaveText('Edit A');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(fullScreen(page)).toContainText('Photo 1 of 2');

  await marksBestFullScreen(page);
  await expect(label(page)).toHaveText('Edit A, kept, best');
  await expect(fullScreen(page)).toContainText('Photo 1 of 2');

  // Back to all of them, marked the same.
  await page.keyboard.press('Escape');
  await expect(fullScreen(page)).toBeHidden();
  expect(await isWholeScreen(page)).toBe(false);
  await expect(
    page.getByRole('button', { name: 'Show Edit A full screen, kept' }),
  ).toBeFocused();
  await expect(pressed(page, 'Keep edit A')).toBeVisible();
  await expect(pressed(page, 'Best: edit A')).toBeVisible();
  await scan(page);

  // A mark made before the best is chosen outlasts a reload.
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.getByText('Photo 2 of 2')).toBeVisible();
  await page.getByRole('button', { name: 'Keep edit B' }).click();
  await page.reload();
  await expect(page.getByText('Photo 2 of 2')).toBeVisible();
  await expect(pressed(page, 'Keep edit B')).toBeVisible();
  await page.keyboard.press('Backspace');
  await expect(pressed(page, 'Best: edit A')).toBeVisible();
  await page.keyboard.press('n');
  await expect(page.getByText('Photo 2 of 2')).toBeVisible();

  await page.getByRole('button', { name: 'None beats the camera' }).click();
  await expect(title(page)).toHaveText('All 2 photos are judged.');
  await expect(page.getByRole('table')).toContainText(otherModel);
  await scan(page);
});

test(
  'turns to another edit full screen with a finger, and marks it',
  {
    tag: mobileDeviceTag,
  },
  async ({ page }) => {
    await page.goto(`/?edits=${twoComparison}`);
    await expect(title(page)).toHaveText(question);
    await page.getByRole('button', { name: 'Show Edit A full screen' }).click();
    await expect(label(page)).toHaveText('Edit A');
    await scan(page);

    const size = page.viewportSize() ?? { width: 0, height: 0 };
    const middle = { x: size.width / 2, y: size.height / 2 };
    await swipe(
      page,
      { ...middle, x: middle.x + 100 },
      {
        ...middle,
        x: middle.x - 100,
      },
    );
    await expect(label(page)).toHaveText('Edit B');
    await swipe(
      page,
      { ...middle, x: middle.x - 100 },
      {
        ...middle,
        x: middle.x + 100,
      },
    );
    await expect(label(page)).toHaveText('Edit A');
    await fullScreen(page)
      .getByRole('button', { name: 'Next version' })
      .click();
    await expect(label(page)).toHaveText('Edit B');
    await fullScreen(page).getByRole('button', { name: 'Show Edit A' }).click();
    await expect(label(page)).toHaveText('Edit A');

    await fullScreen(page).getByRole('button', { name: 'Keep edit A' }).click();
    await expect(label(page)).toHaveText('Edit A, kept');
    await fullScreen(page)
      .getByRole('button', { name: 'Back to all pictures' })
      .click();
    await expect(fullScreen(page)).toBeHidden();
    await expect(pressed(page, 'Keep edit A')).toBeVisible();
    await scan(page);

    // On the narrowest screens the versions wrap rather than run off it.
    const narrow = 160;
    await page.setViewportSize({ width: narrow, height: size.height });
    await page.getByRole('button', { name: 'Show Edit A full screen' }).click();
    const thumbnails = fullScreen(page)
      .getByRole('list', { name: 'Versions of this photo' })
      .getByRole('button');
    await expect(thumbnails).toHaveCount(3);
    for (const thumbnail of await thumbnails.all()) {
      const box = await thumbnail.boundingBox();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(narrow);
    }
  },
);

/**
 * Zooms with the wheel and moves with a drag, then switches versions with
 * the thumbnails and the arrows, which keep the zoom, and fits again.
 */
const zoomsAndSwitches = async (
  page: Page,
  fitted: Awaited<ReturnType<typeof placeOf>>,
) => {
  await wheelIn(page, fullScreen(page).getByRole('img', { name: 'Edit B' }));
  await expect.poll(() => placeOf(page)).not.toEqual(fitted);
  await expect(lit(page, 'Fit')).toHaveCount(0);
  const zoomed = await placeOf(page);
  await drag(page, fullScreen(page).getByRole('img', { name: 'Edit B' }), {
    x: 60,
    y: 40,
  });
  await expect.poll(() => placeOf(page)).not.toEqual(zoomed);
  const moved = await placeOf(page);
  await fullScreen(page).getByRole('button', { name: 'Show Edit A' }).click();
  await expect(label(page)).toHaveText('Edit A');
  expect(await placeOf(page)).toEqual(moved);
  await fullScreen(page)
    .getByRole('button', { name: 'Show The camera’s crop' })
    .click();
  await expect(label(page)).toHaveText(cameraName);
  expect(await placeOf(page)).toEqual(moved);
  await fullScreen(page).getByRole('button', { name: nextVersion }).click();
  await expect(label(page)).toHaveText('Edit A');
  await fullScreen(page).getByRole('button', { name: nextVersion }).click();
  await expect(label(page)).toHaveText('Edit B');
  expect(await placeOf(page)).toEqual(moved);
  await fullScreen(page).getByRole('button', { name: 'Fit' }).click();
  await expect.poll(() => placeOf(page)).toEqual(fitted);
  await expect(lit(page, 'Fit')).toBeVisible();
};

/** Holds the camera's crop in place, and marks edit B with the buttons. */
const marksWithButtons = async (page: Page) => {
  // The camera's crop shows in place for as long as its button is held.
  await fullScreen(page)
    .getByRole('button', { name: 'Hold for the camera' })
    .hover();
  await page.mouse.down();
  await expect(label(page)).toHaveText(cameraName);
  await page.mouse.up();
  await expect(label(page)).toHaveText('Edit B');

  // Keep and Best mark the version on screen, and show it on its thumbnail.
  await fullScreen(page).getByRole('button', { name: 'Keep edit B' }).click();
  await expect(lit(page, 'Keep edit B')).toBeVisible();
  await expect(
    fullScreen(page).getByRole('button', { name: 'Show Edit B, kept' }),
  ).toBeVisible();
  await fullScreen(page).getByRole('button', { name: 'Keep edit B' }).click();
  await expect(lit(page, 'Keep edit B')).toHaveCount(0);
  await fullScreen(page).getByRole('button', { name: 'Best: edit B' }).click();
  await expect(lit(page, 'Best: edit B')).toBeVisible();
  await expect(lit(page, 'Keep edit B')).toBeVisible();
  await expect(
    fullScreen(page).getByRole('button', { name: 'Show Edit B, kept, best' }),
  ).toBeVisible();
  await expect(
    fullScreen(page).getByText('Answered', { exact: true }),
  ).toBeVisible();
};

test('judges the edits of two photos with the mouse alone', async ({
  page,
}) => {
  await page.goto(`/?edits=${mouseComparison}`);
  await expect(title(page)).toHaveText(question);
  await expect(page.getByText('Needs a best to count')).toBeVisible();

  // A click anywhere on a picture shows it full screen.
  await page.getByRole('img', { name: 'Edit B' }).click();
  await expect(label(page)).toHaveText('Edit B');
  await expect.poll(() => isWholeScreen(page)).toBe(true);
  await zoomsAndSwitches(page, await placeOf(page));
  await marksWithButtons(page);
  await scan(page);

  // The keys are a click away, for whoever wants them.
  await fullScreen(page)
    .getByRole('button', { name: 'Keyboard shortcuts' })
    .click();
  const keys = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(keys).toBeVisible();
  await scan(page);
  // Enter closes the list rather than answering.
  await page.keyboard.press('Enter');
  await expect(keys).toBeHidden();

  // The next photo is a step of its own, in the top bar, and leads on to
  // the results once each photo has a best.
  await fullScreen(page).getByRole('button', { name: 'Next photo' }).click();
  await expect(fullScreen(page)).toContainText('Photo 2 of 2');
  // A click leaves the keyboard on the picture, so Enter answers rather
  // than going to the next photo again.
  await expect(fullScreen(page)).toBeFocused();
  await expect(
    fullScreen(page).getByText('Needs a best to count'),
  ).toBeVisible();
  await expect(label(page)).toHaveText('Edit B');
  await fullScreen(page)
    .getByRole('button', { name: 'Show The camera’s crop' })
    .click();
  await expect(
    fullScreen(page).getByRole('button', { name: 'Keep', exact: true }),
  ).toBeDisabled();
  await fullScreen(page)
    .getByRole('button', { name: 'No edit beats the camera' })
    .click();
  await expect(lit(page, 'No edit beats the camera')).toBeVisible();
  await expect(label(page)).toHaveText(`${cameraName}, no edit beats it`);
  await fullScreen(page)
    .getByRole('button', { name: 'Previous photo' })
    .click();
  await expect(fullScreen(page)).toContainText('Photo 1 of 2');
  await fullScreen(page)
    .getByRole('button', { name: 'Back to all pictures' })
    .click();
  await expect(fullScreen(page)).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Show Edit B full screen, kept, best' }),
  ).toBeVisible();
  await scan(page);
  await page
    .getByRole('button', { name: 'All answered: see the results' })
    .click();
  await expect(title(page)).toHaveText('All 2 photos are judged.');
  await expect(page.getByRole('table')).toContainText(
    'vertex/made-up-image@medium',
  );
});
