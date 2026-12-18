import { describe, it, expect } from 'vitest';
import { describeBracketWindow } from '../bracketWindow.js';

describe('describeBracketWindow', () => {
  it('counts down while the bracket is open on its own', () => {
    expect(describeBracketWindow({ canSubmit: true, reason: 'open', timeRemaining: '1h 5m remaining' }))
      .toBe('1h 5m remaining');
  });

  it('says what it is waiting for before the last regular week is scored', () => {
    expect(describeBracketWindow({ canSubmit: false, reason: 'awaiting_scores', opensAfterWeek: 14 }))
      .toBe('Opens when week 14 is scored');
  });

  it('names an admin override either way', () => {
    expect(describeBracketWindow({ canSubmit: false, reason: 'forced_closed' })).toBe('Closed by admin');
    expect(describeBracketWindow({ canSubmit: true, reason: 'forced_open', timeRemaining: null }))
      .toBe('Open (set by admin)');
  });

  it('is closed once the deadline has passed, or with no status at all', () => {
    expect(describeBracketWindow({ canSubmit: false, reason: 'deadline_passed' })).toBe('Submissions closed');
    expect(describeBracketWindow(null)).toBe('Submissions closed');
  });
});
