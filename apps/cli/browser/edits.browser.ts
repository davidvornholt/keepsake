import { expect, test } from '@playwright/test';
import { comparison } from './made-up/comparison.ts';
import { pressed, scan, title } from './page.ts';

// Comparing the edits that image models made of the same photos, blind: the
// owner sees which model made which only once every photo is answered.

const question = 'Which edits would you keep, and which is best?';
const otherModel = 'openai/gpt-image-2.6@high';
const fullSize = /^Full size/u;

test('judges the edits of two photos blind, then shows which model did best', async ({
  page,
}) => {
  await page.goto(`/?edits=${comparison}`);
  await expect(title(page)).toHaveText(question);
  await expect(page.getByText('Photo 1 of 2')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Edit C' })).toBeVisible();
  await expect(page.getByText(otherModel)).toHaveCount(0);
  await scan(page);

  // One edit large, at its own pixels, with the camera's crop held in place.
  await page.keyboard.press('b');
  await expect(page.getByRole('img', { name: 'Edit B' })).toBeVisible();
  await page.keyboard.press('z');
  await expect(pressed(page, fullSize)).toBeVisible();
  await page.keyboard.down('Space');
  await expect(
    page.getByRole('img', { name: 'The camera’s crop' }),
  ).toBeVisible();
  await page.keyboard.up('Space');
  await expect(page.getByRole('img', { name: 'Edit B' })).toBeVisible();
  await page.keyboard.press('k');
  await expect(pressed(page, 'Keep edit B')).toBeVisible();
  await scan(page);
  await page.reload();
  await expect(page.getByText('Photo 1 of 2')).toBeVisible();
  await expect(pressed(page, 'Keep edit B')).toBeVisible();
  await page.keyboard.press('b');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Photo 2 of 2')).toBeVisible();

  await page.reload();
  await expect(page.getByText('Photo 2 of 2')).toBeVisible();
  await page.keyboard.press('Backspace');
  await expect(pressed(page, 'Best: edit B')).toBeVisible();
  await page.keyboard.press('n');
  await expect(page.getByText('Photo 2 of 2')).toBeVisible();

  await page.getByRole('button', { name: 'Keep edit A' }).click();
  await page.getByRole('button', { name: 'None beats the camera' }).click();
  await expect(title(page)).toHaveText('All 2 photos are judged.');
  await expect(page.getByRole('table')).toContainText(otherModel);
  await scan(page);
});
