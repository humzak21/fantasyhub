import { describe, expect, it } from 'vitest';

import { PLAYER_POOL } from '../../src/components/mockdraft/playerPool2027.js';
import {
  buildBoard,
  chooseCpuPick,
  formatPoints,
  gradeTeams,
  lineupSlots,
  normalizeSettings,
  pickLabel,
  reachLimit,
  teamProfiles,
  upcomingPicks,
  runCpuPicks,
  seededRandom,
  setLineup,
  snakeOrder
} from '../mockDraft.js';

describe('the player pool', () => {
  it('has unique ids and every position', () => {
    const ids = new Set(PLAYER_POOL.map((p) => p.id));
    expect(ids.size).toBe(PLAYER_POOL.length);
    for (const pos of ['QB', 'RB', 'WR', 'TE', 'K', 'DST']) {
      expect(PLAYER_POOL.filter((p) => p.pos === pos).length).toBeGreaterThanOrEqual(16);
    }
  });

  it('is deep enough for the biggest draft the page allows', () => {
    const settings = normalizeSettings({ teams: 14, superflex: true, bench: 8 });
    expect(PLAYER_POOL.length).toBeGreaterThan(settings.teams * settings.rounds);
  });

  it('marks rookies by having no NFL team and a college', () => {
    for (const p of PLAYER_POOL.filter((x) => x.rookie)) expect(p.college).toBeTruthy();
    expect(PLAYER_POOL.find((p) => p.name === 'Jeremiah Smith').rookie).toBe(true);
  });
});

describe('settings and order', () => {
  it("defaults to this league's draft: 14 teams, PPR, one QB, nine starters and four on the bench", () => {
    const s = normalizeSettings();
    expect(s.teams).toBe(14);
    expect(s.scoring).toBe('ppr');
    expect(s.superflex).toBe(false);
    expect(s.bench).toBe(4);
    expect(lineupSlots(s).map((x) => x.id)).toEqual(['QB', 'RB1', 'RB2', 'WR1', 'WR2', 'TE', 'FLEX', 'DST', 'K']);
    expect(s.rounds).toBe(13);
    expect(normalizeSettings({ superflex: true }).rounds).toBe(14);
  });

  it('snakes', () => {
    expect(snakeOrder(3, 3)).toEqual([0, 1, 2, 2, 1, 0, 0, 1, 2]);
    expect(pickLabel(13, 12).text).toBe('2.02');
  });
});

describe('the board', () => {
  it('derives half-PPR and standard from receptions', () => {
    const p = { pts: 300, rec: 100 };
    expect(formatPoints(p, 'ppr')).toBe(300);
    expect(formatPoints(p, 'half')).toBe(250);
    expect(formatPoints(p, 'standard')).toBe(200);
  });

  it('keeps the written order for PPR one-QB, with kickers and defenses last', () => {
    const board = buildBoard(PLAYER_POOL, normalizeSettings());
    expect(board[0].name).toBe('Jahmyr Gibbs');
    const firstSpecial = board.findIndex((p) => p.pos === 'K' || p.pos === 'DST');
    expect(board.slice(firstSpecial).every((p) => p.pos === 'K' || p.pos === 'DST')).toBe(true);
  });

  it('lifts quarterbacks in superflex and backs in standard', () => {
    const avgAdp = (board, pos, n) =>
      board.filter((p) => p.pos === pos).slice(0, n).reduce((s, p) => s + p.adp, 0) / n;
    const ppr = buildBoard(PLAYER_POOL, normalizeSettings());
    const sf = buildBoard(PLAYER_POOL, normalizeSettings({ superflex: true }));
    const std = buildBoard(PLAYER_POOL, normalizeSettings({ scoring: 'standard' }));
    expect(avgAdp(sf, 'QB', 10)).toBeLessThan(avgAdp(ppr, 'QB', 10));
    expect(avgAdp(std, 'RB', 20)).toBeLessThan(avgAdp(ppr, 'RB', 20));
  });
});

describe('computer picks', () => {
  const settings = normalizeSettings({ teams: 12 });
  const board = buildBoard(PLAYER_POOL, settings);

  it('takes no kicker or defense before the last two rounds, and one of each there', () => {
    const picks = runCpuPicks({ board, picks: [], settings, userTeam: -1, random: seededRandom(7) });
    expect(picks.length).toBe(settings.teams * settings.rounds);
    const byId = new Map(board.map((p) => [p.id, p]));
    for (let team = 0; team < settings.teams; team += 1) {
      const mine = picks.map((p, i) => ({ ...p, i })).filter((p) => p.team === team);
      const roster = mine.map((p) => byId.get(p.playerId));
      expect(roster.filter((p) => p.pos === 'K')).toHaveLength(1);
      expect(roster.filter((p) => p.pos === 'DST')).toHaveLength(1);
      expect(roster.filter((p) => p.pos === 'QB').length).toBeGreaterThanOrEqual(1);
      expect(roster.filter((p) => p.pos === 'QB').length).toBeLessThanOrEqual(2);
      expect(roster.filter((p) => p.pos === 'TE').length).toBeLessThanOrEqual(2);
      for (const p of mine) {
        if (['K', 'DST'].includes(byId.get(p.playerId).pos)) {
          expect(Math.floor(p.i / settings.teams) + 1).toBeGreaterThan(settings.rounds - 2);
        }
      }
      // Every starting slot can be filled.
      expect(setLineup(roster, settings).starters.every((s) => s.player)).toBe(true);
    }
    expect(new Set(picks.map((p) => p.playerId)).size).toBe(picks.length);
  });

  it("stops at the viewer's pick", () => {
    const picks = runCpuPicks({ board, picks: [], settings: { ...settings }, userTeam: 4, random: seededRandom(1) });
    expect(picks).toHaveLength(4);
  });

  it('does not take a second QB early in a one-QB league', () => {
    const qb = board.find((p) => p.pos === 'QB');
    const nextQb = board.filter((p) => p.pos === 'QB')[1];
    const taken = new Set(board.filter((p) => p.adp < nextQb.adp && p.id !== qb.id && p.pos !== 'QB').map((p) => p.id));
    const choice = chooseCpuPick({ board, taken, roster: [qb], round: 3, settings, random: () => 0 });
    expect(choice.pos).not.toBe('QB');
  });
});

describe('lineups and grades', () => {
  it('fills fixed slots before the flex and grades the field in order', () => {
    const settings = normalizeSettings({ teams: 4 });
    const board = buildBoard(PLAYER_POOL, settings);
    const picks = runCpuPicks({ board, picks: [], settings, userTeam: -1, random: seededRandom(3) });
    const byId = new Map(board.map((p) => [p.id, p]));
    const rosters = [0, 1, 2, 3].map((t) => picks.filter((p) => p.team === t).map((p) => byId.get(p.playerId)));
    const graded = gradeTeams(rosters, settings);
    expect(graded.map((g) => g.place)).toEqual([1, 2, 3, 4]);
    expect(graded[0].total).toBeGreaterThanOrEqual(graded[3].total);
    expect(graded[0].grade).toBe('A+');
    const flex = graded[0].starters.find((s) => s.slot.id === 'FLEX');
    expect(['RB', 'WR', 'TE']).toContain(flex.player.pos);
  });
});

describe('educated randomness', () => {
  const settings = normalizeSettings();
  const board = buildBoard(PLAYER_POOL, settings);
  const byId = new Map(board.map((p) => [p.id, p]));

  it('replays a seed exactly and varies across seeds', () => {
    const a = runCpuPicks({ board, picks: [], settings, userTeam: -1, seed: 42 });
    const b = runCpuPicks({ board, picks: [], settings, userTeam: -1, seed: 42 });
    const c = runCpuPicks({ board, picks: [], settings, userTeam: -1, seed: 43 });
    expect(b).toEqual(a);
    const firstThree = (picks) => picks.slice(0, settings.teams * 3).map((p) => p.playerId).join();
    expect(firstThree(c)).not.toBe(firstThree(a));
  });

  it('resumes a seeded draft where it stopped', () => {
    const whole = runCpuPicks({ board, picks: [], settings, userTeam: -1, seed: 9 });
    const half = runCpuPicks({ board, picks: [], settings, userTeam: -1, seed: 9, limit: 40 });
    expect(runCpuPicks({ board, picks: half, settings, userTeam: -1, seed: 9 })).toEqual(whole);
  });

  it('reaches past the limit only to fill a starting slot, and rarely', () => {
    let skillPicks = 0;
    let reaches = 0;
    for (let seed = 1; seed <= 25; seed += 1) {
      const picks = runCpuPicks({ board, picks: [], settings, userTeam: -1, seed });
      picks.forEach((pick, i) => {
        const p = byId.get(pick.playerId);
        if (p.pos === 'K' || p.pos === 'DST') return;
        skillPicks += 1;
        if (p.adp > i + 1 + reachLimit(i + 1)) {
          reaches += 1;
          // A forced reach happens late, when the bench has run out.
          expect(Math.floor(i / settings.teams) + 1).toBeGreaterThan(settings.rounds - 6);
        }
      });
    }
    expect(reaches / skillPicks).toBeLessThan(0.02);
  });

  it('gives teams profiles from the seed', () => {
    expect(teamProfiles(14, 5)).toEqual(teamProfiles(14, 5));
    expect(teamProfiles(14, 5)).toHaveLength(14);
  });
});

describe('upcoming picks', () => {
  it('lists the picks to come and marks the viewer\'s', () => {
    const settings = normalizeSettings({ teams: 4, bench: 4 });
    const next = upcomingPicks({ settings, made: 2, userTeam: 0, count: 6 });
    expect(next.map((p) => p.text)).toEqual(['1.03', '1.04', '2.01', '2.02', '2.03', '2.04']);
    expect(next.filter((p) => p.mine).map((p) => p.text)).toEqual(['2.04']);
  });
});
