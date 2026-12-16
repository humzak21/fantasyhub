import { test, expect } from '@playwright/test';

import { openLeague, TEAMS } from './fixtures/liveWeek.js';

/**
 * The mock draft seats the league's own teams, and the viewer's team is the
 * viewer's seat. Against the e2e league, signed in as one of its owners, so
 * every name is unmasked.
 */
test('the mock draft seats the league, with the viewer in their own seat', async ({ page }) => {
  await openLeague(page, '/mockdraft', 'Lena Live');

  // A signed-in member is offered notifications once; that sheet is not this test.
  const offer = page.getByRole('dialog', { name: /notifications/i });
  await offer.waitFor({ timeout: 5000 }).then(() => offer.getByRole('button', { name: 'Not now' }).click(), () => {});

  // The e2e league has six teams and the smallest mock is eight, so two seats
  // past the league are "Team N".
  await page.getByLabel('Teams').click();
  await page.getByRole('option', { name: '8 teams', exact: true }).click();
  await page.getByRole('button', { name: 'Start draft' }).click();
  await page.getByRole('tab', { name: 'Board' }).click();

  const headers = page.locator('thead th');
  const names = (await headers.allTextContents()).map((s) => s.trim()).slice(1);
  expect(names[0]).toBe('Live Leaders');
  expect(names).toHaveLength(8);
  for (const team of TEAMS) expect(names).toContain(team.name);
  expect(names.filter((n) => /^Team \d+$/.test(n))).toHaveLength(2);

  const [width, viewport] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(width).toBeLessThanOrEqual(viewport);
});
