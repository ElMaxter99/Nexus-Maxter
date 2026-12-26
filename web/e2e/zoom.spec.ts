import { expect, test } from './fixtures';

test('keeps its size when pinched on a phone', async ({ browserName, isMobile, page }) => {
  test.skip(!isMobile || browserName !== 'chromium', 'Only Chromium can simulate a pinch');
  await page.goto('/');
  await expect(page.getByRole('heading').first()).toBeVisible();

  const session = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove', distance: number) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: [
        { x: 195, y: 400 - distance, id: 0 },
        { x: 195, y: 400 + distance, id: 1 },
      ],
    });
  await touch('touchStart', 40);
  for (let distance = 60; distance <= 200; distance += 20) await touch('touchMove', distance);
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  expect(await page.evaluate(() => visualViewport?.scale)).toBe(1);
});
