import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ListOrdered, RotateCcw, Search, Star, Undo2, Zap } from 'lucide-react';

import PageHeader from '../layout/PageHeader.jsx';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card, CardContent } from '../ui/card';
import { Input } from '../ui/input';
import { NflTeamLogo } from '../ui/nfl-team-logo.jsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Switch } from '../ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { useViewer } from '../../contexts/ViewerContext.jsx';
import { getMaskedTeamName } from '../../utils/displayNameUtils';
import { getPositionColor } from '../../utils/positionColors';
import { cn } from '../../lib/utils';
import { useLeagueData } from '../../../hooks/queries/index.js';
import {
  LEAGUE_DRAFT,
  SCORING,
  buildBoard,
  gradeTeams,
  lineupSlots,
  normalizeSettings,
  pickLabel,
  runCpuPicks,
  setLineup,
  snakeOrder
} from '../../../utils/mockDraft.js';
import { PLAYER_POOL, POOL_AS_OF, POOL_SOURCES } from './playerPool2027.js';

/**
 * The Mock Draft tab: a snake draft for the 2027 season against computer
 * teams, from a board written by hand (see `playerPool2027.js`).
 *
 * Nothing here touches the database. The draft lives in this component and, as
 * a convenience, in `localStorage` (`mockdraft:2027`), so a reload resumes it;
 * every storage call is wrapped, like `pickDraft.js`. The rules are
 * `utils/mockDraft.js`, which is pure and tested.
 *
 * Computer teams carry the league's team names when the viewer may see them,
 * and "Team N" otherwise: a masked uuid on a draft board says nothing.
 */

const STORAGE_KEY = 'mockdraft:2027';
const POSITION_FILTERS = ['All', 'QB', 'RB', 'WR', 'TE', 'FLEX', 'K', 'DST'];
const SPEEDS = { normal: 450, fast: 120, instant: 0 };

const posLabel = (pos) => (pos === 'DST' ? 'D/ST' : pos);

function readSaved() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!saved?.settings || !Array.isArray(saved.picks)) return null;
    return { ...saved, settings: normalizeSettings(saved.settings) };
  } catch {
    return null;
  }
}

function writeSaved(value) {
  try {
    if (value) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage is a convenience */
  }
}

function PositionChip({ pos, rank }) {
  return (
    <span
      className={cn(
        'inline-flex w-12 shrink-0 justify-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em]',
        getPositionColor(posLabel(pos))
      )}
    >
      {posLabel(pos)}
      {rank ?? ''}
    </span>
  );
}

function PlayerLine({ player }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-1.5">
        <span className="truncate font-medium">{player.name}</span>
        {player.rookie && (
          <Badge variant="outline" className="shrink-0 border-warning/40 px-1.5 py-0 text-[10px] text-warning">
            Rookie
          </Badge>
        )}
      </div>
      <div className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
        {player.team ? <NflTeamLogo team={player.team} size={14} /> : null}
        <span className="truncate">
          {player.team ?? player.college}
          {player.note ? ` · ${player.note}` : ''}
        </span>
      </div>
    </div>
  );
}

function Setup({ initial, onStart, saved, onResume }) {
  const [teams, setTeams] = useState(initial.teams);
  const [slot, setSlot] = useState(String(initial.slot));
  const [scoring, setScoring] = useState(initial.scoring);
  const [superflex, setSuperflex] = useState(initial.superflex);
  const [bench, setBench] = useState(initial.bench);

  const slotOptions = ['random', ...Array.from({ length: teams }, (_, i) => String(i + 1))];
  const effectiveSlot = slot === 'random' || Number(slot) <= teams ? slot : 'random';

  const start = () => {
    const pick = effectiveSlot === 'random' ? 1 + Math.floor(Math.random() * teams) : Number(effectiveSlot);
    onStart(normalizeSettings({ teams, slot: pick, scoring, superflex, bench }));
  };

  const field = 'flex flex-col gap-1.5 text-sm';
  return (
    <Card>
      <CardContent className="space-y-5 p-4 sm:p-6">
        {saved && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-secondary/40 p-3 text-sm">
            <span>
              You have a draft in progress: pick {Math.min(saved.picks.length + 1, saved.settings.teams * saved.settings.rounds)} of{' '}
              {saved.settings.teams * saved.settings.rounds}.
            </span>
            <Button size="sm" onClick={onResume}>
              Resume draft
            </Button>
          </div>
        )}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
          <label className={field}>
            <span className="text-muted-foreground">Teams</span>
            <Select value={String(teams)} onValueChange={(v) => setTeams(Number(v))}>
              <SelectTrigger aria-label="Teams">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[8, 10, 12, 14].map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n} teams
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className={field}>
            <span className="text-muted-foreground">Your pick</span>
            <Select value={effectiveSlot} onValueChange={setSlot}>
              <SelectTrigger aria-label="Your pick">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {slotOptions.map((v) => (
                  <SelectItem key={v} value={v}>
                    {v === 'random' ? 'Random' : `Pick ${v}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className={field}>
            <span className="text-muted-foreground">Scoring</span>
            <Select value={scoring} onValueChange={setScoring}>
              <SelectTrigger aria-label="Scoring">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(SCORING).map(([id, s]) => (
                  <SelectItem key={id} value={id}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className={field}>
            <span className="text-muted-foreground">Bench</span>
            <Select value={String(bench)} onValueChange={(v) => setBench(Number(v))}>
              <SelectTrigger aria-label="Bench spots">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[4, 5, 6, 7, 8].map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n} spots
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className={cn(field, 'col-span-2 md:col-span-1')}>
            <span className="text-muted-foreground">Superflex</span>
            <span className="flex h-9 items-center gap-2">
              <Switch checked={superflex} onCheckedChange={setSuperflex} aria-label="Superflex" />
              <span className="text-xs text-muted-foreground">{superflex ? 'QB in the flex' : 'One QB'}</span>
            </span>
          </label>
        </div>
        <p className="text-xs text-muted-foreground">
          Set to the league&apos;s own draft: {LEAGUE_DRAFT.teams} teams, {SCORING[LEAGUE_DRAFT.scoring].label}, one QB,{' '}
          {LEAGUE_DRAFT.bench} bench spots. Change any of them for a different mock.
          <br />
          Lineup: {lineupSlots({ superflex }).map((s) => s.label).join(', ')}, plus {bench} bench.{' '}
          {lineupSlots({ superflex }).length + bench} rounds.
        </p>
        <Button size="lg" className="w-full sm:w-auto" onClick={start}>
          Start draft
        </Button>
      </CardContent>
    </Card>
  );
}

function PlayersPanel({ available, onDraft, onClock, settings }) {
  const [query, setQuery] = useState('');
  const [pos, setPos] = useState('All');
  const [rookiesOnly, setRookiesOnly] = useState(false);
  const [limit, setLimit] = useState(60);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return available.filter((p) => {
      if (rookiesOnly && !p.rookie) return false;
      if (pos === 'FLEX' && !['RB', 'WR', 'TE'].includes(p.pos)) return false;
      if (pos !== 'All' && pos !== 'FLEX' && p.pos !== pos) return false;
      if (q && !`${p.name} ${p.team ?? ''} ${p.college ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [available, query, pos, rookiesOnly]);

  useEffect(() => setLimit(60), [query, pos, rookiesOnly]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {POSITION_FILTERS.map((f) => (
          <Button
            key={f}
            size="sm"
            variant={pos === f ? 'default' : 'outline'}
            className="rounded-full"
            onClick={() => setPos(f)}
          >
            {posLabel(f)}
          </Button>
        ))}
        <Button
          size="sm"
          variant={rookiesOnly ? 'default' : 'outline'}
          className="rounded-full"
          aria-pressed={rookiesOnly}
          onClick={() => setRookiesOnly((v) => !v)}
        >
          <Star aria-hidden="true" />
          2027 rookies
        </Button>
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search players, teams, colleges"
          className="pl-9"
          aria-label="Search players"
        />
      </div>
      <div className="overflow-hidden rounded-lg border border-border">
        <div className="flex items-center gap-2.5 border-b border-border bg-secondary/40 px-3 py-2 text-[11px] uppercase tracking-[0.06em] text-muted-foreground">
          <span className="w-7 text-right">ADP</span>
          <span className="w-12 text-center">Pos</span>
          <span className="flex-1">Player</span>
          <span className="w-11 text-right">Proj</span>
          <span className="w-[68px]" />
        </div>
        {rows.length === 0 && <p className="p-4 text-sm text-muted-foreground">No one left who matches.</p>}
        <ul>
          {rows.slice(0, limit).map((p) => (
            <li key={p.id} className="flex items-center gap-2.5 border-b border-border px-3 py-2 text-sm last:border-b-0">
              <span className="w-7 text-right tabular-nums text-muted-foreground">{p.adp}</span>
              <PositionChip pos={p.pos} rank={p.posRank} />
              <PlayerLine player={p} />
              <span className="w-11 text-right tabular-nums">{Math.round(p.fmtPts)}</span>
              <Button size="sm" className="w-[68px]" variant={onClock ? 'default' : 'outline'} disabled={!onClock} onClick={() => onDraft(p)}>
                Draft
              </Button>
            </li>
          ))}
        </ul>
        {rows.length > limit && (
          <div className="border-t border-border p-2 text-center">
            <Button variant="ghost" size="sm" onClick={() => setLimit((n) => n + 60)}>
              Show more ({rows.length - limit} left)
            </Button>
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Projections are full-season {SCORING[settings.scoring].label} points for 2027.
      </p>
    </div>
  );
}

function BoardPanel({ picks, settings, teamNames, byId, userTeam }) {
  const order = useMemo(() => snakeOrder(settings.teams, settings.rounds), [settings]);
  const cell = (round, team) => {
    const index = order.findIndex((t, i) => t === team && Math.floor(i / settings.teams) === round);
    return { index, pick: picks[index] };
  };
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="border-collapse text-xs" style={{ minWidth: settings.teams * 104 + 40 }}>
        <thead>
          <tr>
            <th className="sticky left-0 z-10 w-10 bg-card p-2 text-muted-foreground">Rd</th>
            {teamNames.map((name, t) => (
              <th
                key={t}
                className={cn(
                  'w-[104px] truncate border-l border-border p-2 text-left font-medium',
                  t === userTeam && 'text-primary'
                )}
                title={name}
              >
                <span className="block max-w-[92px] truncate">{name}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: settings.rounds }, (_, r) => (
            <tr key={r} className="border-t border-border">
              <td className="sticky left-0 z-10 bg-card p-2 text-center text-muted-foreground">{r + 1}</td>
              {teamNames.map((_, t) => {
                const { index, pick } = cell(r, t);
                const p = pick ? byId.get(pick.playerId) : null;
                const current = index === picks.length;
                return (
                  <td
                    key={t}
                    className={cn(
                      'h-12 border-l border-border p-1.5 align-top',
                      current && 'ring-2 ring-inset ring-primary',
                      t === userTeam && !p && 'bg-primary/5'
                    )}
                  >
                    {p ? (
                      <div className={cn('rounded px-1.5 py-1', getPositionColor(posLabel(p.pos)))}>
                        <div className="truncate font-semibold">{p.name}</div>
                        <div className="truncate opacity-80">
                          {posLabel(p.pos)} · {p.team ?? 'Rookie'}
                        </div>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">{pickLabel(index, settings.teams).text}</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LineupList({ lineup }) {
  return (
    <div className="space-y-4">
      <ul className="overflow-hidden rounded-lg border border-border">
        {lineup.starters.map(({ slot, player }) => (
          <li key={slot.id} className="flex items-center gap-2.5 border-b border-border px-3 py-2 text-sm last:border-b-0">
            <span className="w-12 shrink-0 text-xs font-semibold text-muted-foreground">{slot.label}</span>
            {player ? (
              <>
                <PlayerLine player={player} />
                <span className="tabular-nums">{Math.round(player.fmtPts)}</span>
              </>
            ) : (
              <span className="flex-1 text-muted-foreground">Empty</span>
            )}
          </li>
        ))}
      </ul>
      {lineup.bench.length > 0 && (
        <div>
          <h3 className="mb-2 text-xs uppercase tracking-[0.06em] text-muted-foreground">Bench</h3>
          <ul className="overflow-hidden rounded-lg border border-border">
            {lineup.bench.map((p) => (
              <li key={p.id} className="flex items-center gap-2.5 border-b border-border px-3 py-2 text-sm last:border-b-0">
                <PositionChip pos={p.pos} rank={p.posRank} />
                <PlayerLine player={p} />
                <span className="tabular-nums text-muted-foreground">{Math.round(p.fmtPts)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ResultsPanel({ graded, teamNames, userTeam }) {
  const [open, setOpen] = useState(userTeam);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Ranked by each team&apos;s best projected starting lineup. A projection, not a prophecy.
      </p>
      <ul className="overflow-hidden rounded-lg border border-border">
        {graded.map((row) => (
          <li key={row.team} className="border-b border-border last:border-b-0">
            <button
              type="button"
              className={cn(
                'flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-accent',
                row.team === userTeam && 'bg-primary/10'
              )}
              onClick={() => setOpen((o) => (o === row.team ? null : row.team))}
              aria-expanded={open === row.team}
            >
              <span className="w-6 text-right tabular-nums text-muted-foreground">{row.place}</span>
              <span className="min-w-0 flex-1 truncate font-medium">
                {teamNames[row.team]}
              </span>
              <span className="tabular-nums text-muted-foreground">{Math.round(row.total)}</span>
              <span className="w-8 text-right font-display text-lg font-semibold">{row.grade}</span>
            </button>
            {open === row.team && (
              <div className="px-3 pb-3">
                <LineupList lineup={row} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function MockDraftPage() {
  const { user, isAdmin, teamOwnerNames } = useViewer();
  const { activeSeason } = useLeagueData();
  const leagueTeams = useMemo(() => activeSeason?.teams ?? [], [activeSeason]);

  const [saved] = useState(readSaved);
  const [draft, setDraft] = useState(null); // { settings, picks, seed }
  const [speed, setSpeed] = useState('normal');
  const [tab, setTab] = useState('players');

  const settings = draft?.settings ?? null;
  const board = useMemo(() => (settings ? buildBoard(PLAYER_POOL, settings) : []), [settings]);
  const byId = useMemo(() => new Map(board.map((p) => [p.id, p])), [board]);
  const order = useMemo(() => (settings ? snakeOrder(settings.teams, settings.rounds) : []), [settings]);
  const userTeam = settings ? settings.slot - 1 : -1;
  const picks = useMemo(() => draft?.picks ?? [], [draft]);
  const done = settings ? picks.length >= order.length : false;
  const onClock = settings ? !done && order[picks.length] === userTeam : false;

  const teamNames = useMemo(() => {
    if (!settings) return [];
    const names = leagueTeams
      .map((team) => {
        const shown = getMaskedTeamName(team, user, isAdmin, teamOwnerNames);
        return shown === team.name ? team.name : null;
      })
      .filter(Boolean);
    let n = 0;
    return Array.from({ length: settings.teams }, (_, t) => {
      if (t === userTeam) return 'You';
      const name = names[n];
      n += 1;
      return name ?? `Team ${t + 1}`;
    });
  }, [settings, leagueTeams, user, isAdmin, teamOwnerNames, userTeam]);

  // Persist every change; a finished draft stays until a new one starts.
  useEffect(() => {
    if (draft) writeSaved(draft);
  }, [draft]);

  // Computer picks, one at a time on a timer so the board fills visibly.
  const timer = useRef(null);
  useEffect(() => {
    if (!settings || done || onClock) return undefined;
    const delay = SPEEDS[speed];
    const step = () =>
      setDraft((d) => {
        if (!d) return d;
        const next = runCpuPicks({ board, picks: d.picks, settings: d.settings, userTeam, limit: delay === 0 ? Infinity : 1 });
        return next.length === d.picks.length ? d : { ...d, picks: next };
      });
    timer.current = window.setTimeout(step, delay);
    return () => window.clearTimeout(timer.current);
  }, [settings, board, picks.length, done, onClock, speed, userTeam]);

  useEffect(() => {
    if (done) setTab('results');
  }, [done]);

  const start = useCallback((s) => {
    setDraft({ settings: s, picks: [] });
    setTab('players');
  }, []);

  const draftPlayer = useCallback(
    (player) => {
      if (!onClock) return;
      setDraft((d) => ({ ...d, picks: [...d.picks, { team: userTeam, playerId: player.id }] }));
    },
    [onClock, userTeam]
  );

  // The computer's rule picks for the viewer: the team on the clock is theirs.
  const autoPick = () => {
    if (!onClock) return;
    const next = runCpuPicks({ board, picks, settings, userTeam: -1, limit: 1 });
    if (next.length > picks.length) setDraft((d) => ({ ...d, picks: next }));
  };

  const undo = () => {
    let last = -1;
    picks.forEach((p, i) => {
      if (p.team === userTeam) last = i;
    });
    if (last === -1) return;
    setDraft((d) => ({ ...d, picks: d.picks.slice(0, last) }));
    setTab('players');
  };

  const reset = () => {
    writeSaved(null);
    setDraft(null);
  };

  const taken = useMemo(() => new Set(picks.map((p) => p.playerId)), [picks]);
  const available = useMemo(() => board.filter((p) => !taken.has(p.id)), [board, taken]);
  const myRoster = useMemo(
    () => picks.filter((p) => p.team === userTeam).map((p) => byId.get(p.playerId)),
    [picks, userTeam, byId]
  );
  const myLineup = useMemo(() => (settings ? setLineup(myRoster, settings) : null), [myRoster, settings]);
  const graded = useMemo(() => {
    if (!done) return null;
    const rosters = Array.from({ length: settings.teams }, (_, t) =>
      picks.filter((p) => p.team === t).map((p) => byId.get(p.playerId))
    );
    return gradeTeams(rosters, settings);
  }, [done, picks, settings, byId]);

  const nextMine = settings ? order.findIndex((t, i) => i >= picks.length && t === userTeam) : -1;
  const lastPick = picks.length > 0 ? picks[picks.length - 1] : null;
  const lastPlayer = lastPick ? byId.get(lastPick.playerId) : null;
  const current = settings && !done ? pickLabel(picks.length, settings.teams) : null;

  return (
    <div>
      <PageHeader
        icon={ListOrdered}
        title="2027 Mock Draft"
        description={`Draft next season against the league. Board as of ${POOL_AS_OF}.`}
        actions={
          draft ? (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={undo} disabled={!picks.some((p) => p.team === userTeam)}>
                <Undo2 aria-hidden="true" />
                Undo my pick
              </Button>
              <Button variant="outline" size="sm" onClick={reset}>
                <RotateCcw aria-hidden="true" />
                New draft
              </Button>
            </div>
          ) : null
        }
      />

      {!draft && (
        <Setup
          initial={normalizeSettings(LEAGUE_DRAFT)}
          saved={saved}
          onResume={() => setDraft(saved)}
          onStart={start}
        />
      )}

      {draft && (
        <div className="space-y-4">
          <div
            className={cn(
              'sticky top-[calc(3.5rem+1px)] sm:top-[calc(4rem+1px)] z-20 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3',
              onClock ? 'border-primary/40 bg-primary/10' : 'border-border bg-card'
            )}
          >
            <div className="min-w-0" aria-live="polite">
              {done ? (
                <div className="font-display text-lg font-semibold">Draft complete</div>
              ) : (
                <>
                  <div className="text-xs text-muted-foreground">
                    Round {current.round} · pick {current.text} · {settings.teams} teams · {SCORING[settings.scoring].label}
                    {settings.superflex ? ' · superflex' : ''}
                  </div>
                  <div className={cn('font-display text-lg font-semibold', onClock && 'text-primary')}>
                    {onClock ? "You're on the clock" : `${teamNames[order[picks.length]]} is picking`}
                    {!onClock && nextMine !== -1 && (
                      <span className="ml-2 text-sm font-normal text-muted-foreground">
                        you pick in {nextMine - picks.length}
                      </span>
                    )}
                  </div>
                </>
              )}
              {lastPlayer && (
                <div className="truncate text-xs text-muted-foreground">
                  Last: {pickLabel(picks.length - 1, settings.teams).text} {teamNames[lastPick.team]} took {lastPlayer.name} (
                  {posLabel(lastPlayer.pos)})
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {!done && (
                <Select value={speed} onValueChange={setSpeed}>
                  <SelectTrigger className="h-8 w-[104px] text-xs" aria-label="Computer pick speed">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="normal">Normal</SelectItem>
                    <SelectItem value="fast">Fast</SelectItem>
                    <SelectItem value="instant">Instant</SelectItem>
                  </SelectContent>
                </Select>
              )}
              {onClock && (
                <Button size="sm" variant="outline" onClick={autoPick}>
                  <Zap aria-hidden="true" />
                  Auto-pick
                </Button>
              )}
            </div>
          </div>

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="w-full sm:w-auto">
              <TabsTrigger value="players">Players</TabsTrigger>
              <TabsTrigger value="board">Board</TabsTrigger>
              <TabsTrigger value="team">My team</TabsTrigger>
              {done && <TabsTrigger value="results">Results</TabsTrigger>}
            </TabsList>
            <TabsContent value="players" className="mt-4">
              <PlayersPanel available={available} onDraft={draftPlayer} onClock={onClock} settings={settings} />
            </TabsContent>
            <TabsContent value="board" className="mt-4">
              <BoardPanel picks={picks} settings={settings} teamNames={teamNames} byId={byId} userTeam={userTeam} />
            </TabsContent>
            <TabsContent value="team" className="mt-4">
              <div className="mb-3 flex items-baseline justify-between text-sm">
                <span className="text-muted-foreground">Projected starters</span>
                <span className="font-display text-xl font-semibold tabular-nums">{Math.round(myLineup.total)}</span>
              </div>
              <LineupList lineup={myLineup} />
            </TabsContent>
            {done && (
              <TabsContent value="results" className="mt-4">
                <ResultsPanel graded={graded} teamNames={teamNames} userTeam={userTeam} />
              </TabsContent>
            )}
          </Tabs>
        </div>
      )}

      <footer className="mt-8 text-xs text-muted-foreground">
        <p>
          The board blends 2026 production, dynasty rankings and 2027 rookie boards into one PPR ranking; projections are
          estimates. Teams are as of {POOL_AS_OF}, before free agency and the NFL draft, and any rookie may return to
          school.
        </p>
        <p className="mt-1">
          Sources:{' '}
          {POOL_SOURCES.map((s, i) => (
            <span key={s.url}>
              {i > 0 ? ' · ' : ''}
              <a href={s.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                {s.label}
              </a>
            </span>
          ))}
        </p>
      </footer>
    </div>
  );
}
