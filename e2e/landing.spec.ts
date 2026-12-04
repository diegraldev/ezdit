import { expect, type Page, test } from '@playwright/test';

const trackErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
};

test('landing renders at the root with a real editor frame', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');

  await expect(page).toHaveTitle(/ezdit/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('software demos');
  await expect(page.getByRole('link', { name: /Open editor/ }).first()).toHaveAttribute(
    'href',
    '/editor/',
  );
  await expect(page.getByRole('link', { name: /Get the companion/ })).toHaveAttribute(
    'href',
    /^https:\/\/github\.com\/diegraldev\/ezdit\/releases/,
  );
  await expect(page.getByAltText(/The ezdit editor showing/)).toBeVisible();
  await expect(page.locator('[data-timeline]')).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://ezdit.gotors.dev/',
  );
  expect(errors).toEqual([]);
});

test('landing opens the editor at /editor/', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('link', { name: /Open editor/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/editor\/$/);
  await expect(page.getByLabel('Video preview')).toBeVisible();
  await expect(page.getByTestId('timeline')).toBeVisible();
});

test('the landing is not controlled by the editor worker', async ({ page }) => {
  await page.goto('/');
  const controller = await page.evaluate(
    () => navigator.serviceWorker?.controller?.scriptURL ?? '',
  );
  expect(controller).not.toContain('/editor/sw.js');
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);

  await page.goto('/editor/');
  await expect.poll(() => page.evaluate(() => crossOriginIsolated)).toBe(true);
});

test('landing holds up at 390px without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
  await expect(page.getByRole('link', { name: /Open editor/ }).first()).toBeVisible();
});
