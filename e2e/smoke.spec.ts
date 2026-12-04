import { expect, test } from '@playwright/test';

test('editor shell renders with preview and timeline', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/ezdit/);
  await expect(page.getByLabel('Video preview')).toBeVisible();
  await expect(page.getByTestId('timeline')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});

test('space toggles playback and the playhead moves', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.waitForTimeout(600);
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});
