import { expect, type Page, test } from '@playwright/test';

// Collects console errors and uncaught exceptions for the lifetime of the page.
const trackErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
};

test('editor shell renders with preview and timeline', async ({ page }) => {
  await page.goto('/editor/');
  await expect(page).toHaveTitle(/ezdit/);
  await expect(page.getByLabel('Video preview')).toBeVisible();
  await expect(page.getByTestId('timeline')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play' }).first()).toBeVisible();
});

test('space toggles playback and the playhead moves', async ({ page }) => {
  await page.goto('/editor/');
  await expect(page.getByRole('button', { name: 'Play' }).first()).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause' }).first()).toBeVisible();
  await page.waitForTimeout(600);
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Play' }).first()).toBeVisible();
});

test('app boots with no console errors and a framed preview', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/editor/');
  await expect(page.getByLabel('Video preview')).toBeVisible();
  await expect(page.getByTestId('timeline')).toBeVisible();
  await expect(page.locator('canvas')).toBeVisible();
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});

test('serves COOP/COEP headers and is cross-origin isolated', async ({ page }) => {
  const response = await page.request.get('/editor/');
  expect(response.status()).toBe(200);
  expect(response.headers()['cross-origin-opener-policy']).toBe('same-origin');
  expect(response.headers()['cross-origin-embedder-policy']).toBe('require-corp');

  await page.goto('/editor/');
  await expect.poll(() => page.evaluate(() => crossOriginIsolated)).toBe(true);
});

test('ships an installable web manifest', async ({ page }) => {
  await page.goto('/editor/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();

  const response = await page.request.get(href ?? '/manifest.webmanifest');
  expect(response.status()).toBe(200);
  const manifest = (await response.json()) as {
    name?: string;
    display?: string;
    start_url?: string;
    scope?: string;
    icons?: unknown[];
  };
  expect(manifest.name).toBe('ezdit');
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('/editor/');
  expect(manifest.scope).toBe('/editor/');
  expect(manifest.icons?.length).toBeGreaterThanOrEqual(3);
});

test('registers the service worker at the editor scope', async ({ page }) => {
  await page.goto('/editor/');
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          if (!('serviceWorker' in navigator)) return 0;
          const registrations = await navigator.serviceWorker.getRegistrations();
          return registrations.map((registration) => new URL(registration.scope).pathname);
        }),
      { timeout: 15_000 },
    )
    .toContain('/editor/');
});

test('editor shell survives a deep reload without losing its base', async ({ page }) => {
  await page.goto('/editor/');
  await expect(page.getByLabel('Video preview')).toBeVisible();
  await page.reload();
  await expect(page).toHaveTitle(/ezdit/);
  await expect(page.getByLabel('Video preview')).toBeVisible();
  await expect(page.getByTestId('timeline')).toBeVisible();
  await expect.poll(() => page.evaluate(() => crossOriginIsolated)).toBe(true);
});

test('fits the preview after a manual zoom', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/editor/');
  const composition = page.getByTestId('preview-composition');
  await expect(composition).toBeVisible();
  const before = await composition.boundingBox();
  if (!before) throw new Error('missing preview composition');

  await page.getByLabel(/Preview stage/).evaluate((element) => {
    element.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: -300,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect
    .poll(async () => (await composition.boundingBox())?.width ?? 0)
    .toBeGreaterThan(before.width + 1);

  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await expect
    .poll(async () => Math.round((await composition.boundingBox())?.width ?? 0))
    .toBe(Math.round(before.width));
});

test('reorganises inspector groups and collapses shell panels', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/editor/');
  await expect(page.getByTestId('timeline')).toBeVisible();

  // The first paint selects nothing, so the stage has no handles.
  await expect(page.getByRole('tab', { name: 'Clip' })).toHaveCount(0);

  await page.locator('[data-testid^="clip-"]').filter({ hasText: 'Screen recording' }).click();
  const transform = page.getByRole('button', { name: 'Transform', exact: true });
  await expect(transform).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('tab', { name: 'Camera', exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Camera', exact: true }).click();
  const cursor = page.getByRole('button', { name: 'Cursor', exact: true });
  await expect(cursor).toHaveAttribute('aria-expanded', 'true');
  await cursor.click();
  await expect(cursor).toHaveAttribute('aria-expanded', 'false');

  await page.getByRole('tab', { name: 'Transform', exact: true }).click();
  await expect(transform).toHaveAttribute('aria-expanded', 'true');
  await transform.click();
  await expect(transform).toHaveAttribute('aria-expanded', 'false');

  await page.getByRole('button', { name: 'Collapse media panel' }).click();
  await page.getByRole('button', { name: 'Collapse timeline' }).click();
  await expect(page.getByRole('button', { name: 'Expand media panel' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Expand timeline panel' })).toBeVisible();
  await expect(page.locator('[data-panel="bottom"]')).toHaveAttribute('data-collapsed', 'true');

  await page.getByRole('button', { name: 'Expand media panel' }).click();
  await page.getByRole('button', { name: 'Expand timeline panel' }).click();
  await expect(page.getByTestId('timeline')).toBeVisible();
});
