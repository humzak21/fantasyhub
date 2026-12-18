/**
 * What the bracket's submission window says about itself. The rule is the
 * database's (`playoff_bracket_state`); this only words its answer, so the
 * header badge and the admin card say the same thing.
 */

export const BRACKET_MODES = [
  { id: 'auto', label: 'Automatic' },
  { id: 'open', label: 'Open' },
  { id: 'closed', label: 'Closed' },
];

/**
 * One short line for a badge: the countdown while open, otherwise why not.
 */
export function describeBracketWindow(status) {
  if (!status) return 'Submissions closed';
  const week = status.opensAfterWeek ?? 14;

  if (status.canSubmit) {
    if (status.reason === 'forced_open') {
      return status.timeRemaining ? `Open · ${status.timeRemaining}` : 'Open (set by admin)';
    }
    return status.timeRemaining || 'Submissions open';
  }

  switch (status.reason) {
    case 'awaiting_scores':
      return `Opens when week ${week} is scored`;
    case 'forced_closed':
      return 'Closed by admin';
    case 'no_deadline':
      return 'No deadline set';
    default:
      return 'Submissions closed';
  }
}
