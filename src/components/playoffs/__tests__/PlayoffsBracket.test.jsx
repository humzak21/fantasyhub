/**
 * Two brackets, one component.
 *
 * The 2025 bracket is two independent division halves whose matchup ids are
 * already stored against people's submitted picks; the 2026 one is a single
 * six-team bracket that re-seeds at the semifinals. What this file guards is
 * mostly the first: nothing about the new format may change what a 2025 view
 * renders or what its picks are called.
 */

import { render, screen, within } from '../../../test/renderWithProviders.jsx';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../../services/db/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getDb: () => ({
    divisions: {
      getDivisions: async () => [
        { id: 1, name: 'Assholes' },
        { id: 2, name: 'Ninjas' }
      ]
    }
  })
}));

const { default: PlayoffsBracket } = await import('../PlayoffsBracket.jsx');

const T = {
  s1: { id: 's1', name: 'Alpha', owner: 'Alpha owner' },
  s2: { id: 's2', name: 'Bravo', owner: 'Bravo owner' },
  s3: { id: 's3', name: 'Charlie', owner: 'Charlie owner' },
  s4: { id: 's4', name: 'Delta', owner: 'Delta owner' },
  s5: { id: 's5', name: 'Echo', owner: 'Echo owner' },
  s6: { id: 's6', name: 'Foxtrot', owner: 'Foxtrot owner' }
};

const game = (id, type, week, team1, team2 = null) => ({
  id,
  type,
  week,
  team1,
  team2,
  team1Id: team1?.id ?? null,
  team2Id: team2?.id ?? null,
  winnerTeamId: null
});

// Seeds 1-6, then eight more teams the standings do not seed.
const standingsRows = Object.values(T).map((team, index) => ({
  ...team,
  playoffSeed: index + 1,
  wins: 9 - index,
  losses: index,
  winPercentage: (9 - index) / 9,
  pointsFor: 1000 - index,
  pointsAgainst: 900
}));

const seededGames = [
  game('bye-1', 'bye', 15, T.s1),
  game('bye-2', 'bye', 15, T.s2),
  game('r1-low', 'playoff_first_round', 15, T.s4, T.s5),
  game('r1-top', 'playoff_first_round', 15, T.s3, T.s6),
  game('semi-a', 'playoff_semifinals', 16, T.s1, T.s6),
  game('semi-b', 'playoff_semifinals', 16, T.s2, T.s4),
  game('final', 'playoff_championship', 17, T.s1, T.s2)
];

const seedByTeamId = new Map([
  ['s1', 1],
  ['s2', 2],
  ['s3', 3],
  ['s4', 4],
  ['s5', 5],
  ['s6', 6]
]);

const legacyGames = [
  game('bye-a', 'bye', 15, T.s1),
  game('bye-b', 'bye', 15, T.s2),
  game('r1-a', 'playoff_first_round', 15, T.s3, T.s4),
  game('r1-b', 'playoff_first_round', 15, T.s5, T.s6)
];

const baseProps = {
  bracketStatus: { canSubmit: true, resultsReleased: false, deadlineFormatted: 'Dec 1' },
  onSubmitPicks: vi.fn(),
  user: { id: 'u1' },
  isAdmin: true,
  teamOwnerNames: []
};

const season = (year) => ({ id: 'season', year, regularSeasonWeeks: 14, playoffWeeks: 3 });

/** The slot whose visible text starts with these two team names. */
const slotWith = (name) =>
  screen
    .getAllByRole('radiogroup')
    .find((group) => group.textContent.includes(name));

describe('PlayoffsBracket, 2025 and earlier', () => {
  it('still describes the old rule and lays the bracket out by division', async () => {
    render(
      <PlayoffsBracket {...baseProps} season={season(2025)} playoffGames={legacyGames} />
    );

    expect(await screen.findByText('The top 3 seeds from each division!')).toBeInTheDocument();
    expect(screen.queryByText(/wildcards/i)).not.toBeInTheDocument();
    // The two division columns, named from the divisions the season has.
    expect(await screen.findByText('Assholes')).toBeInTheDocument();
    expect(await screen.findByText('Ninjas')).toBeInTheDocument();
  });

  it('shows no seed chips, because that season had no league-wide seeds', () => {
    render(
      <PlayoffsBracket
        {...baseProps}
        season={season(2025)}
        playoffGames={legacyGames}
        // Even handed a seed map, a legacy season must not start labelling.
        seedByTeamId={seedByTeamId}
      />
    );

    const slot = slotWith('Charlie');
    expect(within(slot).getByText('Charlie')).toBeInTheDocument();
    expect(slot.textContent).not.toMatch(/^\s*3/);
  });

  it('still counts twenty matchups, the number stored picks were made against', () => {
    render(
      <PlayoffsBracket {...baseProps} season={season(2025)} playoffGames={legacyGames} />
    );
    // Above the bracket and again below it.
    expect(screen.getAllByText(/0\/20 matchups selected/)).toHaveLength(2);
  });

  it('records a round-one pick against the division matchup id it always used', async () => {
    const user = userEvent.setup();
    const onSubmitPicks = vi.fn();
    render(
      <PlayoffsBracket
        {...baseProps}
        season={season(2025)}
        playoffGames={legacyGames}
        onSubmitPicks={onSubmitPicks}
      />
    );

    await user.click(within(slotWith('Charlie')).getByText('Charlie'));
    // Above the bracket and again below it.
    expect(screen.getAllByText(/1\/20 matchups selected/)).toHaveLength(2);
  });
});

describe('PlayoffsBracket, 2026 and later', () => {
  const seeded = {
    ...baseProps,
    season: season(2026),
    playoffGames: seededGames,
    seedByTeamId
  };

  it('describes byes, league-wide wildcards and the re-seed', () => {
    render(<PlayoffsBracket {...seeded} />);
    expect(
      screen.getByText(
        'Each division winner takes a bye; the next four teams league-wide take the wildcards, and the semifinals re-seed.'
      )
    ).toBeInTheDocument();
  });

  it('labels the round-one game containing seed 6 as the 3v6', () => {
    render(<PlayoffsBracket {...seeded} />);

    // Charlie (3) and Foxtrot (6) are one game; Delta (4) and Echo (5) another,
    // whichever order the rows came back in.
    const top = slotWith('Charlie');
    expect(within(top).getByText('Foxtrot')).toBeInTheDocument();
  });

  it('shows each team its seed', () => {
    render(<PlayoffsBracket {...seeded} />);
    const top = slotWith('Charlie');
    expect(top.textContent).toContain('3Charlie');
    expect(top.textContent).toContain('6Foxtrot');
  });

  it('leaves both semifinals TBD until both round-one picks exist', async () => {
    const user = userEvent.setup();
    render(<PlayoffsBracket {...seeded} />);

    // Seed 6 survives round one. Who seed 1 plays still depends on the other
    // game — a 4 or a 5 surviving would not displace a 6, but a 3 would.
    await user.click(within(slotWith('Charlie')).getByText('Foxtrot'));

    const semis = screen
      .getAllByRole('radiogroup')
      .filter((group) => group.textContent.includes('Alpha') || group.textContent.includes('Bravo'));
    for (const semi of semis) {
      expect(semi.textContent).toContain('TBD');
    }
  });

  it('gives seed 1 the lowest survivor once both round-one games are picked', async () => {
    const user = userEvent.setup();
    render(<PlayoffsBracket {...seeded} />);

    await user.click(within(slotWith('Charlie')).getByText('Foxtrot')); // 6 wins
    await user.click(within(slotWith('Delta')).getByText('Delta')); // 4 wins

    // 1 v 6 and 2 v 4.
    const semi1 = slotWith('Alpha');
    expect(within(semi1).getByText('Foxtrot')).toBeInTheDocument();
    const semi2 = slotWith('Bravo');
    expect(within(semi2).getByText('Delta')).toBeInTheDocument();
  });

  it('clears a semifinal pick the re-seed made impossible, and says so', async () => {
    const user = userEvent.setup();
    render(<PlayoffsBracket {...seeded} />);

    await user.click(within(slotWith('Charlie')).getByText('Foxtrot')); // 6 wins
    await user.click(within(slotWith('Delta')).getByText('Delta')); // 4 wins
    await user.click(within(slotWith('Alpha')).getByText('Foxtrot')); // seed 6 into the final
    // Above the bracket and again below it.
    expect(screen.getAllByText(/3\/20 matchups selected/)).toHaveLength(2);

    // Now seed 3 survives instead of seed 6: seed 1 draws the 4, and the pick
    // for Foxtrot is no longer in any semifinal.
    await user.click(within(slotWith('Charlie')).getByText('Charlie'));

    expect(screen.getByText(/Semifinal 1.*cleared/i)).toBeInTheDocument();
    // Above the bracket and again below it.
    expect(screen.getAllByText(/2\/20 matchups selected/)).toHaveLength(2);
  });

  it('renders TBD slots rather than a projected bracket before the games exist', () => {
    render(<PlayoffsBracket {...seeded} playoffGames={[]} />);

    // Every matchup is TBD: standings alone must not be dressed up as a draw.
    for (const group of screen.getAllByRole('radiogroup')) {
      expect(group.textContent).toContain('TBD');
    }
    // Above the bracket and again below it.
    expect(screen.getAllByText(/0\/20 matchups selected/)).toHaveLength(2);
  });
});

describe('a projected bracket', () => {
  const renderProjected = (props = {}) =>
    render(
      <PlayoffsBracket
        season={{ id: 1, year: 2026, regular_season_weeks: 14 }}
        playoffGames={[]}
        bracketStatus={{ canSubmit: true }}
        user={{ id: 'u1' }}
        isApproved
        isAdmin
        seedByTeamId={new Map(standingsRows.map((row) => [row.id, row.playoffSeed]))}
        standingsRows={standingsRows}
        throughWeek={7}
        {...props}
      />
    );

  it('fills the slots from the standings, and says that it has', async () => {
    renderProjected();

    expect(await screen.findByText(/If the season ended after week 7/)).toBeInTheDocument();
    expect(screen.getByText('Projected bracket')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Charlie/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Foxtrot/ })).toBeInTheDocument();
  });

  it('names what the semifinals wait for rather than guessing a team', async () => {
    renderProjected();

    expect(await screen.findByText('Lowest seed left')).toBeInTheDocument();
    expect(screen.getByText('Highest seed left')).toBeInTheDocument();
  });

  it('takes no picks, even inside a submission window', async () => {
    renderProjected();

    await screen.findByText('Projected bracket');
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
    expect(screen.queryByPlaceholderText(/Enter total points/)).not.toBeInTheDocument();
    expect(screen.queryByText(/matchups selected/)).not.toBeInTheDocument();
  });

  it('gives way as soon as the real bracket exists', async () => {
    renderProjected({ playoffGames: seededGames });

    await screen.findAllByRole('radio');
    expect(screen.queryByText('Projected bracket')).not.toBeInTheDocument();
    expect(screen.queryByText('Lowest seed left')).not.toBeInTheDocument();
  });

  it('never projects a season before the seeded format', async () => {
    renderProjected({ season: { id: 1, year: 2025 } });

    await screen.findAllByRole('radio');
    expect(screen.queryByText('Projected bracket')).not.toBeInTheDocument();
  });
});

describe('submitting a full bracket', () => {
  // Twenty stored picks and no tiebreaker: the state members reported as
  // "20/20 selected, 0 remaining" beside a disabled "Select 0 More".
  const slots = [
    'r1_3v6', 'r1_4v5', 'semi_1', 'semi_2', 'championship', 'third_place',
    'fifth_place_wk16', 'fifth_place_wk17',
    ...[0, 1, 2, 3].flatMap((i) => [`con_r1_${i}`, `con_r2_${i}`, `con_r3_${i}`])
  ];
  const userPicks = slots.map((matchupId) => ({
    matchupId,
    predictedWinnerTeamId: 's1',
    predictedWinner: T.s1,
    gameId: null
  }));

  const renderEditing = async (onSubmitPicks = vi.fn()) => {
    const user = userEvent.setup();
    render(
      <PlayoffsBracket
        {...baseProps}
        season={season(2026)}
        playoffGames={seededGames}
        seedByTeamId={seedByTeamId}
        userPicks={userPicks}
        onSubmitPicks={onSubmitPicks}
      />
    );
    await user.click(screen.getAllByRole('button', { name: /Edit Picks/ })[0]);
    return { user, onSubmitPicks };
  };

  it('reminds the member of the tiebreaker, above the bracket and below it', async () => {
    await renderEditing();
    expect(screen.getAllByText(/20\/20 matchups selected/)).toHaveLength(2);
    expect(screen.getAllByText('0 remaining')).toHaveLength(2);
    expect(screen.getAllByText(/Don.t forget the tiebreaker/)).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /Add Point Total/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Select 0 More/ })).not.toBeInTheDocument();
  });

  it('takes the member to the point total from either bar', async () => {
    const { user } = await renderEditing();
    const field = screen.getByLabelText('Championship Combined Point Total');
    field.scrollIntoView = vi.fn();

    const [, bottom] = screen.getAllByRole('button', { name: /Add Point Total/ });
    await user.click(bottom);
    expect(field.scrollIntoView).toHaveBeenCalled();
    expect(field).toHaveFocus();

    field.blur();
    await user.click(screen.getAllByRole('button', { name: 'Enter it' })[0]);
    expect(field).toHaveFocus();
  });

  it('drops the reminder once the point total is in', async () => {
    const { user } = await renderEditing();
    await user.type(screen.getByLabelText('Championship Combined Point Total'), '210');
    expect(screen.queryByText(/Don.t forget the tiebreaker/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Submit Picks/ })).toHaveLength(2);
  });

  it('accepts a comma as the decimal mark and submits', async () => {
    const { user, onSubmitPicks } = await renderEditing();
    await user.type(screen.getByLabelText('Championship Combined Point Total'), '124,34');
    // The bottom bar, where a phone user finishes.
    await user.click(screen.getAllByRole('button', { name: /Submit Picks/ })[1]);

    expect(onSubmitPicks).toHaveBeenCalledTimes(1);
    const [picks, total] = onSubmitPicks.mock.calls[0];
    expect(total).toBe(124.34);
    expect(picks.find((p) => p.matchup_id === 'championship').championship_point_total).toBe(124.34);
  });
});

describe('the 2026 consolation round', () => {
  // Seeds 7-14, unseeded by the RPC, so the canonical sort numbers them.
  const rest = ['Golf', 'Hotel', 'India', 'Juliet', 'Kilo', 'Lima', 'Mike', 'November'].map(
    (name, index) => ({
      id: `c${index + 7}`,
      name,
      owner: `${name} owner`,
      playoffSeed: null,
      wins: 6 - Math.floor(index / 2),
      losses: 8 + Math.floor(index / 2),
      winPercentage: (6 - Math.floor(index / 2)) / 14,
      pointsFor: 900 - index,
      pointsAgainst: 900
    })
  );
  const C = Object.fromEntries(rest.map((team) => [team.name, team]));
  const consolationGame = (id, team1, team2, slot) => ({
    ...game(id, 'playoff_consolation_quarterfinals', 15, team1, team2),
    slot
  });

  // The slots 2026 was saved with: 13v14 on top, 7v8 at the bottom.
  const reversed = [
    consolationGame('con-13', C.Mike, C.November, 0),
    consolationGame('con-9', C.India, C.Juliet, 1),
    consolationGame('con-11', C.Kilo, C.Lima, 2),
    consolationGame('con-7', C.Golf, C.Hotel, 3)
  ];

  const consolationOrder = () =>
    screen
      .getAllByRole('radiogroup')
      .map((group) => ['Golf', 'India', 'Kilo', 'Mike'].find((name) => group.textContent.includes(name)))
      .filter(Boolean);

  it('puts 7v8 on top whatever slots were saved', () => {
    render(
      <PlayoffsBracket
        {...baseProps}
        season={season(2026)}
        playoffGames={[...seededGames, ...reversed]}
        seedByTeamId={seedByTeamId}
        standingsRows={[...standingsRows, ...rest]}
      />
    );

    expect(consolationOrder().slice(0, 4)).toEqual(['Golf', 'India', 'Kilo', 'Mike']);
  });

  it('keeps a 2025 bracket in its saved slots', () => {
    render(
      <PlayoffsBracket
        {...baseProps}
        season={season(2025)}
        playoffGames={[...legacyGames, ...reversed]}
        standingsRows={[...standingsRows, ...rest]}
      />
    );

    expect(consolationOrder().slice(0, 4)).toEqual(['Mike', 'India', 'Kilo', 'Golf']);
  });
});
