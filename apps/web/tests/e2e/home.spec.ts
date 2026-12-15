import { expect, test } from '@playwright/test';
import hi from '../../i18n/hi.json';

test('the home page loads in Hindi with the token colours and self-hosted fonts', async ({
  page,
}) => {
  const fonts: string[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/fonts/')) fonts.push(response.url());
  });
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(hi.home.title);

  // --paper #FAF7F1 and --ink #14212B from styles/tokens.css
  const colours = await page.evaluate(() => ({
    background: getComputedStyle(document.documentElement).backgroundColor,
    text: getComputedStyle(document.querySelector('h1') as Element).color,
  }));
  expect(colours).toEqual({ background: 'rgb(250, 247, 241)', text: 'rgb(20, 33, 43)' });

  await page.evaluate(() => document.fonts.ready);
  expect(fonts.some((url) => url.endsWith('.woff2'))).toBe(true);
  expect(await page.evaluate(() => document.fonts.check('700 28px Mukta', 'साइट'))).toBe(true);
});
