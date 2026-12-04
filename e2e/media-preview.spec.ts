import { expect, test } from '@playwright/test';

/** 1s mono 8 kHz WAV: small, and every browser can decode it without a codec pack. */
function toneWav(seconds = 1): Buffer {
  const sampleRate = 8000;
  const samples = Math.floor(sampleRate * seconds);
  const data = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index += 1) {
    const value = Math.round(Math.sin((2 * Math.PI * 440 * index) / sampleRate) * 8000);
    data.writeInt16LE(value, index * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

test('audio cards preview on hover and stop when the pointer leaves', async ({ page }) => {
  await page.goto('/editor/');
  await expect(page.getByTestId('media-bin')).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles({
    name: 'preview-tone.wav',
    mimeType: 'audio/wav',
    buffer: toneWav(),
  });

  const card = page.locator('article[data-testid^="asset-"]').filter({ hasText: 'preview-tone' });
  await expect(card).toBeVisible();

  // Click once so the page has user activation, then re-hover from outside the card.
  await card.getByRole('button', { name: 'preview-tone, audio', exact: true }).click();
  await page.mouse.move(4, 4);
  await card.hover();

  await expect(card).toHaveAttribute('data-preview-state', 'playing', { timeout: 5_000 });
  await expect(card.getByTestId('preview-indicator')).toBeVisible();

  await page.mouse.move(4, 4);
  await expect(card).toHaveAttribute('data-preview-state', 'idle');
  await expect(card.getByTestId('preview-indicator')).toHaveCount(0);
});
