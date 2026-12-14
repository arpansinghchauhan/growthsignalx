import { expect, test } from '@playwright/test';
import hi from '../../i18n/hi.json';

test('the home page loads in Hindi', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(hi.home.title);
});
