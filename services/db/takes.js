/**
 * Takes: the league's predictions board.
 *
 * Every function takes the shared `ctx` ({ client, seasonsCache, activeSeasonId })
 * as its first argument; see `./context.js`.
 *
 * Almost nothing here is a rule. The 72-hour edit window, "no +1 on your own
 * take", "nothing changes after the admin grades it" and "the body is the only
 * column an author may touch" all live in RLS policies and triggers, so the
 * client is free to be naive about them — the anon key reaches PostgREST
 * directly, and a rule that only exists in a component is not a rule. What is
 * here is request shape: which columns go up, and which filter has to be
 * present for a write to mean what it says.
 *
 * The read mark at the foot of the file is the same story: `mark_takes_seen`
 * exists because "keep whichever is newer" cannot be said in a PostgREST
 * upsert, not because the client is being trusted to decide it.
 */

import { formatForDatabase, formatFromDatabase } from './caseMap.js';
import { throwDbError } from './errors.js';
import { createLogger } from './logger.js';
import { getUserDisplayNames } from './users.js';

const log = createLogger('db:takes');

/** The columns a caller may set when posting. Everything else is defaulted or
 *  stamped by a trigger — `user_id` in particular, which `set_user_id()` fills
 *  from `auth.uid()` so a client cannot post as somebody else. */
const TARGET_TYPES = ['week', 'end_of_regular_season', 'end_of_season', 'date', 'custom'];

/** Mirrors `takes_target_label_check`. */
const MAX_TARGET_LABEL = 80;

/**
 * The four milestone columns for a target, exactly one of week, date and label
 * set — the shape `takes_target_week_check`, `takes_target_date_check` and
 * `takes_target_label_check` each demand of their own column. Throws on a
 * target that is missing the value its type needs, so the caller hears it as a
 * sentence rather than as a constraint name.
 */
function milestoneColumns({ targetType, targetWeek = null, targetDate = null, targetLabel = null }) {
  if (!TARGET_TYPES.includes(targetType)) {
    throw new Error(`Unknown take milestone: ${targetType}`);
  }

  const columns = { targetType, targetWeek: null, targetDate: null, targetLabel: null };

  if (targetType === 'week') {
    if (!(Number.isInteger(targetWeek) && targetWeek > 0)) throw new Error('A week take needs a week');
    columns.targetWeek = targetWeek;
  } else if (targetType === 'date') {
    if (typeof targetDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      throw new Error('A date take needs a date');
    }
    columns.targetDate = targetDate;
  } else if (targetType === 'custom') {
    const label = typeof targetLabel === 'string' ? targetLabel.trim() : '';
    if (!label) throw new Error('Say when this take resolves');
    if (label.length > MAX_TARGET_LABEL) {
      throw new Error(`Keep the milestone under ${MAX_TARGET_LABEL} characters`);
    }
    columns.targetLabel = label;
  }

  return columns;
}

/**
 * A stake is optional, and "not set" has exactly one spelling: NULL.
 *
 * An empty box and no box are the same fact, so an empty string never reaches
 * the database — `takes_wager_check` would reject it anyway, but a caller
 * should not have to learn that from a constraint violation.
 */
function normalizeWager(wager) {
  const trimmed = typeof wager === 'string' ? wager.trim() : '';
  return trimmed.length > 0 ? trimmed : null;
}

/** The grades the admin may apply. `pending` is not one: that is `reopenTake`,
 *  which has to null the resolution columns in the same statement to satisfy
 *  `takes_resolution_check`. */
const RESOLUTION_STATUSES = ['correct', 'incorrect', 'push'];

/**
 * The whole board for one season, with the display name of everyone on it.
 *
 * One query rather than one per take: the fades arrive embedded, so the
 * detail sheet reads its take straight out of this cache by id and needs no
 * fetch of its own. Names come back in the same call because a board of takes
 * whose authors all read "User 4f2a1b03" is not a board anybody can use, and
 * `get_user_display_names` is one RPC for the whole set.
 */
export async function getTakesForSeason(ctx, seasonId) {
  try {
    const { data, error } = await ctx.client
      .from('takes')
      .select('*, take_participants(id, user_id, side, wager, created_at, take_stake_responses(user_id, response, created_at))')
      .eq('season_id', seasonId)
      .order('created_at', { ascending: false });

    if (error) throw error;

    const takes = formatFromDatabase(data || []);

    const userIds = [
      ...new Set(
        takes.flatMap((take) => [
          take.userId,
          ...(take.takeParticipants || []).map((participant) => participant.userId)
        ])
      )
    ].filter(Boolean);

    const displayNames = await getUserDisplayNames(ctx, userIds);

    return { takes, displayNames };
  } catch (error) {
    throwDbError(error, 'Get takes');
  }
}

/**
 * Post a take.
 *
 * `user_id` is deliberately absent from the payload: the column defaults to
 * `auth.uid()` and `set_takes_user_id` fills it if that default is bypassed, so
 * there is no value here for a caller to get wrong. Every milestone column is
 * sent, the ones the target does not use as explicit nulls rather than
 * omitted — the biconditional CHECKs read the same either way, but an explicit
 * null says the absence is meant.
 */
export async function createTake(ctx, {
  seasonId,
  body,
  targetType,
  targetWeek = null,
  targetDate = null,
  targetLabel = null,
  wager = null
}) {
  try {
    if (!seasonId) throw new Error('A take needs a season');
    if (!body?.trim()) throw new Error('A take needs something to say');

    const payload = formatForDatabase({
      seasonId,
      body: body.trim(),
      ...milestoneColumns({ targetType, targetWeek, targetDate, targetLabel }),
      wager: normalizeWager(wager)
    });

    const { data, error } = await ctx.client.from('takes').insert(payload).select().single();

    if (error) throw error;

    log.info(`take posted for season ${seasonId} (${targetType})`);

    return formatFromDatabase(data);
  } catch (error) {
    throwDbError(error, 'Create take');
  }
}

/**
 * Reword a take, and restate what is riding on it.
 *
 * Those two columns and no others — not because this function is careful, but
 * because `takes_guard_author_update` rejects an UPDATE that changes anything
 * else and the `takes author edit` policy will not match a row outside the
 * 72-hour window. Sending more columns here would fail at the database, which
 * is the behaviour wanted.
 *
 * `wager` is written on every call, not only when it is present: the caller is
 * the composer, which seeds the field from the row it is editing, so an absent
 * value means the author cleared the box. Treating it as "leave it alone"
 * would make removing a stake impossible.
 */
export async function updateTake(ctx, { takeId, body, wager = null }) {
  try {
    if (!takeId) throw new Error('A take id is required');
    if (!body?.trim()) throw new Error('A take needs something to say');

    const { data, error } = await ctx.client
      .from('takes')
      .update({ body: body.trim(), wager: normalizeWager(wager) })
      .eq('id', takeId)
      .select()
      .single();

    if (error) throw error;

    return formatFromDatabase(data);
  } catch (error) {
    throwDbError(error, 'Update take');
  }
}

export async function deleteTake(ctx, takeId) {
  try {
    const { error } = await ctx.client.from('takes').delete().eq('id', takeId);

    if (error) throw error;
    return true;
  } catch (error) {
    throwDbError(error, 'Delete take');
  }
}

/** The two sides a member can take on somebody else's take. Mirrors
 *  `take_participants_side_check`. */
const SIDE_NAH = 'nah';
const SIDE_YEAH = 'yeah';

/**
 * Say Hell Nah to somebody else's take — fade it, and take on their wager.
 *
 * `season_id` is sent because the table denormalizes it; the INSERT policy
 * checks it against the parent take, so a wrong value is rejected rather than
 * stored. A repeat hits `take_participants_take_user_key` and comes back as a
 * duplicate — which is the correct answer to "fade a take you have already
 * faded", so it is surfaced rather than swallowed. The same key refuses a
 * Hell Nah from somebody who has already said Hell Yeah: one side per member.
 *
 * `side` is sent even though the column defaults to it. The default exists
 * for the build that predates Hell Yeah; this one says what it means.
 *
 * Nothing here checks that the take carries a wager. That clause lives in the
 * `take_participants insert own` policy, where a hand-rolled POST meets it too;
 * `canFade` in the component mirrors it so the button is simply absent.
 */
export async function addFade(ctx, { takeId, seasonId }) {
  try {
    if (!takeId || !seasonId) throw new Error('A Hell Nah needs a take and a season');

    const payload = formatForDatabase({ takeId, seasonId, side: SIDE_NAH });

    const { data, error } = await ctx.client
      .from('take_participants')
      .insert(payload)
      .select()
      .single();

    if (error) throw error;

    return formatFromDatabase(data);
  } catch (error) {
    throwDbError(error, 'Hell Nah');
  }
}

/**
 * Say Hell Yeah to somebody else's take — back it, optionally with a stake of
 * your own.
 *
 * The stake is optional and normalized exactly like a take's: a blank box is
 * no stake, and no stake is NULL. It is an offer to the take's Hell Nahs,
 * not a bet on its own: it binds each of them only once they accept it
 * through `respondToStake`, and if nobody does it is off. That is why it is
 * allowed on any take, staked or not — with nobody on the other side it binds
 * nobody.
 */
export async function addHellYeah(ctx, { takeId, seasonId, wager = null }) {
  try {
    if (!takeId || !seasonId) throw new Error('A Hell Yeah needs a take and a season');

    const payload = formatForDatabase({
      takeId,
      seasonId,
      side: SIDE_YEAH,
      wager: normalizeWager(wager)
    });

    const { data, error } = await ctx.client
      .from('take_participants')
      .insert(payload)
      .select()
      .single();

    if (error) throw error;

    return formatFromDatabase(data);
  } catch (error) {
    throwDbError(error, 'Hell Yeah');
  }
}

/** Mirrors `take_stake_responses_response_check`. */
const STAKE_RESPONSES = ['accepted', 'declined'];

/**
 * Answer a staked Hell Yeah on a take you said Hell Nah to: accept it, and
 * owe the backer their stake as well if the take hits; or decline it, and
 * stay in on the author's stake only. Each Hell Nah answers for themselves.
 *
 * `user_id` is left to its `auth.uid()` default. Every rule — you are a Hell
 * Nah on this take, it is ungraded, the stake is under three days old, you
 * have not answered already — is the `take_stake_responses answer own`
 * policy and the unique key; a second answer comes back as a duplicate,
 * because an answer is final.
 */
export async function respondToStake(ctx, { takeId, seasonId, hellYeahId, response }) {
  try {
    if (!takeId || !seasonId || !hellYeahId) {
      throw new Error('An answer needs a take, a season and a Hell Yeah');
    }
    if (!STAKE_RESPONSES.includes(response)) {
      throw new Error(`Unknown answer to a stake: ${response}`);
    }

    const { data, error } = await ctx.client
      .from('take_stake_responses')
      .insert(formatForDatabase({ takeId, seasonId, hellYeahId, response }))
      .select()
      .single();

    if (error) throw error;

    return formatFromDatabase(data);
  } catch (error) {
    throwDbError(error, response === 'declined' ? 'Decline stake' : 'Accept stake');
  }
}

/**
 * Take back your own row on a take, on one side.
 *
 * The `user_id` filter is load-bearing and is *not* a duplicate of RLS. For an
 * ordinary member the `take_participants withdraw own` policy already narrows
 * the delete to their own row — but the admin also holds a `FOR ALL` policy, so
 * for them an unfiltered delete on `take_id` would wipe every row on that take.
 * The filter is what makes this function mean "mine" for everybody.
 *
 * The `side` filter is what makes "take back my Hell Nah" unable to delete a
 * Hell Yeah, whatever a stale screen thought the viewer was holding.
 */
async function removeOwn(ctx, takeId, side) {
  if (!takeId) throw new Error('A take id is required');

  const userId = (await ctx.client.auth.getUser()).data.user?.id;
  if (!userId) throw new Error('User not authenticated');

  const { error } = await ctx.client
    .from('take_participants')
    .delete()
    .eq('take_id', takeId)
    .eq('user_id', userId)
    .eq('side', side);

  if (error) throw error;
  return true;
}

/** Take back your own Hell Nah. */
export async function removeFade(ctx, takeId) {
  try {
    return await removeOwn(ctx, takeId, SIDE_NAH);
  } catch (error) {
    throwDbError(error, 'Take back Hell Nah');
  }
}

/** Take back your own Hell Yeah, stake and all. */
export async function removeHellYeah(ctx, takeId) {
  try {
    return await removeOwn(ctx, takeId, SIDE_YEAH);
  } catch (error) {
    throwDbError(error, 'Take back Hell Yeah');
  }
}

/**
 * Grade a take. Admin-only, enforced by the `takes admin write` policy.
 *
 * All three resolution columns move together: `takes_resolution_check` ties
 * `status <> 'pending'` to a non-null `resolved_at`, so a partial write is
 * rejected rather than leaving a take that reads as graded to one query and
 * ungraded to another.
 */
export async function resolveTake(ctx, { takeId, status }) {
  try {
    if (!takeId) throw new Error('A take id is required');
    if (!RESOLUTION_STATUSES.includes(status)) {
      throw new Error(`Unknown take resolution: ${status}`);
    }

    const resolvedBy = (await ctx.client.auth.getUser()).data.user?.id ?? null;

    const { data, error } = await ctx.client
      .from('takes')
      .update({
        status,
        resolved_at: new Date().toISOString(),
        resolved_by: resolvedBy
      })
      .eq('id', takeId)
      .select()
      .single();

    if (error) throw error;

    log.info(`take ${takeId} resolved ${status}`);

    return formatFromDatabase(data);
  } catch (error) {
    throwDbError(error, 'Resolve take');
  }
}

/** Ungrade a take. Nulls both resolution columns alongside the status, which
 *  the check constraint requires. */
export async function reopenTake(ctx, takeId) {
  try {
    if (!takeId) throw new Error('A take id is required');

    const { data, error } = await ctx.client
      .from('takes')
      .update({ status: 'pending', resolved_at: null, resolved_by: null })
      .eq('id', takeId)
      .select()
      .single();

    if (error) throw error;

    return formatFromDatabase(data);
  } catch (error) {
    throwDbError(error, 'Reopen take');
  }
}

/**
 * The admin's edit: any facet of a take, in one statement.
 *
 * One UPDATE rather than a call per field, because the log is written per
 * statement — rewording, restaking and moving the milestone in one save is one
 * `edited` event carrying every field, exactly as it is for an author. A grade
 * change in the same save adds its own `graded` or `reopened` row beside it.
 *
 * `patch` holds only what moved (`buildAdminTakePatch`). The columns go up
 * under the `takes admin write` policy, `takes_guard_author_update` lets the
 * admin through, and the log triggers sign the result "Admin" — so nothing
 * here decides who may do this or how it is attributed.
 *
 * The grade carries its resolution columns with it, the same pairing as
 * `resolveTake` / `reopenTake`, because `takes_resolution_check` refuses a
 * status without them. The milestone travels as all four of its columns
 * together, for the three biconditional target checks.
 */
export async function adminUpdateTake(ctx, { takeId, patch = {} }) {
  try {
    if (!takeId) throw new Error('A take id is required');

    const update = {};

    if (Object.hasOwn(patch, 'body')) {
      if (!patch.body?.trim()) throw new Error('A take needs something to say');
      update.body = patch.body.trim();
    }

    if (Object.hasOwn(patch, 'wager')) {
      update.wager = normalizeWager(patch.wager);
    }

    if (Object.hasOwn(patch, 'targetType')) {
      Object.assign(update, milestoneColumns(patch));
    }

    if (Object.hasOwn(patch, 'userId')) {
      if (!patch.userId) throw new Error('A take needs an author');
      update.userId = patch.userId;
    }

    if (Object.hasOwn(patch, 'status')) {
      if (patch.status === 'pending') {
        Object.assign(update, { status: 'pending', resolvedAt: null, resolvedBy: null });
      } else if (RESOLUTION_STATUSES.includes(patch.status)) {
        const resolvedBy = (await ctx.client.auth.getUser()).data.user?.id ?? null;
        Object.assign(update, {
          status: patch.status,
          resolvedAt: new Date().toISOString(),
          resolvedBy
        });
      } else {
        throw new Error(`Unknown take resolution: ${patch.status}`);
      }
    }

    if (Object.keys(update).length === 0) throw new Error('Nothing to change');

    const { data, error } = await ctx.client
      .from('takes')
      .update(formatForDatabase(update))
      .eq('id', takeId)
      .select()
      .single();

    if (error) throw error;

    log.info(`take ${takeId} edited by the admin (${Object.keys(patch).join(', ')})`);

    return formatFromDatabase(data);
  } catch (error) {
    throwDbError(error, 'Edit take');
  }
}

/**
 * Place a Hell Nah on somebody's behalf. Admin-only, by the
 * `take_participants admin write` policy; `set_user_id()` keeps a supplied
 * `user_id` rather than overwriting it with the caller's.
 */
export async function addFadeFor(ctx, { takeId, seasonId, userId }) {
  try {
    if (!takeId || !seasonId || !userId) {
      throw new Error('A Hell Nah needs a take, a season and a member');
    }

    const { data, error } = await ctx.client
      .from('take_participants')
      .insert(formatForDatabase({ takeId, seasonId, userId, side: SIDE_NAH }))
      .select()
      .single();

    if (error) throw error;

    return formatFromDatabase(data);
  } catch (error) {
    throwDbError(error, 'Add Hell Nah');
  }
}

/**
 * Remove somebody's Hell Nah or Hell Yeah — whichever they hold, since a
 * member holds one row per take. The `user_id` filter is the whole of what
 * makes this one member's row — see `removeOwn` for why RLS will not narrow it
 * for the admin.
 */
export async function removeFadeFor(ctx, { takeId, userId }) {
  try {
    if (!takeId || !userId) throw new Error('A take id and a member are required');

    const { error } = await ctx.client
      .from('take_participants')
      .delete()
      .eq('take_id', takeId)
      .eq('user_id', userId);

    if (error) throw error;
    return true;
  } catch (error) {
    throwDbError(error, 'Remove from take');
  }
}

/**
 * When this member last read the board, as an ISO string, or null if they
 * never have.
 *
 * `maybeSingle`, not `single`: no row is the normal state for a member who has
 * not opened the tab, and PostgREST answers a zero-row `single` with an error.
 * A signed-out caller gets null without a request — RLS would return nothing
 * anyway, and asking is a round trip to be told what is already known.
 */
export async function getTakeViewMark(ctx) {
  try {
    const { data: { session } } = await ctx.client.auth.getSession();
    if (!session?.user?.id) return null;

    const { data, error } = await ctx.client
      .from('take_views')
      .select('last_seen_at')
      .maybeSingle();

    if (error) throw error;

    return data?.last_seen_at ?? null;
  } catch (error) {
    throwDbError(error, 'Get takes read mark');
  }
}

/**
 * Record that this member has seen every take posted up to `lastSeenAt`, and
 * return the stored mark.
 *
 * Through `mark_takes_seen` rather than an upsert, because the rule is
 * `greatest(stored, incoming)` and PostgREST cannot express that in a DO
 * UPDATE — two devices are the whole point of this row and the staler one must
 * not win by arriving last. The function returns what it stored, so the caller
 * can put the answer into its cache rather than following the write with a
 * read.
 */
export async function markTakesSeen(ctx, lastSeenAt) {
  try {
    if (!lastSeenAt) throw new Error('A read mark needs a timestamp');

    const { data, error } = await ctx.client.rpc('mark_takes_seen', {
      p_last_seen_at: new Date(lastSeenAt).toISOString()
    });

    if (error) throw error;

    return data ?? null;
  } catch (error) {
    throwDbError(error, 'Mark takes seen');
  }
}

/**
 * Everything that has happened to one take, newest first.
 *
 * Its own request rather than an embed on `getTakesForSeason`. The board is
 * read on every visit to the tab and the log only when somebody opens a take,
 * so embedding it would make every reader pay for the history of takes they
 * never looked at — and unlike the fades, which are a number the card shows,
 * the log has no presence anywhere but the sheet.
 *
 * `(created_at DESC, seq DESC)` and not `created_at` alone: `now()` is
 * transaction time, so an edit that also graded the take stamps both events
 * identically. `seq` is the identity column that breaks that tie in write
 * order; the ids are random uuids and order nothing.
 *
 * Names arrive with it for the same reason they do on the board — an actor
 * column reading "User 4f2a1b03" is not a log anybody can use.
 */
export async function getTakeActivity(ctx, takeId) {
  try {
    if (!takeId) throw new Error('A take id is required');

    const { data, error } = await ctx.client
      .from('take_events')
      .select('*')
      .eq('take_id', takeId)
      .order('created_at', { ascending: false })
      .order('seq', { ascending: false });

    if (error) throw error;

    const events = formatFromDatabase(data || []);

    // A reassigned take names both authors, and an answer to a stake names
    // its backer; none of them need appear anywhere else in the log.
    const userIds = [
      ...new Set(
        events.flatMap((event) => [
          event.actorId,
          event.subjectId,
          event.changes?.author?.from,
          event.changes?.author?.to,
          event.changes?.backer
        ])
      )
    ].filter(Boolean);

    const displayNames = await getUserDisplayNames(ctx, userIds);

    return { events, displayNames };
  } catch (error) {
    throwDbError(error, 'Get take activity');
  }
}
