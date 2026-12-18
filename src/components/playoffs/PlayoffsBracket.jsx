import React, { useState, useEffect, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Alert, AlertDescription } from '../ui/alert';
import { Trophy, Target, Telescope, CheckCircle2, AlertCircle, Save, Edit3, X, Check } from 'lucide-react';
import { getMaskedTeamName, getMaskedOwnerName } from '../../utils/displayNameUtils';
import { getDb } from '../../../services/db/index.js';
import { ScrollHint } from '../ui/scroll-hint';
import { cn } from '../../lib/utils';
import {
    organizeSeededBracket,
    reseedSemis,
    usesSeededPlayoffs
} from '../../../utils/playoffSeeding.js';
import { isBracketSet, orderConsolationRound1, projectBracket } from '../../../utils/projectedBracket.js';
import { toSeasonConfig } from '../../../utils/seasonConfig.js';
import { TeamLink } from '../ui/team-link';
import {
    POINT_TOTAL_FIELD_ID,
    parsePointTotal,
    submitReadiness,
    pendingButtonLabel
} from './bracketSubmit.js';

/**
 * A seed, next to the team it belongs to.
 *
 * Only the 2026+ bracket has these. Before that a slot's meaning came from
 * which division column it sat in, which is exactly the thing league-wide
 * wildcards took away — a 5 seed and a 6 seed can now come from the same side.
 */
const SeedChip = ({ seed }) =>
    seed == null ? null : (
        <span className="mr-1 inline-block rounded bg-primary/15 px-1 font-display text-[11px] font-semibold leading-4 text-primary align-middle">
            {seed}
        </span>
    );

/**
 * Bracket matchup slot component
 */
/**
 * The tiebreaker: the championship game's combined points. Submitting needs it,
 * so the submit button scrolls here and focuses it when it is all that's left.
 * A text field with a decimal keypad rather than `type="number"`, which reports
 * "124,34" (a comma-locale phone's decimal) as an empty value.
 */
const ChampionshipTotalField = ({ value, onChange, disabled, readOnly = false }) => (
    <div className="flex flex-col gap-2 p-3 bg-card rounded-lg border shadow-sm min-w-[180px]">
        <label
            htmlFor={POINT_TOTAL_FIELD_ID}
            className="text-xs font-semibold text-center text-muted-foreground"
        >
            Championship Combined Point Total
        </label>
        <input
            id={POINT_TOTAL_FIELD_ID}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={value}
            onChange={(e) => onChange?.(e.target.value)}
            disabled={disabled && !readOnly}
            readOnly={readOnly}
            placeholder={readOnly ? 'None entered' : 'e.g. 124.34'}
            className={cn(
                'w-full scroll-mt-24 px-3 py-2 text-center text-base font-medium rounded-md border-2 transition-all sm:text-sm',
                value ? 'border-primary bg-primary/10 text-foreground' : 'border-muted bg-transparent',
                readOnly
                    ? 'cursor-default'
                    : disabled
                    ? 'cursor-not-allowed bg-muted/20'
                    : 'focus:outline-none focus:ring-2 focus:ring-ring',
                'disabled:opacity-50'
            )}
        />
        <div className="text-xs text-center text-muted-foreground">
            3 bonus points for closest prediction
        </div>
    </div>
);

/**
 * A row of bracket columns. Below `sm` the rounds stack, one under another in
 * order, and every slot is the width of the card; from `sm` the columns sit
 * side by side, centred when they fit and left-aligned inside the ScrollHint
 * when they do not (a `justify-center` scroller puts its start at a negative
 * offset nobody can reach). The phone used to get the scroller: one round on
 * screen, the next cut off at the edge, and the consolation bracket's later
 * rounds as empty boxes off to the right. The `sm` line is the one the
 * connector stubs in globals.css already hide below, and three 180px columns
 * fit from 640px.
 */
const BRACKET_ROW = 'flex flex-col gap-6 sm:mx-auto sm:w-max sm:flex-row sm:items-start';

const BracketSlot = ({
    matchupId,
    team1,
    team2,
    team1Seed = null,
    team2Seed = null,
    // What an empty slot says. A projection knows more than "TBD" about who
    // lands there, without knowing the team.
    team2Placeholder = 'TBD',
    selectedTeam,
    actualWinner,
    onSelect,
    disabled,
    showResult,
    user,
    isAdmin,
    teamOwnerNames,
    className
}) => {
    const isTeam1Selected = selectedTeam?.id === team1?.id;
    const isTeam2Selected = selectedTeam?.id === team2?.id;
    const isTeam1Winner = actualWinner?.id === team1?.id;
    const isTeam2Winner = actualWinner?.id === team2?.id;
    const isCorrect = selectedTeam && actualWinner && selectedTeam.id === actualWinner.id;

    // Status tokens rather than raw light tints. `bg-green-50 text-green-800`
    // on this dark page rendered only because globals.css remaps those exact
    // selectors, and the selected state was a solid fill that made the team
    // name white-on-blue while every other slot stayed on the card colour.
    const getTeamStyle = (team, isSelected, isWinner) => {
        if (showResult && isWinner) {
            return isSelected
                ? 'border-success bg-success/20 text-success font-semibold'
                : 'border-success/50 bg-success/10 text-success';
        }
        if (showResult && isSelected && !isWinner) {
            return 'border-destructive/50 bg-destructive/10 text-destructive line-through';
        }
        if (isSelected) {
            return 'border-primary bg-primary/10 font-semibold';
        }
        return 'border-border hover:border-foreground/30 hover:bg-accent/50';
    };

    return (
        <div
            role="radiogroup"
            aria-label="Pick the winner of this matchup"
            className={`flex min-w-[180px] flex-col gap-1 rounded-lg border bg-card p-2 ${className || ''}`}
        >
            {/* Team 1 */}
            <button
                type="button"
                role="radio"
                aria-checked={isTeam1Selected}
                onClick={() => team1 && onSelect(matchupId, team1)}
                disabled={disabled || !team1}
                className={`
          flex items-center justify-center p-3 rounded-md border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring
          ${team1 ? getTeamStyle(team1, isTeam1Selected, isTeam1Winner) : 'border-dashed border-muted bg-muted/20'}
          ${disabled || !team1 ? 'cursor-not-allowed' : 'cursor-pointer'}
        `}
            >
                <div className="text-center w-full">
                    <div className="font-medium text-sm truncate">
                        <SeedChip seed={team1 ? team1Seed : null} />
                        {team1 ? getMaskedTeamName(team1, user, isAdmin, teamOwnerNames) : 'TBD'}
                    </div>
                    {team1 && (
                        <div className="truncate text-xs text-muted-foreground">
                            {getMaskedOwnerName(team1, user, isAdmin, teamOwnerNames)}
                        </div>
                    )}
                </div>
            </button>

            <div className="text-center text-xs text-muted-foreground font-medium">vs</div>

            {/* Team 2 */}
            <button
                type="button"
                role="radio"
                aria-checked={isTeam2Selected}
                onClick={() => team2 && onSelect(matchupId, team2)}
                disabled={disabled || !team2}
                className={`
          flex items-center justify-center p-3 rounded-md border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring
          ${team2 ? getTeamStyle(team2, isTeam2Selected, isTeam2Winner) : 'border-dashed border-muted bg-muted/20'}
          ${disabled || !team2 ? 'cursor-not-allowed' : 'cursor-pointer'}
        `}
            >
                <div className="text-center w-full">
                    <div className="font-medium text-sm truncate">
                        <SeedChip seed={team2 ? team2Seed : null} />
                        {team2 ? getMaskedTeamName(team2, user, isAdmin, teamOwnerNames) : team2Placeholder}
                    </div>
                    {team2 && (
                        <div className="truncate text-xs text-muted-foreground">
                            {getMaskedOwnerName(team2, user, isAdmin, teamOwnerNames)}
                        </div>
                    )}
                </div>
            </button>

            {/* Result indicator */}
            {showResult && selectedTeam && actualWinner && (
                <div
                    className={`mt-1 flex items-center justify-center gap-1 text-xs font-medium ${
                        isCorrect ? 'text-success' : 'text-destructive'
                    }`}
                >
                    {isCorrect ? (
                        <Check className="h-3 w-3" aria-hidden="true" />
                    ) : (
                        <X className="h-3 w-3" aria-hidden="true" />
                    )}
                    {isCorrect ? 'Correct' : 'Wrong'}
                </div>
            )}
        </div>
    );
};

/**
 * Bye slot component - shows team with a bye (no opponent)
 */
const ByeSlot = ({ team, seed = null, user, isAdmin, teamOwnerNames, className }) => {
    return (
        <div className={`flex min-w-[180px] flex-col gap-1 rounded-lg border bg-card p-2 ${className || ''}`}>
            <div className="flex items-center justify-center rounded-md border-2 border-success/50 bg-success/10 p-3">
                <div className="w-full text-center">
                    <div className="truncate text-sm font-medium text-success">
                        <SeedChip seed={team ? seed : null} />
                        {team ? <TeamLink team={team}>{getMaskedTeamName(team, user, isAdmin, teamOwnerNames)}</TeamLink> : 'TBD'}
                    </div>
                    {team && (
                        <div className="truncate text-xs text-success/80">
                            {getMaskedOwnerName(team, user, isAdmin, teamOwnerNames)}
                        </div>
                    )}
                </div>
            </div>
            <div className="text-center text-xs font-medium text-success">Bye</div>
        </div>
    );
};


// Stable defaults. `userPicks = []` as an inline default is a fresh array on
// every render, and the effect below has it as its only dependency — so a
// caller that omits the prop re-runs the effect, which calls `setPicks({})`
// with a fresh object, which renders again, forever. Callers in the app always
// pass one, which is why this never showed up.
const NO_PICKS = Object.freeze([]);
const NO_GAMES = Object.freeze([]);
const NO_ROWS = Object.freeze([]);

/**
 * Main bracket visualization component
 */
const PlayoffsBracket = ({
    season,
    playoffGames = NO_GAMES,
    userPicks = NO_PICKS,
    bracketStatus,
    onSubmitPicks,
    loading = false,
    user = null,
    // May this viewer submit? The manager passes the shell's approval flag;
    // the default keeps a bare render (tests) behaving as "signed in may".
    isApproved = Boolean(user),
    // Signed in, but the admin has not approved the account yet — chooses
    // the copy shown in place of the form.
    awaitingApproval = false,
    isAdmin = false,
    teamOwnerNames = [],
    // 2026+ only: the projected seeds, from the standings RPC. Empty is fine —
    // the bracket then falls back to arrival order and shows no seed chips.
    seedByTeamId = null,
    // 2026+ only: the standings rows, which fill the bracket with the field as
    // it stands until the real postseason rows exist.
    standingsRows = NO_ROWS,
    // The newest fully scored week, to date the projection.
    throughWeek = null,
    // Somebody else's submitted bracket, drawn for the admin: the same
    // bracket with `userPicks` filled in, no form around it, nothing to press,
    // and every decided game marked right or wrong whether or not results
    // have been released to the league.
    readOnly = false,
}) => {
    const [picks, setPicks] = useState({});
    const [hasChanges, setHasChanges] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState(null);
    const [showConfirmation, setShowConfirmation] = useState(false);
    const [hasSubmitted, setHasSubmitted] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [divisions, setDivisions] = useState([]);
    const [championshipPointTotal, setChampionshipPointTotal] = useState('');
    // Named when a re-seed invalidates picks further down the bracket. Silently
    // dropping them would leave the counter short with nothing to point at.
    const [clearedByReseed, setClearedByReseed] = useState([]);

    // Load divisions
    useEffect(() => {
        const loadDivisions = async () => {
            if (!season?.id) return;
            try {
                const divs = await getDb().divisions.getDivisions(season.id);
                setDivisions(divs || []);
            } catch (err) {
                console.error('Error loading divisions:', err);
            }
        };
        loadDivisions();
    }, [season?.id]);

    // Initialize picks from existing user picks
    useEffect(() => {
        if (userPicks && userPicks.length > 0) {
            const existingPicks = {};
            let championshipTotal = '';
            userPicks.forEach(pick => {
                existingPicks[pick.matchupId] = {
                    predictedWinnerTeamId: pick.predictedWinnerTeamId,
                    predictedWinner: pick.predictedWinner,
                    gameId: pick.gameId
                };
                // Load championship point total from championship matchup
                if (pick.matchupId === 'championship' && pick.championshipPointTotal) {
                    championshipTotal = pick.championshipPointTotal.toString();
                }
            });
            setPicks(existingPicks);
            setChampionshipPointTotal(championshipTotal);
            setClearedByReseed([]);
            setHasSubmitted(true);
            setIsEditing(false);
            setHasChanges(false);
        } else {
            setPicks({});
            setChampionshipPointTotal('');
            setHasSubmitted(false);
        }
    }, [userPicks]);

    // Handle pick selection
    const handlePickChange = useCallback((matchupId, team, gameId = null) => {
        setPicks(prev => ({
            ...prev,
            [matchupId]: {
                predictedWinnerTeamId: team.id,
                predictedWinner: team,
                gameId
            }
        }));
        setHasChanges(true);
        setError(null);
        setShowConfirmation(false);
    }, []);

    const handlePointTotalChange = (value) => {
        setChampionshipPointTotal(value);
        setHasChanges(true);
        setError(null);
    };

    // Handle submission
    const handleSubmit = async () => {
        const picksArray = Object.entries(picks).map(([matchupId, pick]) => {
            const pickData = {
                matchup_id: matchupId,
                predicted_winner_team_id: pick.predictedWinnerTeamId,
                game_id: pick.gameId
            };
            // Add championship point total to the championship matchup
            if (matchupId === 'championship') {
                pickData.championship_point_total = parsePointTotal(championshipPointTotal);
            }
            return pickData;
        });

        if (picksArray.length === 0) {
            setError('Please make at least one pick');
            return;
        }

        const pointTotal = parsePointTotal(championshipPointTotal);
        if (pointTotal == null) {
            setError('Please enter a valid championship point total');
            return;
        }

        setSubmitting(true);
        setError(null);

        try {
            await onSubmitPicks(picksArray, pointTotal);
            setHasChanges(false);
            setHasSubmitted(true);
            setIsEditing(false);
            setShowConfirmation(true);
            setTimeout(() => setShowConfirmation(false), 5000);
        } catch (err) {
            setError(err.message || 'Failed to submit picks');
        } finally {
            setSubmitting(false);
        }
    };

    const handleCancelEdit = () => {
        // Reset to original picks
        if (userPicks && userPicks.length > 0) {
            const originalPicks = {};
            let championshipTotal = '';
            userPicks.forEach(pick => {
                originalPicks[pick.matchupId] = {
                    predictedWinnerTeamId: pick.predictedWinnerTeamId,
                    predictedWinner: pick.predictedWinner,
                    gameId: pick.gameId
                };
                // Reset championship point total
                if (pick.matchupId === 'championship' && pick.championshipPointTotal) {
                    championshipTotal = pick.championshipPointTotal.toString();
                }
            });
            setPicks(originalPicks);
            setChampionshipPointTotal(championshipTotal);
        } else {
            setPicks({});
            setChampionshipPointTotal('');
        }
        setIsEditing(false);
        setHasChanges(false);
        setError(null);
        setClearedByReseed([]);
    };

    const handleStartEdit = () => {
        setIsEditing(true);
    };

    // Organize games by bracket position

    const organizeGames = () => {
        const playoffs = {
            div1: { r1: null, semi: null, bye: null },
            div2: { r1: null, semi: null, bye: null },
            championship: null,
            thirdPlace: null,
            fifthPlace: [] // Week 16 and 17
        };
        const consolation = {
            // Double-elimination structure
            winnersR1: [], // Quarterfinals (Week 15)
            winnersSemi: [], // Winners semifinals (Week 16)
            losersSemi: [], // Losers semifinals (Week 16) - teams that lost in R1
            losersR2: [], // Losers round 2 (Week 16) - more teams
            losersFinals: null, // Losers finals (Week 17)
            grandFinals: null // Grand finals (Week 17)
        };

        playoffGames.forEach(game => {
            const type = game.type;

            // Handle playoff bracket
            if (type === 'bye') {
                if (!playoffs.div1.bye) playoffs.div1.bye = game;
                else playoffs.div2.bye = game;
            } else if (type === 'playoff_first_round' || type === 'playoff_quarterfinals') {
                if (game.week === 15) {
                    if (!playoffs.div1.r1) playoffs.div1.r1 = game;
                    else playoffs.div2.r1 = game;
                }
            } else if (type === 'playoff_semifinals') {
                if (!playoffs.div1.semi) playoffs.div1.semi = game;
                else playoffs.div2.semi = game;
            } else if (type === 'playoff_championship') {
                playoffs.championship = game;
            } else if (type === 'playoff_third_place') {
                playoffs.thirdPlace = game;
            } else if (type === 'playoff_fifth_place') {
                playoffs.fifthPlace.push(game);
            }


            // Handle consolation bracket (double elimination)
            else if (type === 'playoff_consolation_quarterfinals') {
                consolation.winnersR1.push(game);
            } else if (type === 'playoff_consolation_semifinals') {
                // Determine if this is winner's or loser's semifinal
                // For now, we'll organize by index
                if (consolation.winnersSemi.length < 2) {
                    consolation.winnersSemi.push(game);
                } else {
                    consolation.losersSemi.push(game);
                }
            } else if (type === 'playoff_consolation_losers_round') {
                consolation.losersR2.push(game);
            } else if (type === 'playoff_consolation_losers_finals') {
                consolation.losersFinals = game;
            } else if (type === 'playoff_consolation_championship') {
                consolation.grandFinals = game;
            }
        });

        // Sort consolation R1 games by slot (0-3)
        consolation.winnersR1.sort((a, b) => {
            const slotA = a.slot !== null && a.slot !== undefined ? a.slot : 999;
            const slotB = b.slot !== null && b.slot !== undefined ? b.slot : 999;
            return slotA - slotB;
        });

        return { playoffs, consolation };

    };

    const { playoffs, consolation } = organizeGames();
    const showResult = readOnly || bracketStatus?.resultsReleased;

    // ---------------------------------------------------------------------
    // 2026+ : one six-team bracket, seeded league-wide and re-seeded at the
    // semis. Everything below is inert for 2025 and earlier, whose bracket is
    // two division halves and whose submitted picks must keep rendering.
    // ---------------------------------------------------------------------
    const seededSeason = usesSeededPlayoffs(season?.year);
    const seasonConfig = toSeasonConfig(season);
    // Week 15 is 2025's first playoff week, not a law. A season with a
    // different regular season starts its bracket somewhere else.
    const r1Week = seasonConfig?.playoffStartWeek ?? 15;
    const semiWeek = r1Week + 1;
    const finalWeek = r1Week + 2;
    const labelSemiWeek = seededSeason ? semiWeek : 16;
    const labelFinalWeek = seededSeason ? finalWeek : 17;

    const seededBracket = organizeSeededBracket(playoffGames, seedByTeamId);
    const seedOf = (team) =>
        team?.id == null ? null : (seedByTeamId?.get?.(team.id) ?? null);

    // Until the postseason is drawn the slots show the field as it stands, and
    // say so. A projection is read-only: the picks are stored against real
    // games, and a pick on a team that then slips out of the field would point
    // at a game that never happens. Real rows replace it as soon as one exists.
    const projection = seededSeason && !isBracketSet(playoffGames, seedByTeamId)
        ? projectBracket(standingsRows)
        : null;
    const isProjected = Boolean(projection);

    // Approval, not a session: `submit_playoff_picks` refuses an unapproved
    // account, so offering the form to one would only ever produce an error.
    const canEdit = !readOnly && bracketStatus?.canSubmit && isApproved && !isProjected;

    const byeTeam1 = projection?.byes[1] ?? seededBracket.byes[1]?.team1 ?? null;
    const byeTeam2 = projection?.byes[2] ?? seededBracket.byes[2]?.team1 ?? null;
    const r1TopGame = projection?.r1['3v6'] ?? seededBracket.r1['3v6'];
    const r1LowerGame = projection?.r1['4v5'] ?? seededBracket.r1['4v5'];
    // From 2026 the seeds order the first consolation round (7v8 on top),
    // whatever slots an admin saved. Earlier seasons keep their saved slots.
    const seededConsolationR1 = seededSeason
        ? orderConsolationRound1(consolation.winnersR1, standingsRows)
        : null;
    const consolationR1Game = (i) => seededConsolationR1
        ? seededConsolationR1[i]
        : consolation.winnersR1.find(g => g.slot === i) || consolation.winnersR1[i];
    const consolationR1 = projection?.consolation ?? seededConsolationR1 ?? consolation.winnersR1;

    const loserOfGame = (game, winner) => {
        if (!game || !winner) return null;
        return game.team1?.id === winner.id ? game.team2 : game.team1;
    };

    const r1TopWinner = picks['r1_3v6']?.predictedWinner ?? null;
    const r1LowerWinner = picks['r1_4v5']?.predictedWinner ?? null;
    const r1TopLoser = loserOfGame(r1TopGame, r1TopWinner);
    const r1LowerLoser = loserOfGame(r1LowerGame, r1LowerWinner);

    // The whole point of the new format: seed 1 draws the lowest survivor, so
    // neither semifinal is knowable until both round-1 games are decided.
    const { semi1: semi1Pairing, semi2: semi2Pairing } = reseedSemis(
        seedOf(r1TopWinner),
        seedOf(r1LowerWinner)
    );

    const survivorWithSeed = (seed) => {
        if (seed == null) return null;
        if (seedOf(r1TopWinner) === seed) return r1TopWinner;
        if (seedOf(r1LowerWinner) === seed) return r1LowerWinner;
        return null;
    };

    const semi1Team2 = survivorWithSeed(semi1Pairing[1]);
    const semi2Team2 = survivorWithSeed(semi2Pairing[1]);

    const semi1Winner = picks['semi_1']?.predictedWinner ?? null;
    const semi2Winner = picks['semi_2']?.predictedWinner ?? null;
    const semiLoser = (team1, team2, winner) => {
        if (!winner || !team1 || !team2) return null;
        return team1.id === winner.id ? team2 : team1;
    };
    const semi1Loser = semiLoser(byeTeam1, semi1Team2, semi1Winner);
    const semi2Loser = semiLoser(byeTeam2, semi2Team2, semi2Winner);

    /**
     * Drop the picks a re-seed has made impossible.
     *
     * Changing a round-1 winner can swap who seed 1 plays, which invalidates
     * everything downstream of that semifinal. Leaving a stale pick in place
     * would submit a winner who is not in the matchup; dropping it silently
     * would leave the "n/20 selected" counter short with nothing to point at.
     */
    const pruneSeededPicks = (draft) => {
        const next = { ...draft };
        const cleared = [];

        const seedOfPick = (slot) => {
            const id = next[slot]?.predictedWinnerTeamId;
            return id == null ? null : (seedByTeamId?.get?.(id) ?? null);
        };

        const pairing = reseedSemis(seedOfPick('r1_3v6'), seedOfPick('r1_4v5'));
        const survivorIdWithSeed = (seed) => {
            if (seed == null) return null;
            for (const slot of ['r1_3v6', 'r1_4v5']) {
                const id = next[slot]?.predictedWinnerTeamId;
                if (id != null && seedByTeamId?.get?.(id) === seed) return id;
            }
            return null;
        };

        const keepOnlyAmong = (slot, allowed) => {
            const picked = next[slot]?.predictedWinnerTeamId;
            if (picked == null) return;
            if (!allowed.filter(Boolean).includes(picked)) {
                delete next[slot];
                cleared.push(slot);
            }
        };

        const otherOf = (ids, slot) => {
            const winner = next[slot]?.predictedWinnerTeamId;
            if (winner == null) return null;
            return ids.filter(Boolean).find((id) => id !== winner) ?? null;
        };

        const semi1Ids = [byeTeam1?.id, survivorIdWithSeed(pairing.semi1[1])];
        const semi2Ids = [byeTeam2?.id, survivorIdWithSeed(pairing.semi2[1])];
        keepOnlyAmong('semi_1', semi1Ids);
        keepOnlyAmong('semi_2', semi2Ids);

        keepOnlyAmong('championship', [
            next['semi_1']?.predictedWinnerTeamId,
            next['semi_2']?.predictedWinnerTeamId
        ]);
        keepOnlyAmong('third_place', [
            otherOf(semi1Ids, 'semi_1'),
            otherOf(semi2Ids, 'semi_2')
        ]);

        const fifthIds = [
            otherOf([r1TopGame?.team1?.id, r1TopGame?.team2?.id], 'r1_3v6'),
            otherOf([r1LowerGame?.team1?.id, r1LowerGame?.team2?.id], 'r1_4v5')
        ];
        keepOnlyAmong('fifth_place_wk16', fifthIds);
        keepOnlyAmong('fifth_place_wk17', fifthIds);

        return { next, cleared };
    };

    const handleSeededPick = (matchupId, team, gameId = null) => {
        const { next, cleared } = pruneSeededPicks({
            ...picks,
            [matchupId]: {
                predictedWinnerTeamId: team.id,
                predictedWinner: team,
                gameId
            }
        });

        setPicks(next);
        setClearedByReseed(cleared);
        setHasChanges(true);
        setError(null);
        setShowConfirmation(false);
    };

    const pickHandler = seededSeason ? handleSeededPick : handlePickChange;

    const SEEDED_SLOT_LABELS = {
        semi_1: 'Semifinal 1',
        semi_2: 'Semifinal 2',
        championship: 'Championship',
        third_place: '3rd place',
        fifth_place_wk16: `5th place (week ${semiWeek})`,
        fifth_place_wk17: `5th place (week ${finalWeek})`
    };

    // Calculate derived teams based on picks (March Madness style + losers)

    // PLAYOFF BRACKET
    // Division 1: Get Round 1 winner and loser
    const div1R1Winner = picks['div1_r1']?.predictedWinner;
    const div1R1Loser = playoffs.div1.r1?.team1?.id === div1R1Winner?.id
        ? playoffs.div1.r1?.team2
        : playoffs.div1.r1?.team1;

    // Division 1: Round 2 teams
    const div1SemiTeam1 = playoffs.div1.bye?.team1; // #1 seed
    const div1SemiTeam2 = div1R1Winner;

    // Division 2: Get Round 1 winner and loser
    const div2R1Winner = picks['div2_r1']?.predictedWinner;
    const div2R1Loser = playoffs.div2.r1?.team1?.id === div2R1Winner?.id
        ? playoffs.div2.r1?.team2
        : playoffs.div2.r1?.team1;

    // Division 2: Round 2 teams
    const div2SemiTeam1 = playoffs.div2.bye?.team1; // #1 seed
    const div2SemiTeam2 = div2R1Winner;

    // Get semifinal winners and losers
    const div1SemiWinner = picks['div1_semi']?.predictedWinner;
    const div1SemiLoser = div1SemiTeam1?.id === div1SemiWinner?.id
        ? div1SemiTeam2
        : div1SemiTeam1;

    const div2SemiWinner = picks['div2_semi']?.predictedWinner;
    const div2SemiLoser = div2SemiTeam1?.id === div2SemiWinner?.id
        ? div2SemiTeam2
        : div2SemiTeam1;

    // Championship teams
    const champTeam1 = div1SemiWinner;
    const champTeam2 = div2SemiWinner;

    // 3rd place teams (losers of semifinals)
    const thirdPlaceTeam1 = div1SemiLoser;
    const thirdPlaceTeam2 = div2SemiLoser;

    // 5th place teams (losers of first round)
    const fifthPlaceTeam1 = div1R1Loser;
    const fifthPlaceTeam2 = div2R1Loser;

    // CONSOLATION BRACKET - LADDER SYSTEM
    // Winners move UP (to lower slot numbers), Losers move DOWN (to higher slot numbers)

    // Round 1 (Week 15) - 4 games → 4 winners, 4 losers
    // Position is the slot (the seed order from 2026), not array index
    const conR1Winners = [0, 1, 2, 3].map(i => picks[`con_r1_${i}`]?.predictedWinner);

    const conR1Losers = [0, 1, 2, 3].map(i => {
        const game = consolationR1Game(i);
        const winner = conR1Winners[i];
        if (!winner || !game) return null;
        return game.team1?.id === winner.id ? game.team2 : game.team1;
    });

    // Round 2 (Week 16) - Ladder pairings
    // Slot 0: Winner of R1-Slot0 vs Winner of R1-Slot1 (top two winners face off)
    // Slot 1: Loser of R1-Slot0 vs Winner of R1-Slot2 (R1-0 loser drops 1, R1-2 winner climbs 1)
    // Slot 2: Loser of R1-Slot1 vs Winner of R1-Slot3 (R1-1 loser drops 1, R1-3 winner climbs 1)
    // Slot 3: Loser of R1-Slot2 vs Loser of R1-Slot3 (bottom two losers face off)
    const conR2Winners = [0, 1, 2, 3].map(i => picks[`con_r2_${i}`]?.predictedWinner);
    const conR2Losers = [0, 1, 2, 3].map(i => {
        // Determine teams in this R2 matchup based on ladder logic
        let team1, team2;
        if (i === 0) {
            team1 = conR1Winners[0]; // Winner of slot 0 stays at top
            team2 = conR1Winners[1]; // Winner of slot 1 stays near top
        } else if (i === 1) {
            team1 = conR1Losers[0]; // Loser of slot 0 drops 1
            team2 = conR1Winners[2]; // Winner of slot 2 climbs 1
        } else if (i === 2) {
            team1 = conR1Losers[1]; // Loser of slot 1 drops 1
            team2 = conR1Winners[3]; // Winner of slot 3 climbs 1
        } else { // i === 3
            team1 = conR1Losers[2]; // Loser of slot 2 drops 1
            team2 = conR1Losers[3]; // Loser of slot 3 stays at bottom
        }

        const winner = conR2Winners[i];
        if (!winner || !team1 || !team2) return null;
        return team1.id === winner.id ? team2 : team1;
    });


    // Round 3 (Week 17) - Ladder pairings (same pattern)
    // Slot 0: Winner of R2-Slot0 vs Winner of R2-Slot1
    // Slot 1: Loser of R2-Slot0 vs Winner of R2-Slot2
    // Slot 2: Loser of R2-Slot1 vs Winner of R2-Slot3
    // Slot 3: Loser of R2-Slot2 vs Loser of R2-Slot3
    const conR3Winners = [0, 1, 2, 3].map(i => picks[`con_r3_${i}`]?.predictedWinner);

    // Calculate total matchups and picks for validation
    const totalMatchups =
        2 + // Playoff R1 (div1_r1, div2_r1)
        2 + // Playoff Semifinals (div1_semi, div2_semi)
        1 + // Championship
        1 + // 3rd place
        2 + // 5th place (Week 16 & 17)
        4 + // Consolation R1 (con_r1_0 to con_r1_3)
        4 + // Consolation R2 (con_r2_0 to con_r2_3)
        4;  // Consolation R3 (con_r3_0 to con_r3_3)

    const picksCount = Object.keys(picks).length;
    const readiness = submitReadiness({ picksCount, totalMatchups, pointTotal: championshipPointTotal });
    const allPicksMade = readiness.ready;
    // Every matchup is picked and only the tiebreaker is missing: the button
    // takes the member to the field rather than sitting disabled.
    const onlyTotalMissing = readiness.picksLeft === 0 && readiness.needsTotal;

    const goToPointTotal = () => {
        const field = document.getElementById(POINT_TOTAL_FIELD_ID);
        if (!field) return;
        field.scrollIntoView({ behavior: 'smooth', block: 'center' });
        field.focus({ preventScroll: true });
    };

    // The consolation games are the same two slots in both formats; only who
    // reaches them differs. One JSX block, two sets of participants.
    const thirdPlaceSlot = seededSeason
        ? { team1: semi1Loser, team2: semi2Loser }
        : {
              team1: div1SemiWinner ? thirdPlaceTeam1 : null,
              team2: div2SemiWinner ? thirdPlaceTeam2 : null
          };

    const fifthPlaceSlot = seededSeason
        ? { team1: r1TopLoser, team2: r1LowerLoser }
        : {
              team1: div1R1Winner ? fifthPlaceTeam1 : null,
              team2: div2R1Winner ? fifthPlaceTeam2 : null
          };

    const consolationGames = seededSeason
        ? { thirdPlace: seededBracket.thirdPlace, fifthPlace: seededBracket.fifthPlace }
        : { thirdPlace: playoffs.thirdPlace, fifthPlace: playoffs.fifthPlace };

    // Get pick for a matchup
    const getPick = (matchupId) => {
        const pick = picks[matchupId];
        return pick?.predictedWinner || null;
    };

    // Get actual winner for a game
    const getActualWinner = (game) => {
        if (!game || !game.winnerTeamId) return null;
        if (game.winnerTeamId === game.team1?.id) return game.team1;
        if (game.winnerTeamId === game.team2?.id) return game.team2;
        return null;
    };

    const isFormOpen = canEdit && !(hasSubmitted && !isEditing);

    /**
     * The count, the tiebreaker reminder and the buttons. Drawn twice, above
     * the bracket and below the consolation ladder, because on a phone the
     * bracket is a long stack and the last pick is a long way from the top.
     */
    const renderSubmitArea = () => (
        <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
            <div className="min-w-0">
                <div className="text-sm font-medium">Ready to submit?</div>
                <div className="text-sm text-muted-foreground tabular">
                    {picksCount}/{totalMatchups} matchups selected
                    {' · '}
                    <span className={readiness.picksLeft > 0 ? 'text-warning' : undefined}>
                        {readiness.picksLeft} remaining
                    </span>
                </div>
                {isFormOpen && readiness.needsTotal && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-warning">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Don&apos;t forget the tiebreaker: the championship combined point total.</span>
                        <button
                            type="button"
                            onClick={goToPointTotal}
                            className="font-medium underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                        >
                            Enter it
                        </button>
                    </div>
                )}
            </div>

            {!isApproved ? (
                <p className="text-sm text-muted-foreground">
                    {awaitingApproval
                        ? 'Your account is awaiting approval before you can submit picks.'
                        : 'Sign in to submit picks.'}
                </p>
            ) : canEdit ? (
                hasSubmitted && !isEditing ? (
                    <Button onClick={handleStartEdit} variant="outline">
                        <Edit3 className="h-4 w-4 mr-2" />
                        Edit Picks
                    </Button>
                ) : (
                    <>
                        {isEditing && (
                            <Button onClick={handleCancelEdit} variant="outline">
                                <X className="h-4 w-4 mr-2" />
                                Cancel
                            </Button>
                        )}
                        <Button
                            onClick={onlyTotalMissing ? goToPointTotal : handleSubmit}
                            disabled={submitting || !(allPicksMade || onlyTotalMissing)}
                            className="bg-orange-500 hover:bg-orange-600 text-white disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {submitting ? (
                                <>
                                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2" />
                                    Submitting...
                                </>
                            ) : (
                                <>
                                    <Save className="h-4 w-4 mr-2" />
                                    {allPicksMade ? 'Submit Picks' : pendingButtonLabel(readiness)}
                                </>
                            )}
                        </Button>
                    </>
                )
            ) : (
                <Badge variant="secondary">Submissions Closed</Badge>
            )}
        </div>
    );

    return (
        <div className={cn('space-y-6', readOnly && '[&_[role=radio]]:cursor-default')}>
            {!readOnly && (
            <>
                {/* Status Bar */}
                <Card>
                    <CardContent className="p-4">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="flex items-center gap-2">
                                    {isProjected ? (
                                        <Telescope className="h-4 w-4 text-primary" aria-hidden="true" />
                                    ) : (
                                        <Target className="h-4 w-4 text-primary" aria-hidden="true" />
                                    )}
                                    <span className="font-medium">
                                        {isProjected
                                            ? 'Projected bracket'
                                            : hasSubmitted && !isEditing ? 'Your Picks Submitted' : 'Make Your Picks'}
                                    </span>
                                </div>

                                {hasSubmitted && !isEditing && (
                                    <Badge variant="info">
                                        <CheckCircle2 className="h-3 w-3 mr-1" />
                                        Submitted
                                    </Badge>
                                )}

                                {isEditing && hasChanges && (
                                    <Badge variant="warning">
                                        Changes Made
                                    </Badge>
                                )}
                            </div>

                            {isProjected ? (
                                <p className="text-sm text-muted-foreground">
                                    Picks open once the bracket is set after the regular season.
                                </p>
                            ) : (
                            renderSubmitArea()
                            )}
                        </div>
                    </CardContent>
                </Card>

                {/* Description/Info Blurb */}
                <Card>
                    <CardContent className="p-4">
                        <div className="text-sm text-muted-foreground space-y-2">
                            <p>
                                This is a March Madness style bracket challenge. Select all matchups to submit your picks. Each correct pick receives 1 point, and the championship combined point total prediction receives 3 bonus points for the closest prediction.
                                Highest bracket point total wins $20 FAAB for next year!

                            </p>
                        </div>
                    </CardContent>
                </Card>
            </>
            )}

            {/* Confirmation */}
            {showConfirmation && (
                <Alert className="border-green-200 bg-green-50">
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                    <AlertDescription className="text-green-800">
                        Your bracket picks have been saved! You can edit them until the deadline.
                    </AlertDescription>
                </Alert>
            )}

            {/* Error */}
            {error && (
                <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}

            {/* A re-seed moved a matchup out from under a later pick. Say so:
                the counter above is about to read short and the reader is
                entitled to know which slots emptied. */}
            {clearedByReseed.length > 0 && (
                <Alert>
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>
                        Re-seeding changed the bracket, so{' '}
                        {clearedByReseed
                            .map((slot) => SEEDED_SLOT_LABELS[slot] || slot)
                            .join(', ')}{' '}
                        {clearedByReseed.length === 1 ? 'was' : 'were'} cleared. Pick again.
                    </AlertDescription>
                </Alert>
            )}

            {/* Playoff Bracket */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Trophy className="h-5 w-5 text-yellow-500" />
                        Playoff Bracket
                        {isProjected && <Badge variant="secondary">Projected</Badge>}
                    </CardTitle>
                    <CardDescription>
                        {seededSeason
                            ? 'Each division winner takes a bye; the next four teams league-wide take the wildcards, and the semifinals re-seed.'
                            : 'The top 3 seeds from each division!'}
                        {isProjected && (
                            <>
                                {' '}
                                {throughWeek
                                    ? `If the season ended after week ${throughWeek}, this is the bracket.`
                                    : 'If the season ended today, this is the bracket.'}{' '}
                                It moves with the standings until the regular season ends.
                            </>
                        )}
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <div className="space-y-8">
                        {/* Main Tournament */}
                        {/*
                            `justify-center` on a horizontally scrolling flex
                            container puts the overflow at the *start* of the
                            line, and negative scroll offset is unreachable —
                            so at any width narrower than the bracket, round 1
                            simply could not be seen. `w-max mx-auto` centres
                            the bracket when it fits and left-aligns it when it
                            does not, which is what centring was meant to do.
                        */}
                        {seededSeason ? (
                          /*
                            One bracket, not two division halves: round 1 and
                            the byes on the left, the re-seeded semifinals in
                            the middle, the title game on the right. Which
                            semifinal a round-1 winner walks into depends on
                            *both* results, which is why both semi slots stay
                            TBD until both round-1 picks exist.
                          */
                          <ScrollHint className="pb-4">
                            <div className={BRACKET_ROW}>
                              {/* Round 1 + byes */}
                              <div className="flex flex-col gap-4">
                                  <div className="text-center text-sm font-semibold text-muted-foreground mb-2">
                                      Round 1
                                  </div>
                                  <div className="text-xs text-muted-foreground text-center">Week {r1Week}</div>
                                  <ByeSlot
                                      team={byeTeam1}
                                      seed={seedOf(byeTeam1) ?? 1}
                                      user={user}
                                      isAdmin={isAdmin}
                                      teamOwnerNames={teamOwnerNames}
                                  />
                                  <ByeSlot
                                      team={byeTeam2}
                                      seed={seedOf(byeTeam2) ?? 2}
                                      user={user}
                                      isAdmin={isAdmin}
                                      teamOwnerNames={teamOwnerNames}
                                  />
                                  <BracketSlot
                                      matchupId="r1_3v6"
                                      className="ff-feeds-forward"
                                      team1={r1TopGame?.team1}
                                      team2={r1TopGame?.team2}
                                      team1Seed={seedOf(r1TopGame?.team1)}
                                      team2Seed={seedOf(r1TopGame?.team2)}
                                      selectedTeam={getPick('r1_3v6')}
                                      actualWinner={getActualWinner(r1TopGame)}
                                      onSelect={(id, team) => pickHandler(id, team, r1TopGame?.id)}
                                      disabled={!canEdit || (hasSubmitted && !isEditing)}
                                      showResult={showResult}
                                      user={user}
                                      isAdmin={isAdmin}
                                      teamOwnerNames={teamOwnerNames}
                                  />
                                  <BracketSlot
                                      matchupId="r1_4v5"
                                      className="ff-feeds-forward"
                                      team1={r1LowerGame?.team1}
                                      team2={r1LowerGame?.team2}
                                      team1Seed={seedOf(r1LowerGame?.team1)}
                                      team2Seed={seedOf(r1LowerGame?.team2)}
                                      selectedTeam={getPick('r1_4v5')}
                                      actualWinner={getActualWinner(r1LowerGame)}
                                      onSelect={(id, team) => pickHandler(id, team, r1LowerGame?.id)}
                                      disabled={!canEdit || (hasSubmitted && !isEditing)}
                                      showResult={showResult}
                                      user={user}
                                      isAdmin={isAdmin}
                                      teamOwnerNames={teamOwnerNames}
                                  />
                              </div>

                              {/* Semifinals */}
                              <div className="flex flex-col gap-4">
                                  <div className="text-center text-sm font-semibold text-muted-foreground mb-2">
                                      Semifinals
                                  </div>
                                  <div className="text-xs text-muted-foreground text-center">Week {semiWeek}</div>
                                  <BracketSlot
                                      matchupId="semi_1"
                                      className="ff-fed-from-left ff-feeds-forward"
                                      team1={byeTeam1}
                                      team2={semi1Team2}
                                      team1Seed={seedOf(byeTeam1) ?? 1}
                                      team2Seed={semi1Pairing[1]}
                                      team2Placeholder={isProjected ? 'Lowest seed left' : 'TBD'}
                                      selectedTeam={getPick('semi_1')}
                                      actualWinner={getActualWinner(seededBracket.semis.semi1)}
                                      onSelect={(id, team) => pickHandler(id, team, seededBracket.semis.semi1?.id)}
                                      disabled={!canEdit || (hasSubmitted && !isEditing)}
                                      showResult={showResult}
                                      user={user}
                                      isAdmin={isAdmin}
                                      teamOwnerNames={teamOwnerNames}
                                  />
                                  <BracketSlot
                                      matchupId="semi_2"
                                      className="ff-fed-from-left ff-feeds-forward"
                                      team1={byeTeam2}
                                      team2={semi2Team2}
                                      team1Seed={seedOf(byeTeam2) ?? 2}
                                      team2Seed={semi2Pairing[1]}
                                      team2Placeholder={isProjected ? 'Highest seed left' : 'TBD'}
                                      selectedTeam={getPick('semi_2')}
                                      actualWinner={getActualWinner(seededBracket.semis.semi2)}
                                      onSelect={(id, team) => pickHandler(id, team, seededBracket.semis.semi2?.id)}
                                      disabled={!canEdit || (hasSubmitted && !isEditing)}
                                      showResult={showResult}
                                      user={user}
                                      isAdmin={isAdmin}
                                      teamOwnerNames={teamOwnerNames}
                                  />
                              </div>

                              {/* Championship */}
                              <div className="flex flex-col gap-4">
                                  <div className="text-center font-semibold text-sm mb-2">
                                      <Trophy className="h-4 w-4 inline mr-1 text-yellow-500" />
                                      Week {finalWeek}
                                  </div>
                                  <div className="text-xs text-muted-foreground text-center">Championship</div>
                                  <BracketSlot
                                      matchupId="championship"
                                      className="ff-fed-from-left"
                                      team1={semi1Winner}
                                      team2={semi2Winner}
                                      team1Seed={seedOf(semi1Winner)}
                                      team2Seed={seedOf(semi2Winner)}
                                      selectedTeam={getPick('championship')}
                                      actualWinner={getActualWinner(seededBracket.championship)}
                                      onSelect={(id, team) => pickHandler(id, team, seededBracket.championship?.id)}
                                      disabled={!canEdit || (hasSubmitted && !isEditing)}
                                      showResult={showResult}
                                      user={user}
                                      isAdmin={isAdmin}
                                      teamOwnerNames={teamOwnerNames}
                                  />

                                  {!isProjected && (
                                  <ChampionshipTotalField
                                      value={championshipPointTotal}
                                      onChange={handlePointTotalChange}
                                      disabled={!canEdit || (hasSubmitted && !isEditing)}
                                      readOnly={readOnly}
                                  />
                                  )}
                              </div>
                            </div>
                          </ScrollHint>
                        ) : (
                        <ScrollHint className="pb-4">
                          <div className={BRACKET_ROW}>
                            {/* Division 2 (Left Side) */}
                            <div className="flex flex-col gap-6">
                                <div className="text-center font-semibold text-sm text-muted-foreground mb-2">
                                    {divisions[0]?.name || 'Division 1'}
                                </div>

                                {/* Week 15 Column */}
                                <div className="flex flex-col gap-4">
                                    <div className="text-xs text-muted-foreground text-center">Week 15</div>
                                    {/* #1 Seed BYE */}
                                    <ByeSlot
                                        team={playoffs.div2.bye?.team1}
                                        user={user}
                                        isAdmin={isAdmin}
                                        teamOwnerNames={teamOwnerNames}
                                    />
                                    {/* #2 vs #3 */}
                                    <BracketSlot
                                        matchupId="div2_r1"
                                        className="ff-feeds-forward"
                                        team1={playoffs.div2.r1?.team1}
                                        team2={playoffs.div2.r1?.team2}
                                        selectedTeam={getPick('div2_r1')}
                                        actualWinner={getActualWinner(playoffs.div2.r1)}
                                        onSelect={(id, team) => handlePickChange(id, team, playoffs.div2.r1?.id)}
                                        disabled={!canEdit || (hasSubmitted && !isEditing)}
                                        showResult={showResult}
                                        user={user}
                                        isAdmin={isAdmin}
                                        teamOwnerNames={teamOwnerNames}
                                    />
                                </div>
                            </div>

                            {/* Week 16 - Semifinal */}
                            <div className="flex flex-col gap-6">
                                <div className="text-center text-xs text-muted-foreground mb-2">Week 16</div>
                                <BracketSlot
                                    matchupId="div2_semi"
                                        className="ff-fed-from-left ff-feeds-forward"
                                    team1={div2SemiTeam1}
                                    team2={div2SemiTeam2}
                                    selectedTeam={getPick('div2_semi')}
                                    actualWinner={getActualWinner(playoffs.div2.semi)}
                                    onSelect={(id, team) => handlePickChange(id, team, playoffs.div2.semi?.id)}
                                    disabled={!canEdit || (hasSubmitted && !isEditing)}
                                    showResult={showResult}
                                    user={user}
                                    isAdmin={isAdmin}
                                    teamOwnerNames={teamOwnerNames}
                                />
                            </div>

                            {/* Championship (Center) */}
                            <div className="flex flex-col gap-6">
                                <div className="text-center font-semibold text-sm mb-2">
                                    <Trophy className="h-4 w-4 inline mr-1 text-yellow-500" />
                                    Week 17
                                </div>
                                <div className="text-xs text-muted-foreground mb-2 text-center">Championship</div>
                                <BracketSlot
                                    matchupId="championship"
                                        className="ff-fed-from-left"
                                    team1={champTeam1}
                                    team2={champTeam2}
                                    selectedTeam={getPick('championship')}
                                    actualWinner={getActualWinner(playoffs.championship)}
                                    onSelect={(id, team) => handlePickChange(id, team, playoffs.championship?.id)}
                                    disabled={!canEdit || (hasSubmitted && !isEditing)}
                                    showResult={showResult}
                                    user={user}
                                    isAdmin={isAdmin}
                                    teamOwnerNames={teamOwnerNames}
                                />

                                {/* Championship Point Total Prediction */}
                                <ChampionshipTotalField
                                      value={championshipPointTotal}
                                      onChange={handlePointTotalChange}
                                      disabled={!canEdit || (hasSubmitted && !isEditing)}
                                      readOnly={readOnly}
                                  />
                            </div>

                            {/* Week 16 - Semifinal */}
                            <div className="flex flex-col gap-6">
                                <div className="text-center text-xs text-muted-foreground mb-2">Week 16</div>
                                <BracketSlot
                                    matchupId="div1_semi"
                                        className="ff-fed-from-left"
                                    team1={div1SemiTeam1}
                                    team2={div1SemiTeam2}
                                    selectedTeam={getPick('div1_semi')}
                                    actualWinner={getActualWinner(playoffs.div1.semi)}
                                    onSelect={(id, team) => handlePickChange(id, team, playoffs.div1.semi?.id)}
                                    disabled={!canEdit || (hasSubmitted && !isEditing)}
                                    showResult={showResult}
                                    user={user}
                                    isAdmin={isAdmin}
                                    teamOwnerNames={teamOwnerNames}
                                />
                            </div>

                            {/* Division 1 (Right Side) */}
                            <div className="flex flex-col gap-6">
                                <div className="text-center font-semibold text-sm text-muted-foreground mb-2">
                                    {divisions[1]?.name || 'Division 2'}
                                </div>

                                {/* Week 15 Column */}
                                <div className="flex flex-col gap-4">
                                    <div className="text-xs text-muted-foreground text-center">Week 15</div>
                                    {/* #1 Seed BYE */}
                                    <ByeSlot
                                        team={playoffs.div1.bye?.team1}
                                        user={user}
                                        isAdmin={isAdmin}
                                        teamOwnerNames={teamOwnerNames}
                                    />
                                    {/* #2 vs #3 */}
                                    <BracketSlot
                                        matchupId="div1_r1"
                                        className="ff-feeds-forward"
                                        team1={playoffs.div1.r1?.team1}
                                        team2={playoffs.div1.r1?.team2}
                                        selectedTeam={getPick('div1_r1')}
                                        actualWinner={getActualWinner(playoffs.div1.r1)}
                                        onSelect={(id, team) => handlePickChange(id, team, playoffs.div1.r1?.id)}
                                        disabled={!canEdit || (hasSubmitted && !isEditing)}
                                        showResult={showResult}
                                        user={user}
                                        isAdmin={isAdmin}
                                        teamOwnerNames={teamOwnerNames}
                                    />
                                </div>
                            </div>
                        </div>
                        </ScrollHint>
                        )}

                        {/* Consolation Games - 3rd and 5th Place */}
                        <div className="border-t pt-6">
                            <div className="text-center text-sm font-semibold text-muted-foreground mb-4">
                                Consolation Games
                            </div>
                            {/* The third wide row on this page, and the one that
                                was still overflowing the viewport at 375px: it
                                had no scroller at all, and `justify-center` on
                                a row of fixed-width slots pushed its start to a
                                negative offset. `mx-auto w-max` inside a
                                ScrollHint centres it when it fits and
                                left-aligns it when it does not. */}
                            <ScrollHint className="pb-2">
                              <div className={cn(BRACKET_ROW, "sm:gap-8")}>
                                {/* 5th Place - Week 16 & 17 */}
                                <div className="flex flex-col gap-4">
                                    <div className="text-xs text-muted-foreground text-center font-medium">
                                        5th Place (Losers of R1)
                                    </div>
                                    <div className="flex flex-col gap-4 sm:flex-row">
                                        <div>
                                            <div className="text-xs text-muted-foreground text-center mb-2">Week {labelSemiWeek}</div>
                                            <BracketSlot
                                                matchupId="fifth_place_wk16"
                                                team1={fifthPlaceSlot.team1}
                                                team2={fifthPlaceSlot.team2}
                                                selectedTeam={getPick('fifth_place_wk16')}
                                                actualWinner={getActualWinner(consolationGames.fifthPlace[0])}
                                                onSelect={(id, team) => pickHandler(id, team, consolationGames.fifthPlace[0]?.id)}
                                                disabled={!canEdit || (hasSubmitted && !isEditing)}
                                                showResult={showResult}
                                                user={user}
                                                isAdmin={isAdmin}
                                                teamOwnerNames={teamOwnerNames}
                                            />
                                        </div>
                                        <div>
                                            <div className="text-xs text-muted-foreground text-center mb-2">Week {labelFinalWeek}</div>
                                            <BracketSlot
                                                matchupId="fifth_place_wk17"
                                                team1={fifthPlaceSlot.team1}
                                                team2={fifthPlaceSlot.team2}
                                                selectedTeam={getPick('fifth_place_wk17')}
                                                actualWinner={getActualWinner(consolationGames.fifthPlace[1])}
                                                onSelect={(id, team) => pickHandler(id, team, consolationGames.fifthPlace[1]?.id)}
                                                disabled={!canEdit || (hasSubmitted && !isEditing)}
                                                showResult={showResult}
                                                user={user}
                                                isAdmin={isAdmin}
                                                teamOwnerNames={teamOwnerNames}
                                            />
                                        </div>
                                    </div>
                                </div>

                                {/* 3rd Place - Week 17 */}
                                <div className="flex flex-col gap-4">
                                    <div className="text-xs text-muted-foreground text-center font-medium">
                                        3rd Place (Losers of Semifinals)
                                    </div>
                                    <div>
                                        <div className="text-xs text-muted-foreground text-center mb-2">Week {labelFinalWeek}</div>
                                        <BracketSlot
                                            matchupId="third_place"
                                            team1={thirdPlaceSlot.team1}
                                            team2={thirdPlaceSlot.team2}
                                            selectedTeam={getPick('third_place')}
                                            actualWinner={getActualWinner(consolationGames.thirdPlace)}
                                            onSelect={(id, team) => pickHandler(id, team, consolationGames.thirdPlace?.id)}
                                            disabled={!canEdit || (hasSubmitted && !isEditing)}
                                            showResult={showResult}
                                            user={user}
                                            isAdmin={isAdmin}
                                            teamOwnerNames={teamOwnerNames}
                                        />
                                    </div>
                                </div>
                            </div>
                            </ScrollHint>
                        </div>
                    </div>
                </CardContent>
            </Card>

            {/* Consolation Bracket */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Target className="h-5 w-5" />
                        Consolation Bracket
                        {isProjected && <Badge variant="secondary">Projected</Badge>}
                    </CardTitle>
                    <CardDescription>8 teams compete across 3 weeks</CardDescription>
                </CardHeader>
                <CardContent>
                    <ScrollHint className="pb-4">
                      <div className={cn(BRACKET_ROW, "sm:gap-8")}>
                        {/* Week 15 - Round 1 (4 matchups) */}
                        <div className="flex flex-col gap-3">
                            <div className="text-center text-xs text-muted-foreground font-semibold mb-2">
                                Round 1 | Week 15
                            </div>
                            {[0, 1, 2, 3].map((index) => (
                                <BracketSlot
                                    key={index}
                                    matchupId={`con_r1_${index}`}
                                    team1={consolationR1[index]?.team1}
                                    team2={consolationR1[index]?.team2}
                                    team1Seed={consolationR1[index]?.team1Seed}
                                    team2Seed={consolationR1[index]?.team2Seed}
                                    selectedTeam={getPick(`con_r1_${index}`)}
                                    actualWinner={getActualWinner(consolationR1[index])}
                                    onSelect={(id, team) => handlePickChange(id, team, consolationR1[index]?.id)}
                                    disabled={!canEdit || (hasSubmitted && !isEditing)}
                                    showResult={showResult}
                                    user={user}
                                    isAdmin={isAdmin}
                                    teamOwnerNames={teamOwnerNames}
                                />
                            ))}
                        </div>

                        {/* Week 16 - Round 2 (4 matchups) */}
                        <div className="flex flex-col gap-3">
                            <div className="text-center text-xs text-muted-foreground font-semibold mb-2">
                                Round 2 | Week 16
                            </div>
                            {[0, 1, 2, 3].map((index) => {
                                // LADDER LOGIC: Winners climb up, Losers drop down
                                // Slot 0: W(R1-0) vs W(R1-1) - top winners
                                // Slot 1: L(R1-0) vs W(R1-2) - R1-0 loser drops 1, R1-2 winner climbs 1
                                // Slot 2: L(R1-1) vs W(R1-3) - R1-1 loser drops 1, R1-3 winner climbs 1
                                // Slot 3: L(R1-2) vs L(R1-3) - bottom losers
                                let team1, team2;
                                if (index === 0) {
                                    team1 = conR1Winners[0];
                                    team2 = conR1Winners[1];
                                } else if (index === 1) {
                                    team1 = conR1Losers[0];
                                    team2 = conR1Winners[2];
                                } else if (index === 2) {
                                    team1 = conR1Losers[1];
                                    team2 = conR1Winners[3];
                                } else { // index === 3
                                    team1 = conR1Losers[2];
                                    team2 = conR1Losers[3];
                                }

                                return (
                                    <BracketSlot
                                        key={index}
                                        matchupId={`con_r2_${index}`}
                                        team1={team1}
                                        team2={team2}
                                        selectedTeam={getPick(`con_r2_${index}`)}
                                        actualWinner={null}
                                        onSelect={(id, team) => handlePickChange(id, team, null)}
                                        disabled={!canEdit || (hasSubmitted && !isEditing)}
                                        showResult={showResult}
                                        user={user}
                                        isAdmin={isAdmin}
                                        teamOwnerNames={teamOwnerNames}
                                    />
                                );
                            })}
                        </div>

                        {/* Week 17 - Round 3 (4 matchups) */}
                        <div className="flex flex-col gap-3">
                            <div className="text-center text-xs text-muted-foreground font-semibold mb-2">
                                Round 3 | Week 17
                            </div>
                            {[0, 1, 2, 3].map((index) => {
                                // LADDER LOGIC: Winners climb up, Losers drop down
                                // Slot 0: W(R2-0) vs W(R2-1) - championship
                                // Slot 1: L(R2-0) vs W(R2-2) - R2-0 loser drops 1, R2-2 winner climbs 1
                                // Slot 2: L(R2-1) vs W(R2-3) - R2-1 loser drops 1, R2-3 winner climbs 1
                                // Slot 3: L(R2-2) vs L(R2-3) - bottom game
                                let team1, team2;
                                if (index === 0) {
                                    team1 = conR2Winners[0];
                                    team2 = conR2Winners[1];
                                } else if (index === 1) {
                                    team1 = conR2Losers[0];
                                    team2 = conR2Winners[2];
                                } else if (index === 2) {
                                    team1 = conR2Losers[1];
                                    team2 = conR2Winners[3];
                                } else { // index === 3
                                    team1 = conR2Losers[2];
                                    team2 = conR2Losers[3];
                                }

                                return (
                                    <BracketSlot
                                        key={index}
                                        matchupId={`con_r3_${index}`}
                                        team1={team1}
                                        team2={team2}
                                        selectedTeam={getPick(`con_r3_${index}`)}
                                        actualWinner={null}
                                        onSelect={(id, team) => handlePickChange(id, team, null)}
                                        disabled={!canEdit || (hasSubmitted && !isEditing)}
                                        showResult={showResult}
                                        user={user}
                                        isAdmin={isAdmin}
                                        teamOwnerNames={teamOwnerNames}
                                    />
                                );
                            })}
                        </div>
                    </div>
                    </ScrollHint>
                </CardContent>
            </Card>

            {/* The same submit area again, where the last pick is made. A
                result of the submit (saved, or an error) is said here too. */}
            {!readOnly && !isProjected && (
                <Card>
                    <CardContent className="space-y-3 p-4">
                        {showConfirmation && (
                            <p className="flex items-center gap-2 text-sm text-success">
                                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                                Your bracket picks have been saved.
                            </p>
                        )}
                        {error && (
                            <p className="flex items-center gap-2 text-sm text-destructive">
                                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                                {error}
                            </p>
                        )}
                        {renderSubmitArea()}
                    </CardContent>
                </Card>
            )}

            {/* Instructions */}
            {canEdit && (
                <Card>
                    <CardContent className="p-4">
                        <div className="text-sm text-muted-foreground space-y-2">
                            <h4 className="font-medium text-foreground">How to Play:</h4>
                            <ul className="space-y-1 pl-4">
                                <li>• Click on a team to predict they will win that matchup</li>
                                <li>• Predict winners for as many matchups as you want</li>
                                <li>• Each correct pick earns 1 point</li>
                                <li>• You can edit your picks until {bracketStatus?.deadlineFormatted}</li>
                            </ul>
                        </div>
                    </CardContent>
                </Card>
            )}
        </div>
    );
};

export default PlayoffsBracket;
