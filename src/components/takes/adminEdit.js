/**
 * The admin's editor, as data: what the form starts from, and what a save sends.
 *
 * Pure, beside `milestones.js` and `activity.js`, so the one decision that
 * matters here — *which columns go up* — is tested without a renderer.
 *
 * **A save sends only what moved.** The log triggers compare with IS DISTINCT,
 * so resending an unchanged body would log nothing — but the grade is not like
 * that: resending `status: 'correct'` comes with a fresh `resolved_at` and
 * `resolved_by`, which re-dates the grade and re-attributes it. Diffing here is
 * what keeps "fixed a typo" from also quietly re-grading the take.
 */

import { milestoneFormFromTake, milestoneFromForm } from './milestones.js';

/** The form's shape. Strings throughout, because they feed controlled inputs;
 *  `milestone` is `MilestoneField`'s `{ choice, date, label }`. */
export function draftFromTake(take) {
  return {
    body: take?.body ?? '',
    wager: take?.wager ?? '',
    milestone: milestoneFormFromTake(take),
    status: take?.status ?? 'pending',
    userId: take?.userId ?? ''
  };
}

/** Blank and absent are one fact for a stake: NULL. Same rule as `takes.js`. */
const normalizeWager = (wager) => {
  const trimmed = typeof wager === 'string' ? wager.trim() : '';
  return trimmed.length > 0 ? trimmed : null;
};

/**
 * The patch a save sends: `{ body?, wager?, targetType?, targetWeek?,
 * targetDate?, targetLabel?, status?, userId? }`, holding only the fields that
 * differ from the take.
 *
 * The milestone travels as all four columns or not at all — each target check
 * is a biconditional, so a type without its week, date or label (or one of
 * those without its type) is rejected. A milestone the form cannot describe yet
 * (a date not picked, a blank label) is left out of the patch, and
 * `draftMilestoneError` says why. An empty object means nothing changed, and
 * the caller should not write.
 */
export function buildAdminTakePatch(take, draft) {
  const patch = {};

  const body = (draft.body ?? '').trim();
  if (body !== (take.body ?? '')) patch.body = body;

  const wager = normalizeWager(draft.wager);
  if (wager !== (take.wager ?? null)) patch.wager = wager;

  const milestone = milestoneFromForm(draft.milestone);
  if (
    !milestone.error &&
    (milestone.targetType !== take.targetType ||
    milestone.targetWeek !== (take.targetWeek ?? null) ||
    milestone.targetDate !== (take.targetDate ?? null) ||
    milestone.targetLabel !== (take.targetLabel ?? null))
  ) {
    Object.assign(patch, milestone);
  }

  if (draft.status !== take.status) patch.status = draft.status;

  if (draft.userId && draft.userId !== take.userId) patch.userId = draft.userId;

  return patch;
}

/** Why the draft's milestone cannot be saved, or null. A date not picked yet or
 *  a blank label is not a change to send; the editor says this instead. */
export function draftMilestoneError(draft) {
  return milestoneFromForm(draft?.milestone).error ?? null;
}
