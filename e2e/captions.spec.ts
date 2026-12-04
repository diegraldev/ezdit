import { expect, test } from '@playwright/test';

test('caption generator opens from the lane and explains a silent timeline', async ({ page }) => {
  await page.goto('/editor/');
  await expect(page.getByTestId('timeline')).toBeVisible();

  await page.getByRole('button', { name: 'Generate captions from audio' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Generate captions');
  await expect(dialog).toContainText('No audible audio on the timeline');
  const close = dialog.getByRole('button', { name: 'Close' }).first();
  await expect(close).toBeVisible();

  await close.click();
  await expect(dialog).toHaveCount(0);
});

test('the sample project is labelled and explains how to start', async ({ page }) => {
  await page.goto('/editor/');
  await expect(page.getByTestId('media-bin')).toContainText('The sample is built in');
});
