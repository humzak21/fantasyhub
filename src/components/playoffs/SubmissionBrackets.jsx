import { useId, useState } from 'react';
import { ChevronDown, Trophy, Users } from 'lucide-react';
import { Badge } from '../ui/badge';
import { cn } from '../../lib/utils';
import PlayoffsBracket from './PlayoffsBracket';

/**
 * Every member's submitted bracket, for the admin.
 *
 * One row per member, opening to their picks drawn in the bracket the Bracket
 * tab uses (`PlayoffsBracket` with `readOnly`), so a pick reads in place: who
 * they sent through each round, who they had meeting whom, down to the title
 * game and the consolation ladder. It used to be a grid of raw matchup ids
 * ("con_r2_1") and a team name under each.
 *
 * One bracket open at a time: each is two full cards, and fourteen of them
 * open at once is a page nobody can find their way back up.
 */
export default function SubmissionBrackets({
    picksByUser,
    totalMatchups = 20,
    season,
    playoffGames,
    bracketStatus,
    seedByTeamId,
    standingsRows,
    teamOwnerNames
}) {
    const [openUserId, setOpenUserId] = useState(null);
    const baseId = useId();
    const members = Object.entries(picksByUser).sort(([, a], [, b]) =>
        String(a.displayName ?? '').localeCompare(String(b.displayName ?? ''))
    );

    if (members.length === 0) {
        return (
            <div className="text-center py-8 text-muted-foreground">
                <Users className="h-12 w-12 mx-auto mb-4" aria-hidden="true" />
                <p>No submissions yet.</p>
            </div>
        );
    }

    return (
        <ul className="space-y-3">
            {members.map(([userId, member]) => {
                const isOpen = openUserId === userId;
                const panelId = `${baseId}-${userId}`;
                const decided = member.picks.filter((p) => p.isCorrect != null);
                const correct = decided.filter((p) => p.isCorrect).length;
                const pointTotal = member.picks.find((p) => p.matchupId === 'championship')
                    ?.championshipPointTotal;

                return (
                    <li key={userId} className="rounded-lg border">
                        <button
                            type="button"
                            aria-expanded={isOpen}
                            aria-controls={panelId}
                            onClick={() => setOpenUserId(isOpen ? null : userId)}
                            className="flex w-full items-center gap-3 rounded-lg p-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-4"
                        >
                            <div className="min-w-0 flex-1">
                                <div className="truncate font-medium">{member.displayName}</div>
                                <div className="text-sm text-muted-foreground">
                                    {member.picks.length}/{totalMatchups} picks
                                    {decided.length > 0 && ` · ${correct}/${decided.length} correct`}
                                </div>
                            </div>
                            {pointTotal != null && (
                                <Badge variant="outline" className="shrink-0 tabular">
                                    <Trophy className="mr-1 h-3 w-3 text-warning" aria-hidden="true" />
                                    {pointTotal} pts
                                </Badge>
                            )}
                            <ChevronDown
                                className={cn(
                                    'h-4 w-4 shrink-0 text-muted-foreground transition-transform',
                                    isOpen && 'rotate-180'
                                )}
                                aria-hidden="true"
                            />
                        </button>

                        {isOpen && (
                            <div
                                id={panelId}
                                role="region"
                                aria-label={`${member.displayName}'s bracket`}
                                className="border-t p-2 sm:p-4"
                            >
                                <PlayoffsBracket
                                    readOnly
                                    season={season}
                                    playoffGames={playoffGames}
                                    userPicks={member.picks}
                                    bracketStatus={bracketStatus}
                                    isAdmin
                                    teamOwnerNames={teamOwnerNames}
                                    seedByTeamId={seedByTeamId}
                                    standingsRows={standingsRows}
                                />
                            </div>
                        )}
                    </li>
                );
            })}
        </ul>
    );
}
