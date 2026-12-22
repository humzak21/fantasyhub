import { test, expect } from '@playwright/test'

/**
 * Every tab is a route now, so every tab is reachable from here.
 *
 * `/history`, `/takes`, `/pickems`, `/playoffs` and `/awards` are access-gated
 * and redirect a signed-out viewer to `/home`; that is correct behaviour,
 * not a failure, so the assertions below are about layout and about the page
 * not being broken — never about which URL you ended up on. The members-only
 * gate itself is asserted separately, below.
 */
const ROUTES = [
  '/',
  '/home',
  '/rankings',
  '/rankings?view=statistics',
  '/schedule',
  '/teams',
  '/pickems',
  '/takes',
  '/playoffs',
  '/awards',
  '/mockdraft',
  '/settings',
  '/alerts',
  // A player nobody has: the page's not-found state over the tab (its error
  // card until the player views are applied), without a crash or overflow.
  '/teams?player=00000000-0000-4000-8000-00000000ffff',
]

test.describe('smoke', () => {
  for (const route of ROUTES) {
    test(`${route} loads without horizontal overflow`, async ({ page }, testInfo) => {
      const consoleErrors = []
      page.on('pageerror', (err) => consoleErrors.push(String(err)))

      await page.goto(route, { waitUntil: 'domcontentloaded' })

      // The shell renders behind an auth gate and then a per-tab Suspense
      // boundary; wait for something real rather than for a fixed delay.
      // Not `networkidle` — the app polls, so idle may never arrive, and
      // waiting for it took this suite from seconds to minutes.
      // Wait on the root having painted something rather than on a specific
      // landmark, so the check reads the same for every route.
      await expect(page.locator('#root')).not.toBeEmpty()
      await page.waitForFunction(() => document.querySelector('#root')?.clientHeight > 100)

      /*
       * The app rendered, not the error boundary.
       *
       * Without this, every assertion below is satisfied by the crash page:
       * it fills #root, it is taller than 100px, and it does not overflow.
       * That is not hypothetical — this suite ran green in CI against
       * "Something went wrong" on every route, because the environment had
       * no Supabase config and the shell rendered an Error object as a React
       * child. A smoke test that passes on a crashed app is worse than none:
       * it reports that the thing it is watching is fine.
       */
      await expect(
        page.getByText('Something went wrong'),
        `${route} rendered the error boundary instead of the page`
      ).toHaveCount(0)

      // Screenshot before asserting. It is the artifact you actually want when
      // one of the assertions below fails, and taking it afterwards means you
      // never get it for exactly the runs that needed it.
      await testInfo.attach(`${testInfo.project.name}${route.replace(/\//g, '_') || '_root'}.png`, {
        // `animations: 'disabled'` is required, not cosmetic: several elements
        // animate forever (the awards glow, skeleton pulses), and a fullPage
        // screenshot waits for a stability that never arrives.
        body: await page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide' }),
        contentType: 'image/png',
      })

      /*
       * The one assertion that would have caught most of this backlog.
       *
       * It is only meaningful because the root `overflow-x: hidden` is gone:
       * with it in place the document could never report a scrollWidth wider
       * than its clientWidth, so every fixed-width element in the app — the
       * 632px Pick'Ems row, the 760px week strip, the unreachable first
       * playoff round — was invisible to any measurement like this one, and to
       * the reader.
       */
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))

      expect(
        scrollWidth,
        `${route} overflows its viewport by ${scrollWidth - clientWidth}px`
      ).toBeLessThanOrEqual(clientWidth + 1)

      expect(consoleErrors, `${route} threw during render`).toEqual([])
    })
  }

  test('an unknown tab falls back to the default one', async ({ page }) => {
    await page.goto('/not-a-real-tab', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/home$/)
  })

  // The front door for a visitor is a directory: a card per tab they may
  // open, derived from the nav's own access rule, and nothing members-only.
  test('a signed-out viewer gets the directory at /home', async ({ page }) => {
    await page.goto('/home', { waitUntil: 'domcontentloaded' })

    const sections = page.getByRole('navigation', { name: 'Sections' })
    await expect(sections).toBeVisible()
    for (const name of ['Statistics', 'Schedule', 'Teams']) {
      await expect(sections.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible()
    }
    for (const name of ["Pick'ems", 'Playoffs', 'Awards', 'Takes', 'History']) {
      await expect(sections.getByRole('link', { name: new RegExp(`^${name}`) })).toHaveCount(0)
    }
  })

  // A franchise's profile is for approved members: a deep link goes home.
  test('a signed-out viewer cannot open a profile', async ({ page }) => {
    await page.goto('/profile/00000000-0000-4000-8000-000000000001', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/home$/)
  })

  // Home is present tense, so the week control is hidden on it below lg. From
  // lg it stays, as the way into a week on the other tabs.
  test('the week control is on rankings at every width and on home from lg', async ({ page }) => {
    await page.goto('/rankings', { waitUntil: 'domcontentloaded' })
    const standings = page.getByRole('button', { name: /open standings/i })
    const hasSeason = await standings
      .waitFor({ state: 'visible', timeout: 10000 })
      .then(() => true)
      .catch(() => false)
    test.skip(!hasSeason, 'no active season in this environment')

    await expect(page.getByLabel('Week navigation control')).toBeVisible()

    await page.getByRole('link', { name: 'og jits home' }).click()
    await expect(page).toHaveURL(/\/home$/)
    await expect(page.getByRole('button', { name: /open standings/i })).toBeVisible()
    const isDesktop = (page.viewportSize()?.width ?? 0) >= 1024
    if (isDesktop) await expect(page.getByLabel('Week navigation control')).toBeVisible()
    else await expect(page.getByLabel('Week navigation control')).toBeHidden()
  })

  // Pick'ems, Playoffs, Awards and Takes are for approved members, and so is
  // the newsletter link. A signed-out viewer sees none of them, in the header
  // the phone tab bar or its Menu, and a deep link lands on the default tab.
  test('members-only destinations are hidden from a signed-out viewer', async ({ page }) => {
    await page.goto('/pickems', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/home$/)

    // The nav has rendered before its absences mean anything.
    await expect(
      page.getByRole('link', { name: 'Statistics', exact: true }).filter({ visible: true }).first()
    ).toBeVisible()

    // Below lg most tabs live in the Menu, which renders nothing until it is
    // opened — so open it, or the absences below would be true of every tab.
    const menu = page.getByRole('button', { name: /^Menu/ })
    if (await menu.isVisible()) {
      await menu.click()
      await expect(page.getByRole('link', { name: 'Schedule', exact: true })).toBeVisible()
    }

    for (const name of ["Pick'ems", 'Playoffs', 'Awards', 'Takes']) {
      await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0)
    }
    await expect(page.getByRole('link', { name: /newsletter/i })).toHaveCount(0)
  })
})

/*
 * The nav is the one thing on a phone that must work before anything else can
 * be reached, and it is also the component with the longest history of being
 * broken here: a panel positioned against a transformed <body>, then a panel
 * made untouchable by `touch-action: none` on <body>, then a dropdown with
 * eight destinations in a 192px popover. It gets its own test.
 */
test.describe('phone navigation', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) >= 1024, 'the tab bar is below lg only')

  test('every destination is reachable from the tab bar or its Menu', async ({ page }) => {
    await page.goto('/home', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('#root')).not.toBeEmpty()

    const bar = page.getByRole('navigation', { name: 'Main' }).last()
    await expect(bar).toBeVisible()

    // Five slots at most, and none of them past the edge: the bar does not
    // scroll any more. Signed out, Pick'ems and History are not there.
    await expect(bar.getByRole('link', { name: 'Statistics' })).toBeVisible()
    const menu = bar.getByRole('button', { name: /^Menu/ })
    await expect(menu).toBeVisible()
    const { scrollWidth, clientWidth } = await bar.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }))
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1)

    // It is a real link, so it has an href — cmd-click and "open in new tab"
    // work, which they did not when these were buttons calling navigate().
    await bar.getByRole('link', { name: 'Statistics' }).click()
    await expect(page).toHaveURL(/\/rankings$/)

    // The rest are in the Menu, which slides up and closes as one is chosen.
    await menu.click()
    const more = page.getByRole('navigation', { name: 'More' })
    await expect(more).toBeVisible()
    await expect(more.getByRole('link', { name: 'Schedule' })).toHaveAttribute('href', '/schedule')
    await more.getByRole('link', { name: 'Schedule' }).click()
    await expect(page).toHaveURL(/\/schedule$/)
    await expect(more).toHaveCount(0)
  })

  test('the tab bar does not cover the end of the page', async ({ page }) => {
    await page.goto('/rankings', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('#root')).not.toBeEmpty()

    const bar = page.getByRole('navigation', { name: 'Main' }).last()
    const barBox = await bar.boundingBox()
    const vh = page.viewportSize().height

    // Pinned to the bottom edge, full width, and no wider than the screen.
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(vh + 1)
    expect(barBox.width).toBeLessThanOrEqual(page.viewportSize().width + 1)

    // The page reserves room for it, so the last row of content is not stuck
    // underneath the bar.
    //
    // Asserted against main's padding rather than by scrolling to the bottom
    // and measuring: the page is still fetching while this runs, so its height
    // changes under a scroll-then-measure, which made that version flaky. The
    // padding is the mechanism, and comparing it to the bar's real height is
    // what "reserves room" actually means.
    const paddingBottom = await page
      .locator('main')
      .evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom))
    expect(paddingBottom).toBeGreaterThanOrEqual(barBox.height)
  })

  test('the standings sheet opens and fits the screen', async ({ page }) => {
    await page.goto('/rankings', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('#root')).not.toBeEmpty()

    // Standings only exist when a season does, and the smoke job runs against
    // whatever data the environment happens to have — locally the real league,
    // in CI possibly none. Skipping when the control is absent keeps this test
    // about the sheet's behaviour instead of about the fixture; the tab-bar
    // tests above cover the seasonless case.
    const trigger = page.getByRole('button', { name: /open standings/i })
    const hasSeason = await trigger
      .waitFor({ state: 'visible', timeout: 10000 })
      .then(() => true)
      .catch(() => false)
    test.skip(!hasSeason, 'no active season in this environment')

    await trigger.click()

    // A real dialog now — the panel this replaces rendered no backdrop, had no
    // role, and could not be closed by clicking away or pressing Escape.
    const panel = page.getByRole('dialog')
    await expect(panel).toBeVisible()

    // The sheet slides in from the left edge, and `toBeVisible` resolves on
    // the first frame of that slide — when the panel is mostly off-screen by
    // design. Measure it at rest: a position sampled mid-animation says
    // nothing about whether the panel fits.
    await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))

    const box = await panel.boundingBox()
    const vw = page.viewportSize().width
    expect(box.x).toBeGreaterThanOrEqual(-1)
    expect(box.x + box.width).toBeLessThanOrEqual(vw + 1)

    // …and the standings inside it are one row per team, not the wide table.
    // ResponsiveDataTable emits both and lets CSS choose, so the check is
    // visibility, not presence — `toHaveCount(0)` would be asserting the wrong
    // thing about how that component works.
    await expect(panel.locator('[data-layout="wide"] table').first()).toBeHidden()
    const phoneTable = panel.locator('[data-layout="scroll"] table').first()
    await expect(phoneTable).toBeVisible()

    // The details scroll inside the table, and the page stays put.
    const scroller = phoneTable.locator('xpath=ancestor::*[@role="region"]')
    expect(await scroller.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(1)

    // One line a team: a wrapped name is what would bring the height back.
    for (const row of await phoneTable.locator('tbody tr').all()) {
      expect((await row.boundingBox()).height).toBeLessThanOrEqual(41)
    }

    await page.keyboard.press('Escape')
    await expect(panel).not.toBeVisible()
  })
})
