/**
 * The takes data layer.
 *
 * What is worth asserting here is the *shape of the request*, because the
 * database's guarantees hang off it. Two in particular:
 *
 *   * `removeFade` must filter on `user_id`. RLS narrows a member's delete to
 *     their own row, but the admin holds a `FOR ALL` policy — so without the
 *     filter, the admin taking back their own Hell Nah deletes everybody's.
 *   * `resolveTake` must move all three resolution columns together, or
 *     `takes_resolution_check` rejects the write.
 *
 * The rules themselves are tested by the database, not here; these tests only
 * prove the client asks the right question.
 */

import { describe, it, expect } from 'vitest';

import { makeCtx } from './fakeClient.js';
import {
  addFade,
  addFadeFor,
  addHellYeah,
  adminUpdateTake,
  createTake,
  deleteTake,
  getTakeActivity,
  getTakesForSeason,
  removeFade,
  removeFadeFor,
  removeHellYeah,
  reopenTake,
  resolveTake,
  respondToStake,
  updateTake
} from '../takes.js';

const SEASON_ID = '11111111-1111-4111-8111-111111111111';
const TAKE_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_ID = '44444444-4444-4444-8444-444444444444';

const session = { user: { id: USER_ID } };

const takeRow = {
  id: TAKE_ID,
  season_id: SEASON_ID,
  user_id: USER_ID,
  body: 'Nobody goes 14-0',
  target_type: 'week',
  target_week: 3,
  status: 'pending',
  resolved_at: null,
  resolved_by: null,
  edited_at: null,
  wager: null,
  created_at: '2026-09-01T12:00:00Z',
  updated_at: '2026-09-01T12:00:00Z',
  take_participants: [
    { id: 'p1', user_id: OTHER_ID, created_at: '2026-09-02T09:00:00Z' }
  ]
};

describe('getTakesForSeason', () => {
  it('embeds the fades and resolves every name in one pass', async () => {
    const ctx = makeCtx(
      {
        'takes.select': () => [takeRow],
        'rpc.get_user_display_names': () => [
          { id: USER_ID, display_name: 'Humza Khalil' },
          { id: OTHER_ID, display_name: 'Someone Else' }
        ]
      },
      { session }
    );

    const { takes, displayNames } = await getTakesForSeason(ctx, SEASON_ID);

    // Embedded, so the detail sheet is a cache read rather than a second query.
    expect(takes[0].takeParticipants).toHaveLength(1);
    expect(takes[0].takeParticipants[0].userId).toBe(OTHER_ID);

    // Authors *and* faders, deduped, in one RPC.
    const [call] = ctx.client.callsFor('rpc', 'get_user_display_names');
    expect(call.payload.user_ids.sort()).toEqual([USER_ID, OTHER_ID].sort());
    expect(displayNames[USER_ID]).toBe('Humza Khalil');
  });

  it('scopes the read to the season', async () => {
    const ctx = makeCtx(
      { 'takes.select': () => [], 'rpc.get_user_display_names': () => [] },
      { session }
    );

    await getTakesForSeason(ctx, SEASON_ID);

    const [call] = ctx.client.callsFor('takes', 'select');
    expect(call.filters.season_id).toBe(SEASON_ID);
  });

  it('raises rather than returning an empty board when the read fails', async () => {
    // An outage must not be indistinguishable from a league that has posted
    // nothing — that is the `return []` anti-pattern services/db exists to kill.
    const ctx = makeCtx({}, { session });
    await expect(getTakesForSeason(ctx, SEASON_ID)).rejects.toThrow();
  });
});

describe('createTake', () => {
  it('sends the milestone and never sends a user id', async () => {
    const ctx = makeCtx({ 'takes.insert': () => [takeRow] }, { session });

    await createTake(ctx, {
      seasonId: SEASON_ID,
      body: '  Nobody goes 14-0  ',
      targetType: 'week',
      targetWeek: 3
    });

    const [call] = ctx.client.callsFor('takes', 'insert');
    expect(call.payload).toEqual({
      season_id: SEASON_ID,
      body: 'Nobody goes 14-0',
      target_type: 'week',
      target_week: 3,
      target_date: null,
      target_label: null,
      // Optional, and "none" has one spelling. An empty string would be a
      // second way to say the same thing, and takes_wager_check refuses it.
      wager: null
    });
    // The column defaults to auth.uid() and set_takes_user_id backs that up, so
    // there is no value here for a client to get wrong or to forge.
    expect(Object.hasOwn(call.payload, 'user_id')).toBe(false);
  });

  it('sends an explicit null week for a terminal milestone', async () => {
    const ctx = makeCtx({ 'takes.insert': () => [takeRow] }, { session });

    await createTake(ctx, {
      seasonId: SEASON_ID,
      body: 'Somebody wins it from the 6 seed',
      targetType: 'end_of_season',
      targetWeek: 9
    });

    const [call] = ctx.client.callsFor('takes', 'insert');
    // A stray week on an end-of-season take violates takes_target_week_check;
    // dropping it here means the caller cannot pass one through by accident.
    expect(call.payload.target_week).toBeNull();
  });

  it('sends a date take with its date, and every other milestone column null', async () => {
    const ctx = makeCtx({ 'takes.insert': () => [takeRow] }, { session });

    await createTake(ctx, {
      seasonId: SEASON_ID,
      body: 'Somebody trades a first by the deadline',
      targetType: 'date',
      targetDate: '2026-12-02',
      targetWeek: 9,
      targetLabel: 'stray'
    });

    const [call] = ctx.client.callsFor('takes', 'insert');
    expect(call.payload).toMatchObject({
      target_type: 'date',
      target_week: null,
      target_date: '2026-12-02',
      target_label: null
    });
  });

  it('trims a custom milestone and refuses a blank or overlong one', async () => {
    const ctx = makeCtx({ 'takes.insert': () => [takeRow] }, { session });

    await createTake(ctx, {
      seasonId: SEASON_ID,
      body: 'Jits wins a title',
      targetType: 'custom',
      targetLabel: '  By 2028  '
    });

    const [call] = ctx.client.callsFor('takes', 'insert');
    expect(call.payload).toMatchObject({
      target_type: 'custom',
      target_week: null,
      target_date: null,
      target_label: 'By 2028'
    });

    await expect(
      createTake(ctx, { seasonId: SEASON_ID, body: 'x', targetType: 'custom', targetLabel: '  ' })
    ).rejects.toThrow(/resolves/i);
    await expect(
      createTake(ctx, { seasonId: SEASON_ID, body: 'x', targetType: 'custom', targetLabel: 'x'.repeat(81) })
    ).rejects.toThrow(/80/);
    await expect(
      createTake(ctx, { seasonId: SEASON_ID, body: 'x', targetType: 'date', targetDate: 'soon' })
    ).rejects.toThrow(/date/i);
    expect(ctx.client.callsFor('takes', 'insert')).toHaveLength(1);
  });

  it('trims the stake, and stores a blank one as null', async () => {
    const ctx = makeCtx({ 'takes.insert': () => [takeRow] }, { session });

    await createTake(ctx, {
      seasonId: SEASON_ID,
      body: 'Nobody goes 14-0',
      targetType: 'week',
      targetWeek: 3,
      wager: '  40 FAAB  '
    });
    await createTake(ctx, {
      seasonId: SEASON_ID,
      body: 'Nobody goes 14-0',
      targetType: 'week',
      targetWeek: 3,
      wager: '   '
    });

    const [staked, blank] = ctx.client.callsFor('takes', 'insert');
    expect(staked.payload.wager).toBe('40 FAAB');
    expect(blank.payload.wager).toBeNull();
  });

  it('refuses an unknown milestone without a round trip', async () => {
    const ctx = makeCtx({}, { session });

    await expect(
      createTake(ctx, { seasonId: SEASON_ID, body: 'x', targetType: 'vibes' })
    ).rejects.toThrow(/milestone/i);
    expect(ctx.client.calls).toHaveLength(0);
  });

  it('refuses an empty take without a round trip', async () => {
    const ctx = makeCtx({}, { session });

    await expect(
      createTake(ctx, { seasonId: SEASON_ID, body: '   ', targetType: 'end_of_season' })
    ).rejects.toThrow();
    expect(ctx.client.calls).toHaveLength(0);
  });
});

describe('updateTake', () => {
  it('sends the body and the wager, and nothing else', async () => {
    const ctx = makeCtx({ 'takes.update': () => [takeRow] }, { session });

    await updateTake(ctx, { takeId: TAKE_ID, body: '  Reworded  ', wager: '  $20  ' });

    const [call] = ctx.client.callsFor('takes', 'update');
    // takes_guard_author_update rejects an UPDATE touching anything else, so
    // sending more here would fail at the database rather than silently apply.
    expect(call.payload).toEqual({ body: 'Reworded', wager: '$20' });
    expect(call.filters.id).toBe(TAKE_ID);
  });

  it('clears the stake when the author empties the box', async () => {
    const ctx = makeCtx({ 'takes.update': () => [takeRow] }, { session });

    // Not "leave it alone": the composer seeds the field from the row, so an
    // absent value is the author having removed the bet. Skipping the column
    // would make that impossible to express.
    await updateTake(ctx, { takeId: TAKE_ID, body: 'Reworded' });

    const [call] = ctx.client.callsFor('takes', 'update');
    expect(call.payload).toEqual({ body: 'Reworded', wager: null });
  });
});

describe('deleteTake', () => {
  it('deletes by id and lets RLS decide whether it may', async () => {
    const ctx = makeCtx({ 'takes.delete': () => [] }, { session });

    await deleteTake(ctx, TAKE_ID);

    const [call] = ctx.client.callsFor('takes', 'delete');
    expect(call.filters).toEqual({ id: TAKE_ID });
  });
});

describe('addFade', () => {
  it('sends the denormalized season, which the INSERT policy checks', async () => {
    const ctx = makeCtx(
      { 'take_participants.insert': () => [{ id: 'p2', take_id: TAKE_ID, user_id: USER_ID }] },
      { session }
    );

    await addFade(ctx, { takeId: TAKE_ID, seasonId: SEASON_ID });

    const [call] = ctx.client.callsFor('take_participants', 'insert');
    expect(call.payload).toEqual({ take_id: TAKE_ID, season_id: SEASON_ID, side: 'nah' });
    expect(Object.hasOwn(call.payload, 'user_id')).toBe(false);
  });
});

describe('removeFade', () => {
  it('filters on the caller as well as the take', async () => {
    const ctx = makeCtx({ 'take_participants.delete': () => [] }, { session });

    await removeFade(ctx, TAKE_ID);

    const [call] = ctx.client.callsFor('take_participants', 'delete');
    // Not redundant with RLS. The admin's `FOR ALL` policy matches every row on
    // the take, so without this filter their own withdrawal would delete
    // everybody else's Hell Nah too.
    expect(call.filters).toEqual({ take_id: TAKE_ID, user_id: USER_ID, side: 'nah' });
  });

  it('refuses a signed-out caller without a round trip', async () => {
    const ctx = makeCtx({});
    await expect(removeFade(ctx, TAKE_ID)).rejects.toThrow();
    expect(ctx.client.callsFor('take_participants', 'delete')).toHaveLength(0);
  });
});

describe('addHellYeah', () => {
  const insertCtx = () =>
    makeCtx(
      { 'take_participants.insert': () => [{ id: 'p3', take_id: TAKE_ID, user_id: USER_ID }] },
      { session }
    );

  it('sends the side and the stake', async () => {
    const ctx = insertCtx();

    await addHellYeah(ctx, { takeId: TAKE_ID, seasonId: SEASON_ID, wager: '  $10 ' });

    const [call] = ctx.client.callsFor('take_participants', 'insert');
    expect(call.payload).toEqual({
      take_id: TAKE_ID,
      season_id: SEASON_ID,
      side: 'yeah',
      wager: '$10'
    });
  });

  it('sends a skipped stake as null, never as an empty string', async () => {
    const ctx = insertCtx();

    await addHellYeah(ctx, { takeId: TAKE_ID, seasonId: SEASON_ID, wager: '   ' });

    const [call] = ctx.client.callsFor('take_participants', 'insert');
    expect(call.payload.wager).toBeNull();
  });
});

describe('respondToStake', () => {
  it('sends the answer and leaves who is answering to auth.uid()', async () => {
    const ctx = makeCtx(
      { 'take_stake_responses.insert': () => [{ id: 'r1', response: 'declined' }] },
      { session }
    );

    await respondToStake(ctx, { takeId: TAKE_ID, seasonId: SEASON_ID, hellYeahId: 'y1', response: 'declined' });

    const [call] = ctx.client.callsFor('take_stake_responses', 'insert');
    expect(call.payload).toEqual({
      take_id: TAKE_ID,
      season_id: SEASON_ID,
      hell_yeah_id: 'y1',
      response: 'declined'
    });
    expect(Object.hasOwn(call.payload, 'user_id')).toBe(false);
  });

  it('refuses an answer that is neither yes nor no without a round trip', async () => {
    const ctx = makeCtx({}, { session });
    await expect(
      respondToStake(ctx, { takeId: TAKE_ID, seasonId: SEASON_ID, hellYeahId: 'y1', response: 'maybe' })
    ).rejects.toThrow();
    expect(ctx.client.callsFor('take_stake_responses', 'insert')).toHaveLength(0);
  });
});

describe('removeHellYeah', () => {
  it('filters on the caller and the side, so it cannot take back a Hell Nah', async () => {
    const ctx = makeCtx({ 'take_participants.delete': () => [] }, { session });

    await removeHellYeah(ctx, TAKE_ID);

    const [call] = ctx.client.callsFor('take_participants', 'delete');
    expect(call.filters).toEqual({ take_id: TAKE_ID, user_id: USER_ID, side: 'yeah' });
  });
});

describe('resolveTake', () => {
  it('moves status, resolved_at and resolved_by together', async () => {
    const ctx = makeCtx(
      { 'takes.update': () => [{ ...takeRow, status: 'correct' }] },
      { session }
    );

    await resolveTake(ctx, { takeId: TAKE_ID, status: 'correct' });

    const [call] = ctx.client.callsFor('takes', 'update');
    expect(call.payload.status).toBe('correct');
    // takes_resolution_check ties `status <> pending` to a non-null
    // resolved_at, so a partial write is rejected outright.
    expect(call.payload.resolved_at).toEqual(expect.any(String));
    expect(call.payload.resolved_by).toBe(USER_ID);
  });

  it('refuses a status the CHECK does not allow, without a round trip', async () => {
    const ctx = makeCtx({}, { session });

    await expect(resolveTake(ctx, { takeId: TAKE_ID, status: 'pending' })).rejects.toThrow();
    await expect(resolveTake(ctx, { takeId: TAKE_ID, status: 'maybe' })).rejects.toThrow();
    expect(ctx.client.calls).toHaveLength(0);
  });
});

describe('reopenTake', () => {
  it('nulls both resolution columns alongside the status', async () => {
    const ctx = makeCtx({ 'takes.update': () => [takeRow] }, { session });

    await reopenTake(ctx, TAKE_ID);

    const [call] = ctx.client.callsFor('takes', 'update');
    expect(call.payload).toEqual({ status: 'pending', resolved_at: null, resolved_by: null });
  });
});

describe('adminUpdateTake', () => {
  it('sends only the columns in the patch', async () => {
    const ctx = makeCtx({ 'takes.update': () => [takeRow] }, { session });

    await adminUpdateTake(ctx, {
      takeId: TAKE_ID,
      patch: { body: '  Reworded  ', userId: OTHER_ID }
    });

    const [call] = ctx.client.callsFor('takes', 'update');
    // An untouched grade is never resent: it would come with a fresh
    // resolved_at and resolved_by, re-dating and re-attributing it.
    expect(call.payload).toEqual({ body: 'Reworded', user_id: OTHER_ID });
    expect(call.filters.id).toBe(TAKE_ID);
  });

  it('moves a milestone as all four columns, and drops a stray week on a terminal one', async () => {
    const ctx = makeCtx({ 'takes.update': () => [takeRow] }, { session });

    await adminUpdateTake(ctx, {
      takeId: TAKE_ID,
      patch: { targetType: 'end_of_season', targetWeek: 9 }
    });

    const [call] = ctx.client.callsFor('takes', 'update');
    expect(call.payload).toEqual({
      target_type: 'end_of_season',
      target_week: null,
      target_date: null,
      target_label: null
    });
  });

  it('moves a take to a custom milestone, clearing its week', async () => {
    const ctx = makeCtx({ 'takes.update': () => [takeRow] }, { session });

    await adminUpdateTake(ctx, {
      takeId: TAKE_ID,
      patch: { targetType: 'custom', targetWeek: null, targetDate: null, targetLabel: 'Before the next NFL season' }
    });

    const [call] = ctx.client.callsFor('takes', 'update');
    expect(call.payload).toEqual({
      target_type: 'custom',
      target_week: null,
      target_date: null,
      target_label: 'Before the next NFL season'
    });
  });

  it('grades with all three resolution columns, and reopens by nulling them', async () => {
    const ctx = makeCtx({ 'takes.update': () => [takeRow] }, { session });

    await adminUpdateTake(ctx, { takeId: TAKE_ID, patch: { status: 'incorrect' } });
    await adminUpdateTake(ctx, { takeId: TAKE_ID, patch: { status: 'pending' } });

    const [graded, reopened] = ctx.client.callsFor('takes', 'update');
    expect(graded.payload).toEqual({
      status: 'incorrect',
      resolved_at: expect.any(String),
      resolved_by: USER_ID
    });
    expect(reopened.payload).toEqual({ status: 'pending', resolved_at: null, resolved_by: null });
  });

  it('stores a blank stake as null', async () => {
    const ctx = makeCtx({ 'takes.update': () => [takeRow] }, { session });

    await adminUpdateTake(ctx, { takeId: TAKE_ID, patch: { wager: '   ' } });

    const [call] = ctx.client.callsFor('takes', 'update');
    expect(call.payload).toEqual({ wager: null });
  });

  it('refuses what the database would, without a round trip', async () => {
    const ctx = makeCtx({}, { session });

    await expect(adminUpdateTake(ctx, { takeId: TAKE_ID, patch: {} })).rejects.toThrow();
    await expect(
      adminUpdateTake(ctx, { takeId: TAKE_ID, patch: { body: '   ' } })
    ).rejects.toThrow();
    await expect(
      adminUpdateTake(ctx, { takeId: TAKE_ID, patch: { targetType: 'week', targetWeek: null } })
    ).rejects.toThrow(/week/i);
    await expect(
      adminUpdateTake(ctx, { takeId: TAKE_ID, patch: { status: 'maybe' } })
    ).rejects.toThrow();
    expect(ctx.client.calls).toHaveLength(0);
  });
});

describe('addFadeFor', () => {
  it('sends the member the Hell Nah is for', async () => {
    const ctx = makeCtx(
      { 'take_participants.insert': () => [{ id: 'p2', take_id: TAKE_ID, user_id: OTHER_ID }] },
      { session }
    );

    await addFadeFor(ctx, { takeId: TAKE_ID, seasonId: SEASON_ID, userId: OTHER_ID });

    const [call] = ctx.client.callsFor('take_participants', 'insert');
    expect(call.payload).toEqual({ take_id: TAKE_ID, season_id: SEASON_ID, user_id: OTHER_ID, side: 'nah' });
  });
});

describe('removeFadeFor', () => {
  it('filters on the member as well as the take', async () => {
    const ctx = makeCtx({ 'take_participants.delete': () => [] }, { session });

    await removeFadeFor(ctx, { takeId: TAKE_ID, userId: OTHER_ID });

    const [call] = ctx.client.callsFor('take_participants', 'delete');
    // Without the member filter the admin's FOR ALL policy matches every fade
    // on the take.
    expect(call.filters).toEqual({ take_id: TAKE_ID, user_id: OTHER_ID });
  });

  it('refuses to delete without a member, rather than deleting every fade', async () => {
    const ctx = makeCtx({}, { session });

    await expect(removeFadeFor(ctx, { takeId: TAKE_ID })).rejects.toThrow();
    expect(ctx.client.callsFor('take_participants', 'delete')).toHaveLength(0);
  });
});

describe('getTakeActivity', () => {
  it('resolves both authors of a reassigned take along with the actors', async () => {
    const THIRD_ID = '55555555-5555-4555-8555-555555555555';
    const ctx = makeCtx(
      {
        'take_events.select': () => [
          {
            id: 'e1',
            take_id: TAKE_ID,
            event_type: 'edited',
            actor_id: USER_ID,
            subject_id: null,
            acted_as_admin: true,
            changes: { author: { from: OTHER_ID, to: THIRD_ID } }
          }
        ],
        'rpc.get_user_display_names': () => []
      },
      { session }
    );

    const { events } = await getTakeActivity(ctx, TAKE_ID);

    expect(events[0].actedAsAdmin).toBe(true);
    const [call] = ctx.client.callsFor('rpc', 'get_user_display_names');
    expect(call.payload.user_ids.sort()).toEqual([USER_ID, OTHER_ID, THIRD_ID].sort());
  });
});
