import { expect, test } from '@playwright/test';

// 1×1 transparent PNG: enough for the bin, the engine probe and the timeline thumbnail.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test('imports media, inserts it on the timeline and restores the bin after reload', async ({
  page,
}) => {
  await page.goto('/editor/');
  await expect(page.getByTestId('media-bin')).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles({
    name: 'e2e-image.png',
    mimeType: 'image/png',
    buffer: PNG,
  });

  const asset = page.getByRole('button', { name: 'e2e-image, image', exact: true });
  await expect(asset).toBeVisible();

  await asset.dblclick();
  const timelineClip = page.locator('[data-testid^="clip-"]').filter({ hasText: 'e2e-image' });
  await expect(timelineClip).toHaveCount(1);

  await page.reload();
  const restored = page.getByRole('button', { name: 'e2e-image, image', exact: true });
  await expect(restored).toBeVisible();

  // The hydrated asset is still draggable onto a track and becomes a real clip.
  await restored.dragTo(page.locator('[data-track-lane="track-screen"]'), {
    targetPosition: { x: 4, y: 20 },
  });
  await expect(page.locator('[data-testid^="clip-"]').filter({ hasText: 'e2e-image' })).toHaveCount(
    1,
  );

  // The clip sits at the playhead, so the preview asks the shared engine for a real frame.
  await page.waitForTimeout(1_000);
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
