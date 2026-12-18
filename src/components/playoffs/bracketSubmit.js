/**
 * What stands between a member and submitting their bracket.
 *
 * Two things, not one: every matchup picked, and the championship combined
 * point total (the tiebreaker). The page used to count only the first and the
 * button checked both, so a member with 20/20 picked and no total read
 * "0 remaining" beside a disabled "Select 0 More". On a phone the total's box
 * is halfway down a long stacked page, so nothing pointed at it.
 */

/** The id of the point-total field, so the submit button can take you to it. */
export const POINT_TOTAL_FIELD_ID = 'bracket-championship-point-total';

/**
 * A typed point total as a positive number, or null.
 *
 * Accepts a comma as the decimal mark ("124,34"): a phone set to a comma
 * locale offers one on its decimal keypad, and `parseFloat` would read it as
 * 124 while a number input would report it as empty.
 */
export function parsePointTotal(raw) {
    if (raw == null) return null;
    const text = String(raw).trim().replace(',', '.');
    if (!/^\d*\.?\d+$|^\d+\.$/.test(text)) return null;
    const value = Number.parseFloat(text);
    return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * @returns {{ ready: boolean, picksLeft: number, needsTotal: boolean }}
 */
export function submitReadiness({ picksCount, totalMatchups, pointTotal }) {
    const picksLeft = Math.max(0, totalMatchups - picksCount);
    const needsTotal = parsePointTotal(pointTotal) == null;
    return { ready: picksLeft === 0 && !needsTotal, picksLeft, needsTotal };
}

/** The submit button's label while the bracket is not ready. */
export function pendingButtonLabel({ picksLeft, needsTotal }) {
    if (picksLeft > 0) return `Select ${picksLeft} More`;
    if (needsTotal) return 'Add Point Total';
    return 'Submit Picks';
}
