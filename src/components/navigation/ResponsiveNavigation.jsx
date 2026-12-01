import React, { useRef, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Bell, ChevronLeft, ChevronRight, Menu, Newspaper, Settings } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar';
import { cn } from '../../lib/utils';
import { getUserDisplayName } from '../../utils/displayNameUtils.js';
import { useScrollEdges } from '../../hooks/use-scroll-edges';
import { TabBarMenu } from './TabBarMenu.jsx';
import { NEWSLETTER_URL } from './navConstants.js';

/**
 * Navigation, in two forms.
 *
 * Below lg: a bottom tab bar of five slots — four tabs and a Menu button
 * that slides up the rest — each with a visible label under its icon. At lg
 * and up: labelled items in the header.
 *
 * The boundary is lg, not md, and the reason is arithmetic. At 768px the
 * header already carries the logo, the season, the week navigator and the
 * login control; eight labelled tabs need roughly 720px more than what is
 * left. That shortfall is what produced the icon-only tier in the first
 * place. Rather than strip the labels off, the tab bar — which has room for
 * them — keeps the tablet.
 *
 * What this replaces, and why each part went:
 *
 *   - A hamburger in the top-right corner opening a drawer. Every navigation
 *     cost two taps, and it put the site's entire map at the far end of the
 *     screen from the thumb while a secondary control (the standings button)
 *     occupied the reachable corner. The Menu that holds the rest now is the
 *     bar's last slot, under the thumb, and the four tabs beside it are one
 *     tap each.
 *   - A tab bar that held every destination and scrolled sideways. The tabs
 *     past its edge went undiscovered however it was signposted.
 *   - An icon-only tier that covered 640px to 1535px — most laptops and every
 *     tablet — with the label delivered by the `title` attribute. `title` has
 *     a one-second delay on a desktop and does not exist at all on touch,
 *     which is exactly the tablet case. Eight lucide glyphs with no labels is
 *     not navigation, it is a quiz. Labels now appear from md up.
 *   - Per-tab notification dots collapsing into one dot on the hamburger, so
 *     "something needs you" could not be resolved without opening the drawer.
 *     The dot is back on the tab it belongs to.
 *
 * Items are `NavLink`s rather than buttons calling `navigate()`. Tabs have
 * been real routes since §6; making them real links restores cmd-click,
 * middle-click, "copy link address" and `aria-current`, all of which a
 * `<button>` silently drops.
 *
 * @param {Array} tabs - tab config: { id, label, icon, isDisabled,
 *   showNotification, badgeCount }
 * @param {string} activeTab
 * @param {Function} shouldShowTab
 */
/**
 * Header navigation, lg and up. Every item shows its label; there is no
 * icon-only tier at any width any more.
 *
 * Rendered by the shell inside the header. Its phone counterpart is
 * `MobileTabBar`, which the shell must render *outside* the header — see the
 * note on that component.
 */
export const HeaderNav = ({ tabs, activeTab, shouldShowTab = () => true }) => {
  const visibleTabs = tabs.filter(shouldShowTab);
  if (visibleTabs.length === 0) return null;
  return <DesktopNav tabs={visibleTabs} activeTab={activeTab} />;
};

/**
 * The chevron at the edge of a nav that has more behind it.
 *
 * The header nav hides its scrollbar — deliberately, a 15px grey trough under
 * the tabs is worse than the problem — and a scroller with
 * no scrollbar is indistinguishable from content that has simply ended. So the
 * last visible tab reads as the last tab, and the tabs past it are not
 * discovered at all. This is the marker that says otherwise: a chevron chip
 * over a short fade, on whichever side still has tabs behind it, and nothing
 * at all once that side is exhausted.
 *
 * It is also a button, because the same compact widths that cause the overflow
 * are the ones with a mouse and no horizontal wheel: on a laptop the only way
 * to reach a tab off the right edge would otherwise be shift+wheel, which is
 * not something to expect a reader to know. A click scrolls about two thirds
 * of a viewport, which keeps a tab or two of context.
 *
 * `aria-hidden` with `tabIndex={-1}`: every destination is already a link in
 * the DOM, and a browser scrolls a focused link into view on its own, so to a
 * keyboard or screen reader this control has nothing to offer and would only
 * be two more stops before the nav. It is an affordance for pointers only.
 */
const NavScrollChevron = ({ side, show, scrollerRef, className }) => {
  const isStart = side === 'start';
  const Icon = isStart ? ChevronLeft : ChevronRight;

  return (
    <button
      type="button"
      aria-hidden="true"
      tabIndex={-1}
      onClick={() => {
        const scroller = scrollerRef.current;
        if (!scroller?.scrollBy) return;
        const step = Math.max(120, scroller.clientWidth * 0.66);
        scroller.scrollBy({ left: isStart ? -step : step, behavior: 'smooth' });
      }}
      className={cn(
        // Overlays the edge rather than taking layout width: the tab it covers
        // is the one that is already half off-screen, and one click brings it
        // fully into view.
        'absolute inset-y-0 z-10 flex w-11 items-center from-card via-card/85 to-transparent',
        'transition-opacity duration-150',
        isStart ? 'left-0 justify-start bg-gradient-to-r pl-1.5' : 'right-0 justify-end bg-gradient-to-l pr-1.5',
        show ? 'opacity-100' : 'pointer-events-none opacity-0',
        className
      )}
    >
      {/* A chip, not a bare glyph. The fade under it carries whatever tab is
          behind, and a 16px chevron laid straight over a team icon is a smudge;
          the card surface and hairline ring are what make it read as a control. */}
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-card text-foreground ring-1 ring-border shadow-[0_1px_2px_rgb(0_0_0/0.4),inset_0_1px_0_rgb(255_255_255/0.035)]">
        <Icon className="h-4 w-4" />
      </span>
    </button>
  );
};

/**
 * A count on a nav item, for a tab holding things the viewer has not seen yet.
 *
 * A number rather than the dot beside it, and the difference is deliberate:
 * the dot means "you owe something here" — the pick'ems one is on until you
 * submit — and it is answered by acting. This says "there are four takes you
 * have not read", which is answered by looking, and four is a different amount
 * of looking from one. Capped at 9+ because past that the number stops being
 * information and starts being a width.
 *
 * `aria-hidden`, with the count carried in the link's accessible name instead:
 * a screen reader announcing "Takes 4" gives no clue what the 4 counts, and
 * two focus stops for one destination is worse than the label being long.
 */
const NavCountBadge = ({ count, className }) => (
  <span
    aria-hidden="true"
    className={cn(
      'flex h-4 min-w-4 items-center justify-center rounded-full px-1',
      'bg-destructive text-[10px] font-semibold leading-none tabular text-white ring-2 ring-card',
      className
    )}
  >
    {count > 9 ? '9+' : count}
  </span>
);

/**
 * What a tab's accessible name says when it is carrying a badge. The visible
 * label is `aria-hidden` in both navs, so this is the only place the count is
 * announced — and "Takes, 4 unread" is the whole of what the badge means.
 */
const tabAccessibleName = (tab) => {
  const count = Number(tab.badgeCount) || 0;
  if (count > 0) return `${tab.label}, ${count} unread`;
  if (tab.showNotification) return `${tab.label}, needs your attention`;
  return tab.label;
};

const DesktopNav = ({ tabs, activeTab }) => {
  const scrollerRef = useRef(null);
  const edges = useScrollEdges(scrollerRef, tabs.length);

  return (
    /*
      Scrolls rather than overflows. The row gives this element whatever width is
      left, and eight tabs currently sit well inside it — but a ninth or a longer
      label should push the page wider, and the honest degradation for a nav that
      outgrows its line is to scroll it. No `justify-center`: centring an
      overflowing flex line puts its start at an unreachable negative offset,
      which CI greps for.

      The wrapper exists for the chevrons, which are positioned against it: they
      have to sit outside the scrolling element, or they would scroll away with
      the tabs they are pointing at.
    */
    <div className="relative hidden min-w-0 flex-1 lg:block">
      <nav
        ref={scrollerRef}
        aria-label="Main"
        className="flex min-w-0 items-center overflow-x-auto overscroll-x-contain [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <NavLink
              key={tab.id}
              to={`/${tab.id}`}
              aria-disabled={tab.isDisabled || undefined}
              onClick={(e) => tab.isDisabled && e.preventDefault()}
              className={cn(
                'relative flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors xl:px-3',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isActive
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                tab.isDisabled && 'pointer-events-none opacity-50'
              )}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {/* Short label until there is room for the long one.
                  Eight full labels come to ~920px, which at 1280 leaves nothing
                  for the brand, the week control and the account — that shortfall
                  is what the old icon-only tier was papering over. Shortening the
                  long ones ("Statistics" → "Stats") buys room and
                  costs nothing: the full label stays the accessible name, so
                  nothing is hidden from a screen reader, and it returns in full
                  at 2xl where the row can hold it. */}
              <span className="whitespace-nowrap 2xl:hidden" aria-hidden="true">
                {tab.shortLabel || tab.label}
              </span>
              <span className="hidden whitespace-nowrap 2xl:inline" aria-hidden="true">
                {tab.label}
              </span>
              <span className="sr-only">{tabAccessibleName(tab)}</span>
              {/* A count wins over the dot when there is one: stacked on one
                  tab they would say the same thing, and the number says more. */}
              {Number(tab.badgeCount) > 0 ? (
                <NavCountBadge
                  count={Number(tab.badgeCount)}
                  className="absolute -right-0.5 -top-0.5"
                />
              ) : (
                tab.showNotification && (
                  <span
                    aria-hidden="true"
                    className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-destructive"
                  />
                )
              )}
            </NavLink>
          );
        })}
      </nav>

      <NavScrollChevron side="start" show={edges.start} scrollerRef={scrollerRef} />
      <NavScrollChevron side="end" show={edges.end} scrollerRef={scrollerRef} />
    </div>
  );
};

/**
 * The phone tab bar: five slots, no scrolling. Below lg.
 *
 * Four tabs — the ones whose definition carries a `tabBarSlot`, in slot order
 * (Home, Statistics, Pick'ems, History) — and a Menu button that slides up
 * `TabBarMenu` with every other tab and the account. A tab the viewer may not
 * open leaves its slot empty rather than pulling one up from the menu, so a
 * tab is always in the same place for whoever can see it.
 *
 * It used to hold every destination in a strip that scrolled sideways, with
 * chevrons to say so. Ten tabs at 72px each is two and a half screens of
 * strip, and the tabs past the edge — Takes, Playoffs, Awards — were found by
 * the members who went looking and by nobody else.
 *
 * The Menu button is lit when the open tab lives in the menu, so "where am I"
 * always has an answer in the bar, and it carries the menu's badges summed:
 * unread takes and, for the admin, pending approvals.
 *
 * **Render this at the app root, never inside the header.** The header carries
 * `backdrop-blur`, and `backdrop-filter` — like `transform` — makes an element
 * the containing block for every `position: fixed` descendant. Nested there,
 * `bottom-0` resolves against the header and the bar lands directly under it
 * at the top of the screen. That is the same failure CLAUDE.md records for
 * `transform` on the app root, arriving through a different property.
 *
 * @param {Array} tabs - the nav tabs; `tabBarSlot` puts one in the bar
 * @param {string} activeTab
 * @param {Function} shouldShowTab
 * @param {object} [account] - { user, showNewsletter, showProfile, avatarUrl, settingsBadgeCount,
 *   settingsBadgeLabel, onSignOut }; the menu's account half. Omit it for a
 *   signed-out viewer, whose Login stays in the header.
 */
export const MobileTabBar = ({ tabs, activeTab, shouldShowTab = () => true, account = {} }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const visibleTabs = tabs.filter(shouldShowTab);
  const barTabs = visibleTabs
    .filter((tab) => tab.tabBarSlot != null)
    .sort((a, b) => a.tabBarSlot - b.tabBarSlot);
  const menuTabs = visibleTabs.filter((tab) => tab.tabBarSlot == null);

  const { user = null, showNewsletter = false, showProfile = false, avatarUrl = null, settingsBadgeCount = 0, settingsBadgeLabel, onSignOut } = account;
  const settingsCount = user ? Number(settingsBadgeCount) || 0 : 0;
  const menuCount =
    menuTabs.reduce((sum, tab) => sum + (Number(tab.badgeCount) || 0), 0) + settingsCount;
  const menuDot = menuTabs.some((tab) => tab.showNotification);
  const menuActive =
    menuOpen ||
    activeTab === 'settings' ||
    menuTabs.some((tab) => tab.id === activeTab);
  const menuName =
    menuCount > 0 ? `Menu, ${menuCount} new` : menuDot ? 'Menu, needs your attention' : 'Menu';

  return (
    <>
      <nav
        aria-label="Main"
        className={cn(
          'fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 backdrop-blur lg:hidden',
          // Out of sight while a field has the keyboard (keyboardViewport.js).
          'keyboard:invisible',
          // Sits above the home indicator rather than under it.
          'pb-[env(safe-area-inset-bottom)]'
        )}
      >
        <div className="mx-auto flex max-w-lg items-stretch gap-0.5 px-2">
          {barTabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <NavLink
                key={tab.id}
                to={`/${tab.id}`}
                aria-disabled={tab.isDisabled || undefined}
                onClick={(e) => tab.isDisabled && e.preventDefault()}
                className={cn(
                  BAR_ITEM,
                  isActive ? 'text-primary' : 'text-muted-foreground active:bg-accent/50',
                  tab.isDisabled && 'pointer-events-none opacity-50'
                )}
              >
                <BarItemFace
                  icon={tab.icon}
                  label={tab.shortLabel || tab.label}
                  accessibleName={tabAccessibleName(tab)}
                  count={Number(tab.badgeCount) || 0}
                  dot={tab.showNotification}
                  active={isActive}
                />
              </NavLink>
            );
          })}

          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
            className={cn(
              BAR_ITEM,
              menuActive ? 'text-primary' : 'text-muted-foreground active:bg-accent/50'
            )}
          >
            <BarItemFace
              icon={Menu}
              label="Menu"
              accessibleName={menuName}
              count={menuCount}
              dot={menuDot}
              active={menuActive}
            />
          </button>
        </div>
      </nav>

      <TabBarMenu
        open={menuOpen}
        onOpenChange={setMenuOpen}
        tabs={menuTabs}
        activeTab={activeTab}
        user={user}
        showNewsletter={showNewsletter}
        showProfile={showProfile}
        avatarUrl={avatarUrl}
        settingsBadgeCount={settingsCount}
        settingsBadgeLabel={settingsBadgeLabel}
        onSignOut={onSignOut}
      />
    </>
  );
};

const BAR_ITEM =
  'relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 transition-colors ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** One slot's icon, badge, label and active bar — shared by the tabs and Menu. */
const BarItemFace = ({ icon: Icon, label, accessibleName, count, dot, active }) => (
  <>
    <span className="relative">
      <Icon className="h-5 w-5" aria-hidden="true" />
      {count > 0 ? (
        <NavCountBadge count={count} className="absolute -right-2.5 -top-1.5" />
      ) : (
        dot && (
          <span
            aria-hidden="true"
            className="absolute -right-1.5 -top-0.5 h-2 w-2 rounded-full bg-destructive ring-2 ring-card"
          />
        )
      )}
    </span>
    {/* Drawn: the label. Announced: the accessible name, which carries the
        badge's meaning. The visible text is hidden from assistive tech rather
        than added to it, or the name would read twice. */}
    <span aria-hidden="true" className="w-full truncate text-center text-[10px] font-medium leading-tight">
      {label}
    </span>
    <span className="sr-only">{accessibleName}</span>
    {/* The active marker is a bar at the top edge of the slot rather than a
        filled pill, which leaves the label room to breathe. */}
    {active && <span className="absolute inset-x-3 top-0 h-0.5 rounded-full bg-primary" aria-hidden="true" />}
  </>
);

/**
 * The viewer's avatar in the header, from lg: one tap to their own profile,
 * where Log out is. Their picture, or their initial. Radix waits for the image
 * to load, so a picture that fails leaves the initial, never a broken image.
 */
export const ProfileAvatarLink = ({ user, avatarUrl = null, active = false, className }) => {
  const name = getUserDisplayName(user) || user?.email || '';
  return (
    <NavLink
      to="/profile"
      aria-label="Your profile"
      title="Your profile"
      className={cn(
        'block rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring',
        active && 'ring-2 ring-primary/60 ring-offset-2 ring-offset-card',
        className
      )}
    >
      <Avatar className="h-8 w-8">
        {avatarUrl && <AvatarImage src={avatarUrl} alt="" referrerPolicy="no-referrer" className="object-cover" />}
        <AvatarFallback>{name.charAt(0).toUpperCase()}</AvatarFallback>
      </Avatar>
    </NavLink>
  );
};

/**
 * The cog beside the account control. A `NavLink` to `/settings`, rendered by
 * the shell next to `LoginDropdown` for a signed-in viewer from lg; below lg
 * Settings is a row in the phone tab bar's Menu (`TabBarMenu`).
 *
 * Settings used to be an item inside the avatar's dropdown — two clicks, and
 * invisible until the first — and landed on a page outside the shell, with
 * its own header and a Back button, so getting *out* was a third. It is a
 * tab now (`FantasyFootballApp` renders it like any other), and this is its
 * entry point on a wide screen: not in the tab list, because it is a utility rather than
 * a destination, but always on screen, in the corner where the account
 * already lives. Same active treatment as the header nav so the two agree
 * about what "you are here" looks like.
 */
const HEADER_ICON_BUTTON =
  'flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition-colors pointer-coarse:min-w-11 ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const HEADER_ICON_IDLE = 'text-muted-foreground hover:bg-accent/50 hover:text-foreground';

/**
 * `badgeCount` is the admin's pending approvals. The cog is Settings' one
 * entry point, and Approvals is two clicks inside it, so a member waiting for
 * an account is invisible until the admin happens to go looking — which is
 * the same failure the per-tab notification dots exist to prevent, on the one
 * destination that has no tab.
 *
 * A number rather than a dot, because "three people are waiting" and "one
 * person is waiting" are different amounts of owed work, and the count is
 * already in hand.
 */
/**
 * The count on a header icon button. A number rather than a dot, and
 * `aria-hidden`: the reason lives in the link's accessible name.
 */
const HeaderBadge = ({ count }) =>
  count > 0 ? (
    <span
      aria-hidden="true"
      className={cn(
        'absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1',
        'bg-destructive text-[10px] font-semibold leading-none tabular text-white',
        // The ring separates the badge from the glyph under it; the cog's
        // teeth are exactly the kind of busy edge a bare dot disappears
        // against.
        'ring-2 ring-card'
      )}
    >
      {count > 9 ? '9+' : count}
    </span>
  ) : null;

export const SettingsLink = ({ active = false, badgeCount = 0, badgeLabel, className }) => {
  const count = Number(badgeCount) || 0;
  const label = count > 0 ? `Settings (${badgeLabel || `${count} pending`})` : 'Settings';

  return (
    <NavLink
      to="/settings"
      aria-label={label}
      title={label}
      className={cn(
        HEADER_ICON_BUTTON,
        'relative',
        active ? 'bg-accent text-accent-foreground' : HEADER_ICON_IDLE,
        className
      )}
    >
      <Settings className="h-[18px] w-[18px]" aria-hidden="true" />
      <HeaderBadge count={count} />
    </NavLink>
  );
};

/**
 * Alerts: every notification the viewer was sent, one tap from anywhere.
 * A bell in the header rather than a tab, because the header is on screen at
 * every width — the one account control that stays there below lg, where the
 * rest moved into the phone tab bar's Menu. `badgeCount` is the viewer's
 * unread alerts.
 */
export const AlertsLink = ({ active = false, badgeCount = 0, className }) => {
  const count = Number(badgeCount) || 0;
  const label = count > 0 ? `Alerts (${count} unread)` : 'Alerts';

  return (
    <NavLink
      to="/alerts"
      aria-label={label}
      title={label}
      className={cn(
        HEADER_ICON_BUTTON,
        'relative',
        active ? 'bg-accent text-accent-foreground' : HEADER_ICON_IDLE,
        className
      )}
    >
      <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
      <HeaderBadge count={count} />
    </NavLink>
  );
};

export { NEWSLETTER_URL };

/**
 * The league newsletter, on Substack. It sits beside the cog in the same
 * icon-button face, but it leaves the app, so it is a plain anchor opening a
 * new tab and never has an active state. The shell shows it to approved
 * members, from lg; below lg it is a row in the phone tab bar's Menu.
 */
export const NewsletterLink = ({ className }) => (
  <a
    href={NEWSLETTER_URL}
    target="_blank"
    rel="noopener noreferrer"
    aria-label="Newsletter (opens in a new tab)"
    title="Newsletter"
    className={cn(HEADER_ICON_BUTTON, HEADER_ICON_IDLE, className)}
  >
    <Newspaper className="h-[18px] w-[18px]" aria-hidden="true" />
  </a>
);

export default HeaderNav;
