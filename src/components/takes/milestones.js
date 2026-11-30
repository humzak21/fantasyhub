/**
 * Milestones: when a take comes due, and who may still change it.
 *
 * The board is sorted by resolution order rather than by posting time, so the
 * next thing to be settled is at the top. That order is a pure function of the
 * milestone, computed here rather than stored as a generated column — it is a
 * league-sized dataset, and keeping it in JavaScript is what lets a future
 * `nfl_game` take sort by kickoff without a schema migration.
 *
 * `canEditTake`, `canDeleteTake`, `canFade`, `canWithdrawFade`,
 * `canHellYeah`, `canWithdrawHellYeah` and `canRespondToStake` are **mirrors**
 * of the RLS policies, not the rules themselves. The database is what actually
 * refuses a late edit, a fade on an unstaked take, a second side on the same
 * take, or joining or leaving either side once the take's three-day window has
 * run out; these exist so the UI does not offer a button that is going to
 * fail.
 */

import { formatDateTime } from '../../lib/utils';
import {
  deriveWeekStart,
  listWeeks,
  zonedWallClockToInstant
} from '../../../utils/seasonConfig.js';
import { getWeekLabel } from '../../../utils/weekLabelUtils.js';

export const TARGET_WEEK = 'week';
export const TARGET_END_OF_REGULAR_SEASON = 'end_of_regular_season';
export const TARGET_END_OF_SEASON = 'end_of_season';
/** A calendar day the author picks: `target_date`. */
export const TARGET_DATE = 'date';
/** A milestone in the author's own words — "Before the next NFL season", "By
 *  2028": `target_label`. Nothing says when it arrives, so it sorts last. */
export const TARGET_CUSTOM = 'custom';

/** Mirrors `takes_target_label_check`. A milestone is a phrase, not a take. */
export const MAX_TARGET_LABEL = 80;

/** Mirrors `takes_body_check`. */
export const MAX_BODY = 500;

/** Mirrors `takes_wager_check`. The stake is a phrase — "$20", "40 FAAB" — not
 *  an essay, and a length the database will refuse should not be typeable. */
export const MAX_WAGER = 200;

/**
 * How long after posting an author may still reword their take. Mirrors the
 * `now() < created_at + interval '72 hours'` clause in the `takes author edit`
 * policy; changing one without the other gives the reader a button that fails.
 */
export const EDIT_WINDOW_MS = 72 * 60 * 60 * 1000;

/**
 * How long a take stays open to Hell Nahs and Hell Yeahs, measured from the
 * last time it moved. Mirrors the `now() < coalesce(t.edited_at, t.created_at)
 * + interval '72 hours'` clause that the `take_participants insert own` **and**
 * `take_participants withdraw own` policies both carry — for both sides, since
 * a Hell Yeah is a row in the same table.
 *
 * Two rules, one window, on purpose. A take whose wording is settled is a
 * fixed bet, and both sides of a fixed bet have to be settled with it: if
 * fading closed but withdrawing stayed open, somebody could watch three weeks
 * of football and then quietly step off a take that was going to hit. The
 * clock runs from the *edit* rather than the posting because rewording a take
 * changes what was agreed to — the people already on the other side of it are
 * now fading a different sentence, so they get the window back.
 */
export const FADE_WINDOW_MS = 72 * 60 * 60 * 1000;

const MS_PER_WEEK = 7 * 24 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Where custom milestones sit: after every date, before "Unscheduled". */
const CUSTOM_SORT_KEY = Number.MAX_SAFE_INTEGER - 1;

/** `YYYY-MM-DD`, and a real day of the calendar. */
export function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/**
 * Which fantasy week a calendar day falls in, by the season's own rollover
 * (midnight in its time zone). 0 for a day before week 1, `weekCount + 1` for
 * one after the season, null without a start date to count from.
 */
export function weekOfDate(isoDate, config) {
  if (!config?.startDate || !isIsoDate(isoDate)) return null;

  const start = deriveWeekStart(config, 1).getTime();
  const day = zonedWallClockToInstant(isoDate, '00:00', config.timeZone ?? 'America/New_York');
  const elapsed = day.getTime() - start;
  if (elapsed < 0) return 0;

  const week = Math.floor(elapsed / MS_PER_WEEK) + 1;
  const count = config.weekCount ?? 0;
  return week > count ? count + 1 : week;
}

/** Days since 1970-01-01, the order of dates past the season's end. */
function epochDay(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / MS_PER_DAY;
}

/**
 * Sort position. Weeks sort by their own number; the two terminal milestones
 * sit beyond any possible week, in the order they actually arrive. The gap
 * between them is deliberate — a future kickoff-timed take needs somewhere to
 * land between "week 14" and "end of the regular season".
 *
 * A date inside the season sorts half a week before the week it falls in: a
 * Thursday in week 12 comes due before week 12's games are done. A date before
 * the season sorts first, and one after it beyond the end of the season, in
 * date order. A custom milestone carries no date at all, so it sorts after
 * every one that does.
 */
export function milestoneSortKey(take, config = null) {
  if (take?.targetType === TARGET_WEEK) return take.targetWeek ?? 0;
  if (take?.targetType === TARGET_END_OF_REGULAR_SEASON) return 900;
  if (take?.targetType === TARGET_END_OF_SEASON) return 1000;
  if (take?.targetType === TARGET_DATE && isIsoDate(take.targetDate)) {
    const week = weekOfDate(take.targetDate, config);
    if (week === 0) return 0.5;
    if (week !== null && week <= (config?.weekCount ?? 0)) return week - 0.5;
    return 1001 + epochDay(take.targetDate);
  }
  if (take?.targetType === TARGET_CUSTOM) return CUSTOM_SORT_KEY;
  return Number.MAX_SAFE_INTEGER;
}

/** "Dec 25, 2026". A `date` column is a calendar day, not an instant, so it is
 *  read and written in UTC: no viewer's zone may move it a day. */
export function formatTargetDate(isoDate) {
  if (!isIsoDate(isoDate)) return null;
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

/**
 * What the section header says.
 *
 * Week takes go through `getWeekLabel` so a playoff week reads "Semifinals"
 * rather than "Week 16" — the board and the week navigator must not disagree
 * about what week 16 is called.
 */
export function milestoneLabel(take, config = null) {
  if (take?.targetType === TARGET_END_OF_REGULAR_SEASON) return 'End of regular season';
  if (take?.targetType === TARGET_END_OF_SEASON) return 'End of season';
  if (take?.targetType === TARGET_DATE) {
    const date = formatTargetDate(take.targetDate);
    return date ? `By ${date}` : 'Unscheduled';
  }
  if (take?.targetType === TARGET_CUSTOM) {
    return take.targetLabel?.trim() || 'Unscheduled';
  }

  if (take?.targetType === TARGET_WEEK) {
    return getWeekLabel(take.targetWeek, config?.regularSeasonWeeks, config?.weekCount);
  }

  return 'Unscheduled';
}

/**
 * A stable identity for a milestone, so two takes about week 3 group together
 * — and two takes due Dec 25, or two "Before the next NFL season"s, whatever
 * case they were typed in.
 */
export function milestoneKey(take) {
  if (take?.targetType === TARGET_WEEK) return `week:${take.targetWeek}`;
  if (take?.targetType === TARGET_DATE) return `date:${take.targetDate}`;
  if (take?.targetType === TARGET_CUSTOM) {
    return `custom:${(take.targetLabel ?? '').trim().toLowerCase()}`;
  }
  return String(take?.targetType ?? 'unknown');
}

/** The inverse of `milestoneKey` for the fixed options, the values of the
 *  milestone `Select`: `week:3` → `{ targetType: 'week', targetWeek: 3 }`, and a
 *  terminal milestone carries no week. Every milestone column comes back, so a
 *  patch built from it clears whichever one the take used to carry. */
export function parseMilestoneValue(value) {
  const empty = { targetWeek: null, targetDate: null, targetLabel: null };
  if (typeof value === 'string' && value.startsWith(`${TARGET_WEEK}:`)) {
    return {
      ...empty,
      targetType: TARGET_WEEK,
      targetWeek: Number(value.slice(TARGET_WEEK.length + 1))
    };
  }
  return { ...empty, targetType: value };
}

/**
 * Every milestone a take can resolve at, as `{ value, label }` in resolve
 * order. One list for the composer and the admin's editor, so the two cannot
 * offer different calendars.
 */
export function milestoneOptions(config = null) {
  return [
    ...listWeeks(config).map((week) => {
      const take = { targetType: TARGET_WEEK, targetWeek: week };
      return { value: milestoneKey(take), label: milestoneLabel(take, config) };
    }),
    { value: TARGET_END_OF_REGULAR_SEASON, label: 'End of regular season' },
    { value: TARGET_END_OF_SEASON, label: 'End of season' }
  ];
}

/**
 * The two `Select` choices that open an input of their own rather than naming
 * a milestone: a date picker, and a box for the author's own words. Their
 * values are the bare target types, which no fixed option uses.
 */
export const CUSTOM_MILESTONE_CHOICES = [
  { value: TARGET_DATE, label: 'Pick a date…' },
  { value: TARGET_CUSTOM, label: 'Something else…' }
];

/**
 * The milestone control's state for a take: which choice the `Select` shows,
 * and what the date and text inputs hold. Strings throughout, for controlled
 * inputs.
 */
export function milestoneFormFromTake(take) {
  if (take?.targetType === TARGET_DATE) {
    return { choice: TARGET_DATE, date: take.targetDate ?? '', label: '' };
  }
  if (take?.targetType === TARGET_CUSTOM) {
    return { choice: TARGET_CUSTOM, date: '', label: take.targetLabel ?? '' };
  }
  return { choice: take ? milestoneKey(take) : '', date: '', label: '' };
}

/**
 * The milestone the form describes, as the four columns a write sends —
 * `{ targetType, targetWeek, targetDate, targetLabel }`, exactly one of the last
 * three set — or `{ error }` saying what is missing.
 *
 * `notBefore` (`YYYY-MM-DD`) refuses a date already gone: a new take about a
 * day that has passed is a result, not a prediction. The admin's editor passes
 * none, because correcting an old take is the admin's job.
 */
export function milestoneFromForm({ choice, date, label } = {}, { notBefore = null } = {}) {
  if (choice === TARGET_DATE) {
    if (!isIsoDate(date)) return { error: 'Pick the date this take resolves on.' };
    if (notBefore && date < notBefore) return { error: 'Pick a date that has not passed yet.' };
    return { targetType: TARGET_DATE, targetWeek: null, targetDate: date, targetLabel: null };
  }

  if (choice === TARGET_CUSTOM) {
    const trimmed = (label ?? '').trim();
    if (!trimmed) return { error: 'Say when this take resolves.' };
    if (trimmed.length > MAX_TARGET_LABEL) {
      return { error: `Keep the milestone under ${MAX_TARGET_LABEL} characters.` };
    }
    return { targetType: TARGET_CUSTOM, targetWeek: null, targetDate: null, targetLabel: trimmed };
  }

  if (!choice) return { error: 'Pick when this take resolves.' };
  return parseMilestoneValue(choice);
}

/** Today's calendar day where the viewer is, as `YYYY-MM-DD` — the floor for a
 *  new date take. */
export function localIsoDate(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The board, in resolve order.
 *
 * Returns `[{ key, label, sortKey, takes }]`. Takes keep the order they came in
 * within a section, which is newest-first from the query — so the section says
 * *when* and the order within it says *how recently somebody called it*.
 */
export function groupByMilestone(takes = [], config = null) {
  const sections = new Map();

  for (const take of takes) {
    const key = milestoneKey(take);
    if (!sections.has(key)) {
      sections.set(key, {
        key,
        label: milestoneLabel(take, config),
        sortKey: milestoneSortKey(take, config),
        takes: []
      });
    }
    sections.get(key).takes.push(take);
  }

  return [...sections.values()].sort((a, b) => a.sortKey - b.sortKey);
}

/** Is this take still ungraded? */
export function isPending(take) {
  return take?.status === 'pending';
}

/** Did this viewer post it? */
export function isAuthor(take, user) {
  return Boolean(user?.id && take?.userId === user.id);
}

/**
 * May the viewer reword this take right now? Yours, ungraded, and inside the
 * 72-hour window — the three clauses of the `takes author edit` policy.
 */
export function canEditTake(take, user, now = Date.now()) {
  if (!isAuthor(take, user) || !isPending(take)) return false;
  if (!take?.createdAt) return false;

  const createdAt = new Date(take.createdAt).getTime();
  if (Number.isNaN(createdAt)) return false;

  return now < createdAt + EDIT_WINDOW_MS;
}

/** May the viewer delete it? Yours and ungraded; no time limit. */
export function canDeleteTake(take, user) {
  return isAuthor(take, user) && isPending(take);
}

/** Did the author put anything on the line? A stake is optional, and NULL is
 *  its only "no" — `takes_wager_check` forbids the empty-string spelling. */
export function hasWager(take) {
  return Boolean(take?.wager);
}

/**
 * When this take stops accepting Hell Nahs, as a timestamp — the last edit, or
 * the posting if it was never edited, plus the window. Returns null for a take
 * carrying no usable date, which `isFadeWindowOpen` reads as closed rather
 * than as forever.
 */
export function fadeDeadline(take) {
  const moved = take?.editedAt || take?.createdAt;
  if (!moved) return null;

  const at = new Date(moved).getTime();
  return Number.isNaN(at) ? null : at + FADE_WINDOW_MS;
}

/** Is this take still inside its Hell Nah window? */
export function isFadeWindowOpen(take, now = Date.now()) {
  const deadline = fadeDeadline(take);
  return deadline !== null && now < deadline;
}

/** Hell Nah and Hell Yeah, as `take_participants.side` spells them. */
export const SIDE_NAH = 'nah';
export const SIDE_YEAH = 'yeah';

/**
 * Which side a row is on. A row with no `side` is a Hell Nah: that is what
 * every row was before Hell Yeah existed, and what the column defaults to.
 */
export function sideOf(participant) {
  return participant?.side === SIDE_YEAH ? SIDE_YEAH : SIDE_NAH;
}

/** Everyone fading it. */
export function fades(take) {
  return (take?.takeParticipants || []).filter((p) => sideOf(p) === SIDE_NAH);
}

/** Everyone backing it. */
export function hellYeahs(take) {
  return (take?.takeParticipants || []).filter((p) => sideOf(p) === SIDE_YEAH);
}

/** Is the viewer on either side of it? One side per member, by the unique key. */
export function hasTakenSide(take, user) {
  if (!user?.id) return false;
  return (take?.takeParticipants || []).some((participant) => participant.userId === user.id);
}

/**
 * May the viewer say Hell Nah to it? Signed in, not their own, not already on
 * a side, still ungraded, there is a wager to fade, and the window is still
 * open — the `take_participants insert own` policy and the unique key,
 * restated for the button's benefit.
 *
 * The wager clause is the one that matters most here. Nothing is staked on a
 * bare take, so there is no side to take and no payout to owe; offering the
 * button anyway would produce a row the database now refuses.
 */
export function canFade(take, user, now = Date.now()) {
  return (
    Boolean(user?.id) &&
    !isAuthor(take, user) &&
    !hasTakenSide(take, user) &&
    isPending(take) &&
    hasWager(take) &&
    isFadeWindowOpen(take, now)
  );
}

/**
 * May the viewer take their own Hell Nah back? The same window, which is the
 * whole point of it: a fade is withdrawable for three days and then it is a
 * position, not an opinion. Mirrors `take_participants withdraw own`.
 *
 * Deliberately not "the inverse of canFade" — this one does not care about the
 * wager. A take whose stake was cleared with fades still on it leaves rows
 * behind, and the people holding them must still be able to step off inside
 * the window.
 */
export function canWithdrawFade(take, user, now = Date.now()) {
  return (
    Boolean(user?.id) && hasFaded(take, user) && isPending(take) && isFadeWindowOpen(take, now)
  );
}

/** Is this viewer already on the other side of it? */
export function hasFaded(take, user) {
  if (!user?.id) return false;
  return fades(take).some((participant) => participant.userId === user.id);
}

/** Is this viewer backing it? */
export function hasHellYeahed(take, user) {
  if (!user?.id) return false;
  return hellYeahs(take).some((participant) => participant.userId === user.id);
}

/** How many people are fading it — and so how many the author owes if it misses. */
export function fadeCount(take) {
  return fades(take).length;
}

/** How many people are backing it. */
export function hellYeahCount(take) {
  return hellYeahs(take).length;
}

/**
 * May the viewer say Hell Yeah to it? Signed in, not their own, not already on
 * a side, and still ungraded — **at any time**, window or not. Unlike a Hell
 * Nah it needs no wager: at its core a Hell Yeah is just "good call", and that
 * can be said of any take, whenever somebody comes round to it. Only a stake
 * on it has a deadline; see `canStakeHellYeah`.
 */
export function canHellYeah(take, user) {
  return (
    Boolean(user?.id) && !isAuthor(take, user) && !hasTakenSide(take, user) && isPending(take)
  );
}

/**
 * May a Hell Yeah given now carry a stake? Only inside the take's window — the
 * same three days as a Hell Nah. Confidence declared once the football has
 * answered the question is not confidence. Mirrors the window clause the
 * `take_participants insert own` policy applies to a staked Hell Yeah.
 */
export function canStakeHellYeah(take, now = Date.now()) {
  return isFadeWindowOpen(take, now);
}

/** The viewer's own Hell Yeah row, or null. */
export function ownHellYeah(take, user) {
  if (!user?.id) return null;
  return hellYeahs(take).find((participant) => participant.userId === user.id) ?? null;
}

/**
 * May the viewer take their Hell Yeah back? A plain one, any time until the
 * take is graded; a staked one, only inside the window — once it closes the
 * stake is locked in, exactly like a Hell Nah. Mirrors `take_participants
 * withdraw own`.
 */
export function canWithdrawHellYeah(take, user, now = Date.now()) {
  const mine = ownHellYeah(take, user);
  if (!mine || !isPending(take)) return false;
  return !mine.wager || isFadeWindowOpen(take, now);
}

/**
 * What the fade costs, said once so the card, the sheet and the dialog cannot
 * drift into three different promises about the same click. The author's
 * stake — plus any Hell Yeah stake the fader has agreed to, which
 * `backerStakeTerms` spells out where there is one.
 */
export function fadeTerms(take) {
  return `Say Hell Nah and you're taking the other side: if this take hits, you owe ${take?.wager}. If it misses, the author owes you.`;
}

/**
 * What a stake on a Hell Yeah means — the sentence the dialog has to get
 * across before somebody types into the box. It is an offer to the Hell Nahs,
 * not a bet on its own: each of them decides whether to take it on, it binds
 * only those who do, and if nobody does it is null.
 */
export const HELL_YEAH_STAKE_TERMS =
  "Every Hell Nah on this take is asked whether they'll take it on — each decides for themselves. Those who accept owe you your stake too if the take hits, and you owe each of them if it misses. If nobody accepts within 3 days, your stake is off. The take's own stake stays in play either way, and your Hell Yeah still counts.";

/**
 * How long a staked Hell Yeah stays open to answers, measured from the stake.
 * Mirrors the `now() < y.created_at + interval '72 hours'` clause of the
 * `take_stake_responses answer own` policy. Silence is a no: a Hell Nah who
 * has not accepted when this runs out is not in on the stake.
 */
export const STAKE_RESPONSE_WINDOW_MS = 72 * 60 * 60 * 1000;

/** `take_stake_responses.response`. */
export const STAKE_ACCEPTED = 'accepted';
export const STAKE_DECLINED = 'declined';

/** When answers to this staked Hell Yeah close, or null. */
export function stakeResponseDeadline(hellYeah) {
  if (!hellYeah?.createdAt) return null;
  const at = new Date(hellYeah.createdAt).getTime();
  return Number.isNaN(at) ? null : at + STAKE_RESPONSE_WINDOW_MS;
}

/** Can this staked Hell Yeah still be answered? Ungraded, inside its window. */
export function isStakeOpen(take, hellYeah, now = Date.now()) {
  const deadline = stakeResponseDeadline(hellYeah);
  return Boolean(hellYeah?.wager) && isPending(take) && deadline !== null && now < deadline;
}

/**
 * Where a Hell Yeah's stake stands. **Derived, never stored** — faders come
 * and go, and the answers are the facts. Each Hell Nah answers for
 * themselves, so this is a roll call as much as a state:
 *
 *   - `acceptedBy` — current Hell Nahs who took it on. The stake is in play
 *                    with each of them.
 *   - `declinedBy` — current Hell Nahs who said no. Not in on it.
 *   - `waitingOn`  — current Hell Nahs who have not answered. While the stake
 *                    is open they can; once it closes they are not in on it.
 *
 * and `state`:
 *
 *   - `in_play`   — at least one Hell Nah accepted.
 *   - `waiting`   — nobody has accepted yet, and somebody still can.
 *   - `unopposed` — no Hell Nahs yet, and the stake is still open.
 *   - `off`       — nobody accepted and nobody can any more: every Hell Nah
 *                   declined, or the window closed (or the take was graded)
 *                   without a yes. The stake is null.
 *
 * Returns null for a Hell Yeah with no stake. The user-id lists keep the order
 * the Hell Nahs joined in.
 */
export function stakeStatus(take, hellYeah, now = Date.now()) {
  if (!hellYeah?.wager) return null;

  const answers = new Map(
    (hellYeah.takeStakeResponses || []).map((response) => [response.userId, response.response])
  );
  const faders = fades(take)
    .filter((participant) => participant.userId !== hellYeah.userId)
    .map((participant) => participant.userId);

  const acceptedBy = faders.filter((id) => answers.get(id) === STAKE_ACCEPTED);
  const declinedBy = faders.filter((id) => answers.get(id) === STAKE_DECLINED);
  const waitingOn = faders.filter((id) => !answers.has(id));
  const open = isStakeOpen(take, hellYeah, now);
  const deadline = stakeResponseDeadline(hellYeah);

  let state;
  if (acceptedBy.length > 0) state = 'in_play';
  else if (open && waitingOn.length > 0) state = 'waiting';
  else if (open && faders.length === 0) state = 'unopposed';
  else state = 'off';

  return { state, acceptedBy, declinedBy, waitingOn, open, deadline };
}

/**
 * The staked Hell Yeahs still open to answers on this take. Somebody saying
 * Hell Nah now will be asked about each of these too, so the Hell Nah dialog
 * mentions them.
 */
export function openBackerStakes(take, now = Date.now()) {
  return hellYeahs(take).filter((yeah) => isStakeOpen(take, yeah, now));
}

/**
 * May the viewer answer this staked Hell Yeah? They are on the Hell Nah side,
 * have not answered it, and it is still open. Nobody else's answer matters
 * here — each Hell Nah decides for themselves. Mirrors the
 * `take_stake_responses answer own` policy and its unique key.
 */
export function canRespondToStake(take, hellYeah, user, now = Date.now()) {
  if (!user?.id || !hasFaded(take, user) || hellYeah?.userId === user.id) return false;
  if (!isStakeOpen(take, hellYeah, now)) return false;
  return !(hellYeah.takeStakeResponses || []).some((response) => response.userId === user.id);
}

/** The staked Hell Yeahs waiting on this viewer's answer. */
export function stakeRequestsFor(take, user, now = Date.now()) {
  return hellYeahs(take).filter((yeah) => canRespondToStake(take, yeah, user, now));
}

/**
 * The question, in words — the sheet's prompt and the push notification say
 * the same thing. `backer` is a display name.
 */
export function stakeRequestTerms(take, hellYeah, backer) {
  return `${backer} put ${hellYeah?.wager} on their Hell Yeah. Accepting means you'll have to pay out to ${backer} as well if this take hits — on top of the author's ${take?.wager} — and ${backer} pays you ${hellYeah?.wager} if it misses.`;
}

/** The rule every stake request restates: your call, and what nobody saying
 *  yes leaves. */
export const STAKE_AGREEMENT_RULE =
  "It's your call — each Hell Nah decides for themselves. Decline, or don't answer within 3 days, and you're only in on the author's stake. If no Hell Nah accepts, this stake is off. Your answer is final.";

/**
 * The deadline, in as few words as a card can spare: one muted line under the
 * Hell Nah row that every signed-in reader gets, whether or not there is a
 * button beside it. A take whose window has closed looks exactly like one
 * whose window is open minus a button, and "the button is missing" is not
 * something a reader should have to infer.
 */
export function fadeWindowNote(take, now = Date.now()) {
  const deadline = fadeDeadline(take);
  if (deadline === null) return null;

  const what = sidesLabel(take);
  return now < deadline
    ? `${what} close ${formatDateTime(deadline)}`
    : `${what} closed ${formatDateTime(deadline)}`;
}

/** What the window covers on this take, as a plural noun phrase. Hell Nahs
 *  only exist on a staked one, and a plain Hell Yeah is not covered at all —
 *  only a Hell Yeah's stake is. */
export function sidesLabel(take) {
  return hasWager(take) ? 'Hell Nahs and Hell Yeah stakes' : 'Hell Yeah stakes';
}

/**
 * The window, in words, for wherever there is room for the reason as well as
 * the fact. Kept apart from `fadeTerms` because the deadline is a different
 * kind of fact — what it costs does not change, when you can still change your
 * mind does — and the closed phrasing has to read as final rather than as an
 * instruction.
 */
export function fadeWindowTerms(take, now = Date.now()) {
  const what = sidesLabel(take);
  const plain = 'A Hell Yeah without a stake stays open until the take is graded.';
  return isFadeWindowOpen(take, now)
    ? `${what} close 3 days after the take was last edited. Until then you can take yours back; after that it is locked in either way. ${plain}`
    : `${what} are closed on this take — it has been more than 3 days since it was last edited, so nobody can add one and nobody can back out. ${plain}`;
}

/**
 * Status → badge variant. `info` for pending because a take awaiting its
 * milestone is a statement of fact, not a warning; `warning` for a push, which
 * is the one outcome that is neither.
 */
export const STATUS_BADGE = {
  pending: 'info',
  correct: 'success',
  incorrect: 'destructive',
  push: 'warning'
};

/** Status → what the badge says. */
export const STATUS_LABEL = {
  pending: 'Pending',
  correct: 'Correct',
  incorrect: 'Incorrect',
  push: 'Push'
};
