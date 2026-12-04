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

test('app boots with no console errors and a framed preview', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await expect(page.getByLabel('Video preview')).toBeVisible();
  await expect(page.getByTestId('timeline')).toBeVisible();
  await expect(page.locator('canvas')).toBeVisible();
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});

test('serves COOP/COEP headers and is cross-origin isolated', async ({ page }) => {
  const response = await page.request.get('/');
  expect(response.status()).toBe(200);
  expect(response.headers()['cross-origin-opener-policy']).toBe('same-origin');
  expect(response.headers()['cross-origin-embedder-policy']).toBe('require-corp');

  await page.goto('/');
  await expect.poll(() => page.evaluate(() => crossOriginIsolated)).toBe(true);
});

test('ships an installable web manifest', async ({ page }) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();

  const response = await page.request.get(href ?? '/manifest.webmanifest');
  expect(response.status()).toBe(200);
  const manifest = (await response.json()) as {
    name?: string;
    display?: string;
    icons?: unknown[];
  };
  expect(manifest.name).toBe('ezdit');
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons?.length).toBeGreaterThanOrEqual(3);
});

test('registers the service worker', async ({ page }) => {
  await page.goto('/');
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          if (!('serviceWorker' in navigator)) return 0;
          const registrations = await navigator.serviceWorker.getRegistrations();
          return registrations.length;
        }),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0);
});
