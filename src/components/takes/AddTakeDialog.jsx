import { useEffect, useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';
import { MilestoneField } from './MilestoneField.jsx';
import {
  MAX_BODY,
  MAX_WAGER,
  TARGET_END_OF_SEASON,
  TARGET_WEEK,
  localIsoDate,
  milestoneFormFromTake,
  milestoneFromForm,
  milestoneOptions
} from './milestones.js';

/**
 * Post a take, or reword one.
 *
 * Milestones are `MilestoneField`'s `{ choice, date, label }`: a fixed
 * milestone is a `Select` value in `milestoneKey` form (weeks are `week:N`, so
 * one string carries both the type and the week), and "Pick a date…" or
 * "Something else…" opens a date picker or a text box beneath it.
 *
 * Edit mode leaves the milestone control mounted but disabled. That is not a
 * courtesy: `takes_guard_author_update` rejects an UPDATE that moves the
 * milestone, so an enabled control here would offer a change the database is
 * going to refuse. Showing it disabled says what the take is about while making
 * clear it is settled.
 */
export function AddTakeDialog({
  open,
  onOpenChange,
  seasonConfig,
  defaultWeek,
  take = null,
  onSubmit,
  submitting
}) {
  const isEdit = Boolean(take);

  const [body, setBody] = useState('');
  const [wager, setWager] = useState('');
  const [milestone, setMilestone] = useState(() =>
    milestoneFormFromTake({ targetType: TARGET_END_OF_SEASON })
  );
  const [error, setError] = useState(null);

  // Seed on open, not on mount: the dialog stays mounted between openings, so
  // without this the second take starts with the first one's text.
  useEffect(() => {
    if (!open) return;

    setError(null);
    setBody(take?.body ?? '');
    // '' rather than null: this is a controlled input, and seeding it from the
    // row is also what lets an author clear a stake — `updateTake` writes the
    // column on every edit, so an empty box means "no bet" rather than
    // "unchanged".
    setWager(take?.wager ?? '');

    if (take) {
      setMilestone(milestoneFormFromTake(take));
    } else {
      setMilestone(
        milestoneFormFromTake(
          defaultWeek
            ? { targetType: TARGET_WEEK, targetWeek: defaultWeek }
            : { targetType: TARGET_END_OF_SEASON }
        )
      );
    }
  }, [open, take, defaultWeek]);

  const remaining = MAX_BODY - body.length;
  const today = localIsoDate();

  const handleSubmit = async (event) => {
    event.preventDefault();

    const trimmed = body.trim();
    if (!trimmed) {
      setError('A take needs something to say.');
      return;
    }
    if (trimmed.length > MAX_BODY) {
      setError(`Takes are capped at ${MAX_BODY} characters.`);
      return;
    }

    const trimmedWager = wager.trim();
    if (trimmedWager.length > MAX_WAGER) {
      setError(`Keep the stake under ${MAX_WAGER} characters.`);
      return;
    }

    // An edit cannot move the milestone, so only a new take is checked: a
    // date take whose day has since passed is still a take about that day.
    const resolved = isEdit ? null : milestoneFromForm(milestone, { notBefore: today });
    if (resolved?.error) {
      setError(resolved.error);
      return;
    }

    setError(null);

    try {
      await onSubmit({
        body: trimmed,
        wager: trimmedWager || null,
        ...resolved
      });
      onOpenChange(false);
    } catch (submitError) {
      setError(submitError?.message ?? 'Could not save that take.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit take' : 'Post a take'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'You can reword a take for 72 hours after posting. The milestone is fixed.'
              : 'Call it now. The admin grades it once the milestone passes.'}
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          <form id="take-form" onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="take-body" className="mb-1 block text-sm font-medium">
                Your take
              </label>
              <Textarea
                id="take-body"
                value={body}
                onChange={(event) => setBody(event.target.value)}
                maxLength={MAX_BODY}
                rows={5}
                placeholder="e.g. Nobody in this league finishes above .500 against the East"
                required
              />
              <p className="mt-1 text-right text-xs tabular-nums text-muted-foreground">
                {remaining} left
              </p>
            </div>

            <div>
              <label htmlFor="take-wager" className="mb-1 block text-sm font-medium">
                What You&apos;ll Bet{' '}
                <span className="font-normal text-muted-foreground">(optional)</span>
              </label>
              <Input
                id="take-wager"
                value={wager}
                onChange={(event) => setWager(event.target.value)}
                maxLength={MAX_WAGER}
                placeholder="e.g. $20, or 40 FAAB"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                What you&apos;re risking against anyone who says Hell Nah. Free text — say the
                currency. If the take misses, you pay out everyone who faded it. Leave this
                blank and nobody can bet against the take at all.
              </p>
            </div>

            <div>
              <label htmlFor="take-milestone" className="mb-1 block text-sm font-medium">
                Resolves
              </label>
              <MilestoneField
                id="take-milestone"
                value={milestone}
                onChange={setMilestone}
                options={milestoneOptions(seasonConfig)}
                disabled={isEdit}
                minDate={isEdit ? undefined : today}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {isEdit
                  ? 'A take cannot be moved to a different milestone once posted.'
                  : 'Pick a week, a date, or say it in your own words. The board is sorted by this, so takes come due in order.'}
              </p>
            </div>

            {error && <p className="text-sm text-destructive">{error}</p>}
          </form>
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="take-form" disabled={submitting}>
            {submitting ? 'Saving…' : isEdit ? 'Save changes' : 'Post take'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default AddTakeDialog;
