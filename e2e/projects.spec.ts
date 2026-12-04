import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1440, height: 900 } });

test('autosaved edits survive a reload', async ({ page }) => {
  await page.goto('/editor/');

  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('button', { name: 'Look', exact: true }).click();
  const midnight = page.getByRole('button', { name: 'Midnight background' });
  await expect(midnight).toBeVisible();
  await midnight.click();
  await expect(midnight).toHaveAttribute('aria-pressed', 'true');

  // Autosave is debounced; the edit must be on disk before the reload.
  await page.waitForTimeout(1000);
  await page.reload();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('button', { name: 'Look', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Midnight background' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('restores the last project after reload and creates fresh documents', async ({ page }) => {
  await page.goto('/editor/');

  const trigger = page.getByRole('button', { name: 'Project: Demo — Ship faster' });
  await expect(trigger).toBeVisible();
  await trigger.click();

  const name = page.getByLabel('Project name');
  await name.fill('Launch demo');
  await name.press('Enter');
  await expect(page.getByRole('button', { name: 'Project: Launch demo' })).toBeVisible();

  // Edits made before the reload must come back from IndexedDB.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Project: Launch demo' })).toBeVisible();
  await expect(page.getByTestId('timeline')).toBeVisible();

  await page.getByRole('button', { name: 'Project: Launch demo' }).click();
  await page.getByRole('button', { name: 'New project' }).click();
  await expect(page.getByText('Drop a recording. Get a demo.')).toBeVisible();

  // A new document is not a transient draft either.
  await page.reload();
  await expect(page.getByText('Drop a recording. Get a demo.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Project: Untitled project' })).toBeVisible();
});

test('project menu lists recent documents and switches between them', async ({ page }) => {
  await page.goto('/editor/');
  await page.getByRole('button', { name: 'Project: Demo — Ship faster' }).click();

  const current = page.getByRole('button', { name: 'Open Demo — Ship faster' });
  await expect(current).toHaveAttribute('aria-current', 'true');

  await page.getByRole('button', { name: 'New project' }).click();
  await expect(page.getByText('Drop a recording. Get a demo.')).toBeVisible();

  await page.getByRole('button', { name: 'Project: Untitled project' }).click();
  await page.getByRole('button', { name: 'Open Demo — Ship faster' }).click();
  await expect(page.getByRole('button', { name: 'Project: Demo — Ship faster' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play' }).first()).toBeVisible();
});
