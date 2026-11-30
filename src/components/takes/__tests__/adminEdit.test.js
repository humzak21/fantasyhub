/**
 * What the admin's editor sends.
 *
 * The one thing worth asserting is that a save carries **only what moved**.
 * A resent grade arrives with a fresh `resolved_at` and `resolved_by`, so an
 * editor that sent the whole form would re-date and re-attribute the grade of
 * every take the admin fixed a typo in — and the log would say they graded it.
 */

import { describe, it, expect } from 'vitest';

import { buildAdminTakePatch, draftFromTake, draftMilestoneError } from '../adminEdit.js';
import { milestoneKey, milestoneOptions, parseMilestoneValue } from '../milestones.js';

const TAKE = {
  id: 't1',
  userId: 'u2',
  body: 'Nobody goes 14-0',
  wager: '$20',
  targetType: 'week',
  targetWeek: 3,
  status: 'pending'
};

const edit = (take, changes) => buildAdminTakePatch(take, { ...draftFromTake(take), ...changes });

describe('buildAdminTakePatch', () => {
  it('sends nothing for an untouched draft', () => {
    expect(edit(TAKE, {})).toEqual({});
  });

  it('sends only the field that moved', () => {
    expect(edit(TAKE, { body: 'Nobody goes 13-1' })).toEqual({ body: 'Nobody goes 13-1' });
  });

  it('does not resend a grade that did not change', () => {
    const graded = { ...TAKE, status: 'correct' };

    expect(edit(graded, { body: 'Nobody goes 13-1' })).toEqual({ body: 'Nobody goes 13-1' });
    expect(edit(graded, { status: 'incorrect' })).toEqual({ status: 'incorrect' });
  });

  const choose = (choice, extra = {}) => ({ milestone: { choice, date: '', label: '', ...extra } });
  const CLEAR = { targetWeek: null, targetDate: null, targetLabel: null };

  it('moves the milestone as all four columns together', () => {
    expect(edit(TAKE, choose('end_of_season'))).toEqual({ ...CLEAR, targetType: 'end_of_season' });
    expect(edit(TAKE, choose('week:4'))).toEqual({ ...CLEAR, targetType: 'week', targetWeek: 4 });
  });

  it('moves a take to a date or to the admin\'s own words', () => {
    expect(edit(TAKE, choose('date', { date: '2027-02-07' }))).toEqual({
      ...CLEAR,
      targetType: 'date',
      targetDate: '2027-02-07'
    });
    expect(edit(TAKE, choose('custom', { label: ' By 2028 ' }))).toEqual({
      ...CLEAR,
      targetType: 'custom',
      targetLabel: 'By 2028'
    });
  });

  it('sends nothing for a custom milestone that did not move', () => {
    const dated = { ...TAKE, targetType: 'date', targetWeek: null, targetDate: '2027-02-07' };
    const worded = { ...TAKE, targetType: 'custom', targetWeek: null, targetLabel: 'By 2028' };

    expect(edit(dated, {})).toEqual({});
    expect(edit(worded, {})).toEqual({});
    expect(edit(worded, { body: 'b' })).toEqual({ body: 'b' });
  });

  it('holds back a milestone that is not filled in, and says why', () => {
    const draft = { ...draftFromTake(TAKE), ...choose('date') };

    expect(buildAdminTakePatch(TAKE, draft)).toEqual({});
    expect(draftMilestoneError(draft)).toMatch(/date/i);
    expect(draftMilestoneError(draftFromTake(TAKE))).toBeNull();
  });

  it('treats whitespace as no change, and a blank stake as none', () => {
    expect(edit(TAKE, { body: '  Nobody goes 14-0  ', wager: ' $20 ' })).toEqual({});
    expect(edit(TAKE, { wager: '   ' })).toEqual({ wager: null });
    expect(edit({ ...TAKE, wager: null }, { wager: '' })).toEqual({});
  });

  it('reassigns the author, and never to nobody', () => {
    expect(edit(TAKE, { userId: 'u3' })).toEqual({ userId: 'u3' });
    expect(edit(TAKE, { userId: '' })).toEqual({});
  });
});

describe('milestone values', () => {
  it('round-trips every option the editor offers', () => {
    const options = milestoneOptions({ regularSeasonWeeks: 14, weekCount: 17 });

    expect(options.slice(-2).map((option) => option.value)).toEqual([
      'end_of_regular_season',
      'end_of_season'
    ]);
    for (const { value } of options) {
      expect(milestoneKey(parseMilestoneValue(value))).toBe(value);
    }
  });
});
