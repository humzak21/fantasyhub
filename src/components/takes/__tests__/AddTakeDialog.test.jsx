/**
 * The composer's milestone control: a fixed milestone is one choice, and
 * "Pick a date…" or "Something else…" opens a date picker or a text box under
 * it. What matters is what reaches `onSubmit` — the four milestone columns,
 * exactly one of week, date and label set — and that a half-filled custom
 * milestone is said rather than sent.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { AddTakeDialog } from '../AddTakeDialog.jsx';

const CONFIG = { regularSeasonWeeks: 14, weekCount: 17 };

function renderDialog(props = {}) {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const onOpenChange = vi.fn();
  render(
    <AddTakeDialog
      open
      onOpenChange={onOpenChange}
      seasonConfig={CONFIG}
      onSubmit={onSubmit}
      {...props}
    />
  );
  return { onSubmit, onOpenChange, user: userEvent.setup() };
}

async function choose(user, name) {
  await user.click(screen.getByRole('combobox', { name: /resolves/i }));
  await user.click(await screen.findByRole('option', { name }));
}

describe('AddTakeDialog milestones', () => {
  it('posts a take in the author\'s own words', async () => {
    const { onSubmit, user } = renderDialog();

    await user.type(screen.getByLabelText('Your take'), 'Jits wins a title');
    await choose(user, 'Something else…');
    await user.type(screen.getByRole('textbox', { name: 'Resolves when' }), '  By 2028 ');
    await user.click(screen.getByRole('button', { name: 'Post take' }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        body: 'Jits wins a title',
        wager: null,
        targetType: 'custom',
        targetWeek: null,
        targetDate: null,
        targetLabel: 'By 2028'
      })
    );
  });

  it('says what is missing instead of posting a blank custom milestone', async () => {
    const { onSubmit, user } = renderDialog();

    await user.type(screen.getByLabelText('Your take'), 'Jits wins a title');
    await choose(user, 'Something else…');
    await user.click(screen.getByRole('button', { name: 'Post take' }));

    expect(await screen.findByText(/say when this take resolves/i)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('posts a take on a picked date', async () => {
    const { onSubmit, user } = renderDialog();

    await user.type(screen.getByLabelText('Your take'), 'A first-round pick moves');
    await choose(user, 'Pick a date…');
    const picker = screen.getByLabelText('Resolves on');
    expect(picker).toHaveAttribute('type', 'date');
    await user.type(picker, '2099-02-07');
    await user.click(screen.getByRole('button', { name: 'Post take' }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ targetType: 'date', targetDate: '2099-02-07', targetWeek: null })
      )
    );
  });

  it('refuses a date that has already passed', async () => {
    const { onSubmit, user } = renderDialog();

    await user.type(screen.getByLabelText('Your take'), 'A first-round pick moves');
    await choose(user, 'Pick a date…');
    const picker = screen.getByLabelText('Resolves on');
    await user.type(picker, '2001-01-01');
    await user.click(screen.getByRole('button', { name: 'Post take' }));

    // The picker's `min` is today, so the browser refuses the form before it
    // submits; `milestoneFromForm`'s `notBefore` is the check behind it.
    expect(picker).toHaveAttribute('min');
    expect(picker.validity.rangeUnderflow).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows a custom milestone, fixed, when rewording a take', () => {
    renderDialog({
      take: {
        id: 't1',
        body: 'Jits wins a title',
        wager: null,
        targetType: 'custom',
        targetWeek: null,
        targetLabel: 'Before the next NFL season'
      }
    });

    const label = screen.getByRole('textbox', { name: 'Resolves when' });
    expect(label).toHaveValue('Before the next NFL season');
    expect(label).toBeDisabled();
  });
});
