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
 * The starting slots a roster has not filled yet, and which positions would
 * fill one. The flex counts as filled by any back, receiver or tight end past
 * the fixed slots.
 */
export function startingNeeds(counts, superflex = false) {
  const fixed = { QB: 1, RB: 2, WR: 2, TE: 1 };
  const short = {};
  let extra = 0;
  for (const pos of ['RB', 'WR', 'TE']) {
    short[pos] = Math.max(0, fixed[pos] - counts[pos]);
    extra += Math.max(0, counts[pos] - fixed[pos]);
  }
  short.QB = Math.max(0, fixed.QB - counts.QB);
  const flex = extra >= 1 ? 0 : 1;
  let sflex = 0;
  if (superflex) sflex = counts.QB >= 2 || extra >= 2 ? 0 : 1;
  const total = short.QB + short.RB + short.WR + short.TE + flex + sflex;
  return {
    total,
    fills: (pos) =>
      short[pos] > 0 ||
      (flex > 0 && FLEX_ELIGIBLE.includes(pos)) ||
      (sflex > 0 && SUPERFLEX_ELIGIBLE.includes(pos))
  };
}

/** A normal draw, Box-Muller over the given uniform source. */
function gaussian(random) {
  const u = Math.max(random(), 1e-9);
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const LEANS = ['RB', 'WR', 'QB', 'TE', null, null, null];

/**
 * Each computer team's habits for one draft: maybe a position it leans
 * toward early, maybe a soft spot for rookies. Seeded, so a resumed draft
 * keeps the same personalities.
 */
export function teamProfiles(teams, seed) {
  const random = seededRandom(seed);
  return Array.from({ length: teams }, () => ({
    lean: LEANS[Math.floor(random() * LEANS.length)],
    rookieLean: random() < 0.3
  }));
}

/**
 * How far past ADP a computer team will reach, in board places, at an overall
 * pick from 1. Three places early, about a round by the end of a long draft.
 */
export function reachLimit(pickNumber) {
  return 3 + Math.round(pickNumber * 0.12);
}

/**
 * The player a computer team takes. Educated randomness: each candidate's ADP
 * wobbles by a normal draw that widens as the draft goes on, the team's lean
 * nudges its position up, and the roster's needs push and pull. Nobody is
 * taken more than `reachLimit` places before his ADP, so a pick can surprise
 * but never shock. `random` is injectable so a test can fix it.
 *
 * - One kicker and one defense each, in the last two rounds, and taken there
 *   for certain if still missing.
 * - A second quarterback waits until round 9 in a one-QB league; a third is
 *   never taken there. Superflex teams want two early and stop at three.
 * - A second tight end waits until round 8; a third is never taken.
 */
export function chooseCpuPick({ board, taken, roster, round, pick = null, settings, random = Math.random, profile = null }) {
  const { rounds, superflex, teams } = settings;
  const counts = countByPos(roster);
  const left = rounds - round + 1;
  const pickNumber = (pick ?? (round - 1) * teams) + 1;
  const missingSpecial = ['K', 'DST'].filter((pos) => counts[pos] === 0);

  const available = board.filter((p) => !taken.has(p.id));
  if (available.length === 0) return null;

  if (missingSpecial.length >= left) {
    const pos = missingSpecial[0];
    return available.find((p) => p.pos === pos) ?? available[0];
  }

  // A position the roster is full at is not a candidate at all, so a late
  // round whose next names are quarterbacks still finds a receiver.
  // With a short bench every remaining pick may be spoken for: once the
  // skill picks left only cover the starting slots still empty, a pick must
  // fill one of them.
  const need = startingNeeds(counts, superflex);
  const skillLeft = left - missingSpecial.length;
  const mustFill = skillLeft <= need.total;
  const blocked = (pos) =>
    ((pos === 'K' || pos === 'DST') && (counts[pos] > 0 || left > 2)) ||
    (pos === 'QB' && counts.QB >= (superflex ? 3 : 2)) ||
    (pos === 'TE' && counts.TE >= 2) ||
    (mustFill && SKILL_POSITIONS.includes(pos) && !need.fills(pos));

  // Kickers and defenses sit at the bottom of the board, so in the rounds they
  // are allowed the best one left at each competes as if his ADP were this pick.
  const limit = pickNumber + reachLimit(pickNumber);
  const candidates = [];
  let skill = 0;
  const specials = new Set();
  for (const p of available) {
    if (blocked(p.pos)) continue;
    if (p.pos === 'K' || p.pos === 'DST') {
      if (specials.has(p.pos)) continue;
      specials.add(p.pos);
      candidates.push({ p, adp: pickNumber + 0.5 });
    } else if (skill < 15 && (p.adp <= limit || skill === 0)) {
      skill += 1;
      candidates.push({ p, adp: p.adp });
    }
  }
  if (candidates.length === 0) return available[0];

  const spread = 1.5 + pickNumber * 0.05;
  let best = null;
  let bestScore = Infinity;
  for (const { p, adp } of candidates) {
    let value = adp + gaussian(random) * spread;
    if (p.pos === 'QB' && !superflex && counts.QB === 1 && round < 9) value += 30;
    if (p.pos === 'QB' && superflex && counts.QB === 2 && round < 10) value += 25;
    if (p.pos === 'TE' && counts.TE === 1 && round < 8) value += 20;
    if ((p.pos === 'RB' || p.pos === 'WR') && counts[p.pos] >= 6) value += 12;
    // A slot with nobody in it late in the draft gets filled.
    if (counts[p.pos] === 0 && SKILL_POSITIONS.includes(p.pos) && left <= 5) value -= 15;
    if (profile?.lean === p.pos && round <= 8 && counts[p.pos] < 3) value -= spread * 0.8;
    if (profile?.rookieLean && p.rookie) value -= spread * 0.6;
    // Never reach past the limit, whatever the noise and leans say.
    if (adp > limit) value += 1000;
    if (value < bestScore) {
      bestScore = value;
      best = p;
    }
  }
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
 * the draft is over. Returns the new pick list. With a `seed`, every pick has
 * its own seeded draw and every team its profile, so a draft resumed from
 * storage carries on exactly as it would have; without one, `random` is used.
 */
export function runCpuPicks({ board, picks, settings, userTeam, seed = null, random = Math.random, limit = Infinity }) {
  const order = snakeOrder(settings.teams, settings.rounds);
  const profiles = seed === null ? [] : teamProfiles(settings.teams, seed);
  const next = [...picks];
  const taken = new Set(next.map((p) => p.playerId));
  const byId = new Map(board.map((p) => [p.id, p]));
  let made = 0;
  while (next.length < order.length && order[next.length] !== userTeam && made < limit) {
    const team = order[next.length];
    const roster = next.filter((p) => p.team === team).map((p) => byId.get(p.playerId));
    const round = Math.floor(next.length / settings.teams) + 1;
    const draw = seed === null ? random : seededRandom(seed * 7919 + next.length * 104729 + 17);
    const choice = chooseCpuPick({
      board,
      taken,
      roster,
      round,
      pick: next.length,
      settings,
      random: draw,
      profile: profiles[team] ?? null
    });
    if (!choice) break;
    next.push({ team, playerId: choice.id });
    taken.add(choice.id);
    made += 1;
  }
  return next;
}

/**
 * The picks still to come, from the one on the clock: overall index, label,
 * the team (0-based) and whether it is the viewer's.
 */
export function upcomingPicks({ settings, made, userTeam, count = Infinity }) {
  const order = snakeOrder(settings.teams, settings.rounds);
  const out = [];
  for (let i = made; i < order.length && out.length < count; i += 1) {
    out.push({ index: i, ...pickLabel(i, settings.teams), team: order[i], mine: order[i] === userTeam });
  }
  return out;
}
