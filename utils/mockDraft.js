/**
 * The mock draft's rules: draft order, the board for a format, how a computer
 * team picks, and how a finished roster is set and graded. Pure, so the page
 * renders what these return and the tests hold them.
 */

export const SCORING = {
  ppr: { label: 'PPR', perReception: 1 },
  half: { label: 'Half PPR', perReception: 0.5 },
  standard: { label: 'Standard', perReception: 0 }
};

export const SKILL_POSITIONS = ['QB', 'RB', 'WR', 'TE'];
export const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DST'];

const FLEX_ELIGIBLE = ['RB', 'WR', 'TE'];
const SUPERFLEX_ELIGIBLE = ['QB', 'RB', 'WR', 'TE'];

/**
 * The league's own lineup, QB/2RB/2WR/TE/FLEX/D/ST/K (see CLAUDE.md, "The power
 * ranking is roster-aware"), with an optional superflex slot.
 */

/**
 * The league's own draft, read from ESPN's league settings on 2026-12-15:
 * fourteen teams, full PPR (a reception is a point), one QB, and four bench
 * slots. The IR slot is not drafted. A new draft starts from these.
 */
export const LEAGUE_DRAFT = Object.freeze({ teams: 14, scoring: 'ppr', superflex: false, bench: 4 });
export function lineupSlots({ superflex = false } = {}) {
  const slots = [
    { id: 'QB', label: 'QB', eligible: ['QB'] },
    { id: 'RB1', label: 'RB', eligible: ['RB'] },
    { id: 'RB2', label: 'RB', eligible: ['RB'] },
    { id: 'WR1', label: 'WR', eligible: ['WR'] },
    { id: 'WR2', label: 'WR', eligible: ['WR'] },
    { id: 'TE', label: 'TE', eligible: ['TE'] },
    { id: 'FLEX', label: 'FLEX', eligible: FLEX_ELIGIBLE }
  ];
  if (superflex) slots.push({ id: 'SFLEX', label: 'SFLEX', eligible: SUPERFLEX_ELIGIBLE });
  slots.push({ id: 'DST', label: 'D/ST', eligible: ['DST'] }, { id: 'K', label: 'K', eligible: ['K'] });
  return slots;
}

export function normalizeSettings({
  teams = LEAGUE_DRAFT.teams,
  slot = 1,
  scoring = LEAGUE_DRAFT.scoring,
  superflex = LEAGUE_DRAFT.superflex,
  bench = LEAGUE_DRAFT.bench
} = {}) {
  const size = Math.min(14, Math.max(4, Math.round(teams)));
  const sf = Boolean(superflex);
  const benchSize = Math.min(8, Math.max(4, Math.round(bench)));
  return {
    teams: size,
    slot: Math.min(size, Math.max(1, Math.round(slot))),
    scoring: SCORING[scoring] ? scoring : 'ppr',
    superflex: sf,
    bench: benchSize,
    rounds: lineupSlots({ superflex: sf }).length + benchSize
  };
}

/** Snake order: the team index (0-based) on the clock at each overall pick. */
export function snakeOrder(teams, rounds) {
  const order = [];
  for (let r = 0; r < rounds; r += 1) {
    for (let i = 0; i < teams; i += 1) order.push(r % 2 === 0 ? i : teams - 1 - i);
  }
  return order;
}

/** Round and pick in round, both from 1, for an overall pick index from 0. */
export function pickLabel(index, teams) {
  const round = Math.floor(index / teams) + 1;
  const inRound = (index % teams) + 1;
  return { round, inRound, text: `${round}.${String(inRound).padStart(2, '0')}` };
}

export function formatPoints(player, scoring) {
  const per = SCORING[scoring]?.perReception ?? 1;
  return Math.round((player.pts - player.rec * (1 - per)) * 10) / 10;
}

/**
 * How many at each position a league like this starts, which is where value
 * over replacement is measured from. Flex shares go to the backs and receivers
 * the way leagues actually fill them.
 */
function replacementDepth({ teams, superflex }) {
  return {
    QB: teams * (superflex ? 2 : 1) + Math.ceil(teams / 4),
    RB: Math.round(teams * 2.6),
    WR: Math.round(teams * 2.9),
    TE: teams + Math.ceil(teams / 3)
  };
}

/**
 * The pool re-cut for a format: format points, position ranks and `adp`, the
 * order computer teams (and the default sort) follow.
 *
 * The hand-written board is a PPR one-QB board, so it is used as is there.
 * Elsewhere half its weight goes to value over replacement in that format, so
 * a standard league lifts the backs and a superflex league lifts quarterbacks
 * without anybody writing a second board. Kickers and defenses always come
 * last.
 */
export function buildBoard(pool, settings) {
  const { scoring, superflex } = settings;
  const withPoints = pool.map((p) => ({ ...p, fmtPts: formatPoints(p, scoring) }));

  const posRank = new Map();
  for (const pos of POSITIONS) {
    withPoints
      .filter((p) => p.pos === pos)
      .sort((a, b) => b.fmtPts - a.fmtPts || a.rank - b.rank)
      .forEach((p, i) => posRank.set(p.id, i + 1));
  }

  const skill = withPoints.filter((p) => SKILL_POSITIONS.includes(p.pos));
  let score;
  if (scoring === 'ppr' && !superflex) {
    score = new Map(skill.map((p) => [p.id, p.rank]));
  } else {
    const depth = replacementDepth(settings);
    const replacement = {};
    for (const pos of SKILL_POSITIONS) {
      const sorted = skill.filter((p) => p.pos === pos).map((p) => p.fmtPts).sort((a, b) => b - a);
      replacement[pos] = sorted[Math.min(depth[pos], sorted.length) - 1] ?? 0;
    }
    const byValue = [...skill].sort(
      (a, b) => b.fmtPts - replacement[b.pos] - (a.fmtPts - replacement[a.pos]) || a.rank - b.rank
    );
    const valueRank = new Map(byValue.map((p, i) => [p.id, i + 1]));
    const baseRank = new Map([...skill].sort((a, b) => a.rank - b.rank).map((p, i) => [p.id, i + 1]));
    score = new Map(skill.map((p) => [p.id, 0.5 * baseRank.get(p.id) + 0.5 * valueRank.get(p.id)]));
  }

  const ordered = [...skill].sort((a, b) => score.get(a.id) - score.get(b.id) || a.rank - b.rank);
  const tail = withPoints
    .filter((p) => !SKILL_POSITIONS.includes(p.pos))
    .sort((a, b) => b.fmtPts - a.fmtPts || a.rank - b.rank);

  return [...ordered, ...tail].map((p, i) => ({ ...p, adp: i + 1, posRank: posRank.get(p.id) }));
}

function countByPos(roster) {
  const counts = { QB: 0, RB: 0, WR: 0, TE: 0, K: 0, DST: 0 };
  for (const p of roster) counts[p.pos] += 1;
  return counts;
}

/**
 * The player a computer team takes: the best of the board's next few, nudged
 * by what the roster already holds and a little noise, so two drafts do not go
 * the same way. `random` is injectable so a test can fix it.
 *
 * - One kicker and one defense each, in the last two rounds, and taken there
 *   for certain if still missing.
 * - A second quarterback waits until round 9 in a one-QB league; a third is
 *   never taken there. Superflex teams want two early and stop at three.
 * - A second tight end waits until round 8; a third is never taken.
 */
export function chooseCpuPick({ board, taken, roster, round, settings, random = Math.random }) {
  const { rounds, superflex } = settings;
  const counts = countByPos(roster);
  const left = rounds - round + 1;
  const missingSpecial = ['K', 'DST'].filter((pos) => counts[pos] === 0);

  const available = board.filter((p) => !taken.has(p.id));
  if (available.length === 0) return null;

  if (missingSpecial.length >= left) {
    const pos = missingSpecial[0];
    return available.find((p) => p.pos === pos) ?? available[0];
  }

  // A position the roster is full at is not a candidate at all, so a late
  // round whose next twelve names are quarterbacks still finds a receiver.
  const blocked = (pos) =>
    ((pos === 'K' || pos === 'DST') && (counts[pos] > 0 || left > 2)) ||
    (pos === 'QB' && counts.QB >= (superflex ? 3 : 2)) ||
    (pos === 'TE' && counts.TE >= 2);
  const candidates = [];
  for (const p of available) {
    if (candidates.length >= 12) break;
    if (!blocked(p.pos)) candidates.push(p);
  }
  if (candidates.length === 0) return available[0];

  const noise = 2 + round * 0.35;
  let best = null;
  let bestScore = Infinity;
  candidates.forEach((p, index) => {
    let penalty = 0;
    if (p.pos === 'QB' && !superflex && counts.QB === 1 && round < 9) penalty += 30;
    if (p.pos === 'QB' && superflex && counts.QB === 2 && round < 10) penalty += 25;
    if (p.pos === 'TE' && counts.TE === 1 && round < 8) penalty += 20;
    if ((p.pos === 'RB' || p.pos === 'WR') && counts[p.pos] >= 6) penalty += 12;
    // A slot with nobody in it late in the draft gets filled.
    if (counts[p.pos] === 0 && SKILL_POSITIONS.includes(p.pos) && left <= 5) penalty -= 15;
    const value = index + penalty + random() * noise;
    if (value < bestScore) {
      bestScore = value;
      best = p;
    }
  });
  return best;
}

/** The best lineup a roster can field, by format points, and the bench. */
export function setLineup(roster, settings) {
  const slots = lineupSlots(settings);
  const remaining = [...roster].sort((a, b) => b.fmtPts - a.fmtPts);
  const take = (eligible) => {
    const i = remaining.findIndex((p) => eligible.includes(p.pos));
    return i === -1 ? null : remaining.splice(i, 1)[0];
  };
  // Fixed slots first, then the flexes, so a flex never takes a player a
  // fixed slot needed.
  const filled = new Map();
  for (const slot of slots) if (slot.eligible.length === 1) filled.set(slot.id, take(slot.eligible));
  for (const slot of slots) if (slot.eligible.length > 1) filled.set(slot.id, take(slot.eligible));
  const starters = slots.map((slot) => ({ slot, player: filled.get(slot.id) }));
  const total = starters.reduce((sum, s) => sum + (s.player?.fmtPts ?? 0), 0);
  return { starters, bench: remaining, total: Math.round(total * 10) / 10 };
}

const GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D'];

/** Every team's projected starting lineup, ranked, with a letter grade. */
export function gradeTeams(rosters, settings) {
  const rows = rosters.map((roster, team) => ({ team, ...setLineup(roster, settings) }));
  const sorted = [...rows].sort((a, b) => b.total - a.total);
  return sorted.map((row, i) => {
    const share = sorted.length === 1 ? 0 : i / (sorted.length - 1);
    return { ...row, place: i + 1, grade: GRADES[Math.min(GRADES.length - 1, Math.floor(share * GRADES.length))] };
  });
}

/** A seeded generator, so a test (or a shared draft) can replay the same picks. */
export function seededRandom(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Plays computer picks from `picks.length` until it is the viewer's turn or
 * the draft is over. Returns the new pick list.
 */
export function runCpuPicks({ board, picks, settings, userTeam, random = Math.random, limit = Infinity }) {
  const order = snakeOrder(settings.teams, settings.rounds);
  const next = [...picks];
  const taken = new Set(next.map((p) => p.playerId));
  const byId = new Map(board.map((p) => [p.id, p]));
  let made = 0;
  while (next.length < order.length && order[next.length] !== userTeam && made < limit) {
    const team = order[next.length];
    const roster = next.filter((p) => p.team === team).map((p) => byId.get(p.playerId));
    const round = Math.floor(next.length / settings.teams) + 1;
    const choice = chooseCpuPick({ board, taken, roster, round, settings, random });
    if (!choice) break;
    next.push({ team, playerId: choice.id });
    taken.add(choice.id);
    made += 1;
  }
  return next;
}
