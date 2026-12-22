import { test, expect } from '@playwright/test';

import { FROZEN_AT, openLeague, TEAMS } from './fixtures/liveWeek.js';

/**
 * The mock draft seats the league's own teams, and the viewer's team is the
 * viewer's seat. Against the e2e league, signed in as one of its owners, so
 * every name is unmasked.
 */
async function dismissOffer(page) {
  // A signed-in member is offered notifications once; that sheet is not these tests.
  const offer = page.getByRole('dialog', { name: /notifications/i });
  await offer.waitFor({ timeout: 5000 }).then(() => offer.getByRole('button', { name: 'Not now' }).click(), () => {});
}

test('the mock draft seats the league, with the viewer in their own seat', async ({ page }) => {
  await openLeague(page, '/mockdraft', 'Lena Live');

  await dismissOffer(page);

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

/**
 * The viewer has 1:30 a pick, and the computer picks for them when it runs
 * out. The fixture holds `Date.now()` still, so the clock reads 1:30 until the
 * test moves it.
 */
test('the pick clock gives 1:30, then picks for the viewer', async ({ page }) => {
  await openLeague(page, '/mockdraft', 'Lena Live');
  await dismissOffer(page);

  await page.getByLabel('Your pick').click();
  await page.getByRole('option', { name: 'Pick 1', exact: true }).click();
  await page.getByRole('button', { name: 'Start draft' }).click();

  const timer = page.getByRole('timer');
  await expect(timer).toHaveText('1:30');
  await expect(page.getByText("You're on the clock")).toBeVisible();

  await page.clock.setFixedTime(new Date(Date.parse(FROZEN_AT) + 91_000));
  await expect(page.getByText("You're on the clock")).toBeHidden();
  await page.getByRole('tab', { name: 'My team' }).click();
  // Nine starting slots, one of them now filled by the computer's pick.
  await expect(page.getByRole('tabpanel').getByText('Empty', { exact: true })).toHaveCount(8);
});
