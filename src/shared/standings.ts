import type {
  Match,
  Participant,
  TeamStanding,
  TeamStandingState,
  TournamentStatus,
} from './types';

const STATE_PRIORITY: Record<TeamStandingState, number> = {
  CHAMPION: 0,
  ACTIVE: 1,
  WAITING: 2,
  ELIMINATED: 3,
};

/**
 * Computes real-time standings and elimination state from participants and matches.
 */
export function computeStandings(
  participants: Participant[],
  matches: Match[],
  tournamentStatus: TournamentStatus,
): TeamStanding[] {
  const statsMap = new Map<string, TeamStanding>();

  for (const participant of participants) {
    statsMap.set(participant.id, {
      participant,
      played: 0,
      wins: 0,
      losses: 0,
      byes: 0,
      pointsFor: 0,
      pointsAgainst: 0,
      diff: 0,
      highestRound: matches.length > 0 ? 1 : 0,
      state: tournamentStatus === 'OPEN' ? 'WAITING' : 'ACTIVE',
    });
  }

  let championId: string | null = null;
  if (tournamentStatus === 'FINISHED' && matches.length > 0) {
    const finalMatch = matches.reduce((best, m) => (m.round > best.round ? m : best), matches[0]);
    if (finalMatch.winner_id) {
      championId = finalMatch.winner_id;
    }
  }

  for (const match of matches) {
    if (match.p1_id && statsMap.has(match.p1_id)) {
      const s = statsMap.get(match.p1_id)!;
      s.highestRound = Math.max(s.highestRound, match.round);
    }
    if (match.p2_id && statsMap.has(match.p2_id)) {
      const s = statsMap.get(match.p2_id)!;
      s.highestRound = Math.max(s.highestRound, match.round);
    }

    if (match.status === 'BYE' && match.winner_id && statsMap.has(match.winner_id)) {
      statsMap.get(match.winner_id)!.byes += 1;
      continue;
    }

    if (match.status === 'FINISHED' && match.p1_id && match.p2_id) {
      const s1 = statsMap.get(match.p1_id);
      const s2 = statsMap.get(match.p2_id);
      const sc1 = match.score1 ?? 0;
      const sc2 = match.score2 ?? 0;

      if (s1) {
        s1.played += 1;
        s1.pointsFor += sc1;
        s1.pointsAgainst += sc2;
        s1.diff = s1.pointsFor - s1.pointsAgainst;
        if (match.winner_id === match.p1_id) {
          s1.wins += 1;
        } else {
          s1.losses += 1;
          s1.state = 'ELIMINATED';
        }
      }

      if (s2) {
        s2.played += 1;
        s2.pointsFor += sc2;
        s2.pointsAgainst += sc1;
        s2.diff = s2.pointsFor - s2.pointsAgainst;
        if (match.winner_id === match.p2_id) {
          s2.wins += 1;
        } else {
          s2.losses += 1;
          s2.state = 'ELIMINATED';
        }
      }
    }
  }

  if (championId && statsMap.has(championId)) {
    statsMap.get(championId)!.state = 'CHAMPION';
  }

  return [...statsMap.values()].sort((a, b) => {
    const prioDiff = STATE_PRIORITY[a.state] - STATE_PRIORITY[b.state];
    if (prioDiff !== 0) return prioDiff;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.highestRound !== a.highestRound) return b.highestRound - a.highestRound;
    if (b.diff !== a.diff) return b.diff - a.diff;
    return a.participant.seed - b.participant.seed;
  });
}
