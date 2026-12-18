/**
 * The admin's view of each member's bracket: the same bracket the Bracket tab
 * draws, filled with that member's picks, and nothing on it to press.
 */

import { render, screen, within } from '../../../test/renderWithProviders.jsx';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../../services/db/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getDb: () => ({ divisions: { getDivisions: async () => [] } })
}));

const { default: SubmissionBrackets } = await import('../SubmissionBrackets.jsx');

const T = {
  s1: { id: 's1', name: 'Alpha', owner: 'Alpha owner' },
  s2: { id: 's2', name: 'Bravo', owner: 'Bravo owner' },
  s3: { id: 's3', name: 'Charlie', owner: 'Charlie owner' },
  s4: { id: 's4', name: 'Delta', owner: 'Delta owner' },
  s5: { id: 's5', name: 'Echo', owner: 'Echo owner' },
  s6: { id: 's6', name: 'Foxtrot', owner: 'Foxtrot owner' }
};

const game = (id, type, team1, team2 = null, winnerTeamId = null) => ({
  id,
  type,
  week: type === 'playoff_semifinals' ? 16 : type === 'playoff_championship' ? 17 : 15,
  team1,
  team2,
  team1Id: team1?.id ?? null,
  team2Id: team2?.id ?? null,
  winnerTeamId
});

// Round 1 is played: Charlie (3) beat Foxtrot (6); Delta v Echo is not.
const playoffGames = [
  game('bye-1', 'bye', T.s1),
  game('bye-2', 'bye', T.s2),
  game('r1-top', 'playoff_first_round', T.s3, T.s6, 's3'),
  game('r1-low', 'playoff_first_round', T.s4, T.s5)
];

const seedByTeamId = new Map(Object.keys(T).map((id, i) => [id, i + 1]));

const pick = (userId, displayName, matchupId, team, extra = {}) => ({
  id: `${userId}-${matchupId}`,
  userId,
  displayName,
  matchupId,
  predictedWinnerTeamId: team.id,
  predictedWinner: team,
  gameId: null,
  isCorrect: null,
  ...extra
});

// Jo sent Foxtrot (6) and Echo (5) through, so the re-seed puts Foxtrot, the
// lowest survivor, against seed 1 and Echo against seed 2 — in Jo's bracket
// and nobody else's.
const jo = [
  pick('jo', 'Jo', 'r1_3v6', T.s6, { isCorrect: false }),
  pick('jo', 'Jo', 'r1_4v5', T.s5),
  pick('jo', 'Jo', 'semi_1', T.s1),
  pick('jo', 'Jo', 'championship', T.s1, { championshipPointTotal: 231.5 })
];
const sam = [pick('sam', 'Sam', 'r1_3v6', T.s3, { isCorrect: true })];

const props = {
  picksByUser: {
    sam: { displayName: 'Sam', picks: sam },
    jo: { displayName: 'Jo', picks: jo }
  },
  season: { id: 'season', year: 2026, regularSeasonWeeks: 14, playoffWeeks: 3 },
  playoffGames,
  bracketStatus: { canSubmit: true, resultsReleased: false },
  seedByTeamId,
  teamOwnerNames: []
};

const slotWith = (name) =>
  screen.getAllByRole('radiogroup').find((group) => group.textContent.includes(name));

describe('SubmissionBrackets', () => {
  it('lists each member with their pick count and point total, closed', () => {
    render(<SubmissionBrackets {...props} />);
    const rows = screen.getAllByRole('button', { expanded: false });
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Jo'),
      expect.stringContaining('Sam')
    ]);
    expect(rows[0]).toHaveTextContent('4/20 picks');
    expect(rows[0]).toHaveTextContent('231.5 pts');
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
  });

  it("draws a member's picks through the bracket, with nothing to press", async () => {
    const user = userEvent.setup();
    render(<SubmissionBrackets {...props} />);
    await user.click(screen.getByRole('button', { name: /Jo/ }));

    const bracket = screen.getByRole('region', { name: "Jo's bracket" });
    // The re-seed follows Jo's round-one picks: seed 1 meets Foxtrot (6),
    // seed 2 meets Echo (5).
    const semi1 = slotWith('Alpha');
    expect(within(semi1).getByText('Foxtrot')).toBeInTheDocument();
    expect(within(slotWith('Bravo')).getByText('Echo')).toBeInTheDocument();
    expect(within(semi1).getByRole('radio', { name: /Alpha/ })).toHaveAttribute('aria-checked', 'true');

    for (const radio of within(bracket).getAllByRole('radio')) {
      expect(radio).toBeDisabled();
    }
    expect(within(bracket).queryByRole('button', { name: /Submit|Edit Picks|Select/ })).not.toBeInTheDocument();
    expect(within(bracket).getByLabelText('Championship Combined Point Total')).toHaveValue('231.5');
  });

  it('marks decided games right or wrong, and leaves undecided ones alone', async () => {
    const user = userEvent.setup();
    render(<SubmissionBrackets {...props} />);
    await user.click(screen.getByRole('button', { name: /Jo/ }));

    expect(within(slotWith('Charlie')).getByText('Wrong')).toBeInTheDocument();
    const lower = slotWith('Delta');
    expect(within(lower).queryByText(/Wrong|Correct/)).not.toBeInTheDocument();
  });

  it('opens one bracket at a time', async () => {
    const user = userEvent.setup();
    render(<SubmissionBrackets {...props} />);
    await user.click(screen.getByRole('button', { name: /Jo/ }));
    await user.click(screen.getByRole('button', { name: /Sam/ }));

    expect(screen.queryByRole('region', { name: "Jo's bracket" })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: "Sam's bracket" })).toBeInTheDocument();
  });

  it('says so when nobody has submitted', () => {
    render(<SubmissionBrackets {...props} picksByUser={{}} />);
    expect(screen.getByText('No submissions yet.')).toBeInTheDocument();
  });
});
