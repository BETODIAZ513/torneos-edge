import { DEFAULT_RULES } from './presets';
import type {
  Match,
  Participant,
  TeamStanding,
  TeamStandingState,
  TournamentRules,
  TournamentStatus,
} from './types';

const STATE_PRIORITY: Record<TeamStandingState, number> = {
  CHAMPION: 0,
  ACTIVE: 1,
  WAITING: 2,
  ELIMINATED: 3,
};

function createEmptyStanding(
  participant: Participant,
  initialState: TeamStandingState,
  hasMatches: boolean,
): TeamStanding {
  return {
    participant,
    played: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    byes: 0,
    points: 0,
    pointsFor: 0,
    pointsAgainst: 0,
    diff: 0,
    highestRound: hasMatches ? 1 : 0,
    groupName: null,
    state: initialState,
  };
}

function sortStandings(rows: TeamStanding[]): TeamStanding[] {
  return [...rows].sort((a, b) => {
    const prioDiff = STATE_PRIORITY[a.state] - STATE_PRIORITY[b.state];
    if (prioDiff !== 0) return prioDiff;
    if (b.points !== a.points) return b.points - a.points;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.diff !== a.diff) return b.diff - a.diff;
    if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
    if (b.highestRound !== a.highestRound) return b.highestRound - a.highestRound;
    return a.participant.seed - b.participant.seed;
  });
}

/**
 * Computes per-group standings strictly from `GROUP` stage matches.
 */
export function computeGroupStandings(
  participants: Participant[],
  matches: Match[],
  rules: TournamentRules = DEFAULT_RULES,
): Map<string, TeamStanding[]> {
  const groupMatches = matches.filter((m) => m.stage === 'GROUP');
  const participantById = new Map(participants.map((p) => [p.id, p]));
  const groups = new Map<string, Map<string, TeamStanding>>();

  const ensureTeamInGroup = (groupName: string, id: string | null) => {
    if (!id) return null;
    const p = participantById.get(id);
    if (!p) return null;
    let map = groups.get(groupName);
    if (!map) {
      map = new Map<string, TeamStanding>();
      groups.set(groupName, map);
    }
    let row = map.get(id);
    if (!row) {
      row = createEmptyStanding(p, 'ACTIVE', true);
      row.groupName = groupName;
      map.set(id, row);
    }
    return row;
  };

  for (const m of groupMatches) {
    const gName = m.group_name || 'A';
    const s1 = ensureTeamInGroup(gName, m.p1_id);
    const s2 = ensureTeamInGroup(gName, m.p2_id);

    if (m.status !== 'FINISHED' || !m.p1_id || !m.p2_id) continue;

    const sc1 = m.score1 ?? 0;
    const sc2 = m.score2 ?? 0;

    if (s1) {
      s1.played += 1;
      s1.pointsFor += sc1;
      s1.pointsAgainst += sc2;
      s1.diff = s1.pointsFor - s1.pointsAgainst;
    }
    if (s2) {
      s2.played += 1;
      s2.pointsFor += sc2;
      s2.pointsAgainst += sc1;
      s2.diff = s2.pointsFor - s2.pointsAgainst;
    }

    if (!m.winner_id && sc1 === sc2) {
      if (s1) {
        s1.draws += 1;
        s1.points += rules.drawPoints;
      }
      if (s2) {
        s2.draws += 1;
        s2.points += rules.drawPoints;
      }
    } else if (m.winner_id === m.p1_id) {
      if (s1) {
        s1.wins += 1;
        s1.points += rules.winPoints;
      }
      if (s2) {
        s2.losses += 1;
      }
    } else if (m.winner_id === m.p2_id) {
      if (s2) {
        s2.wins += 1;
        s2.points += rules.winPoints;
      }
      if (s1) {
        s1.losses += 1;
      }
    }
  }

  const sortedMap = new Map<string, TeamStanding[]>();
  for (const gName of [...groups.keys()].sort()) {
    const rows = [...groups.get(gName)!.values()].sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.diff !== a.diff) return b.diff - a.diff;
      if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor;
      if (b.wins !== a.wins) return b.wins - a.wins;
      return a.participant.seed - b.participant.seed;
    });
    sortedMap.set(gName, rows);
  }
  return sortedMap;
}

/**
 * Computes real-time overall standings across Groups, Upper/Lower Brackets, and Grand Final.
 */
export function computeStandings(
  participants: Participant[],
  matches: Match[],
  tournamentStatus: TournamentStatus,
  rules: TournamentRules = DEFAULT_RULES,
): TeamStanding[] {
  const statsMap = new Map<string, TeamStanding>();
  const initialState: TeamStandingState = tournamentStatus === 'OPEN' ? 'WAITING' : 'ACTIVE';

  for (const participant of participants) {
    statsMap.set(participant.id, createEmptyStanding(participant, initialState, matches.length > 0));
  }

  let championId: string | null = null;
  if (tournamentStatus === 'FINISHED' && matches.length > 0) {
    const grandFinal = matches.find((m) => m.stage === 'GRAND_FINAL' && m.winner_id);
    if (grandFinal?.winner_id) {
      championId = grandFinal.winner_id;
    } else {
      const upperMatches = matches.filter((m) => m.stage === 'UPPER');
      if (upperMatches.length > 0) {
        const finalUpper = upperMatches.reduce(
          (best, m) => (m.stage_round > best.stage_round ? m : best),
          upperMatches[0],
        );
        if (finalUpper.winner_id) {
          championId = finalUpper.winner_id;
        }
      }
    }
  }

  // Track which teams qualified for playoffs if playoffs have started
  const playoffMatches = matches.filter((m) => m.stage !== 'GROUP');
  const playoffParticipants = new Set<string>();
  for (const pm of playoffMatches) {
    if (pm.p1_id) playoffParticipants.add(pm.p1_id);
    if (pm.p2_id) playoffParticipants.add(pm.p2_id);
  }

  for (const match of matches) {
    if (match.stage === 'GROUP' && match.group_name) {
      if (match.p1_id && statsMap.has(match.p1_id)) {
        statsMap.get(match.p1_id)!.groupName = match.group_name;
      }
      if (match.p2_id && statsMap.has(match.p2_id)) {
        statsMap.get(match.p2_id)!.groupName = match.group_name;
      }
    }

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
      }
      if (s2) {
        s2.played += 1;
        s2.pointsFor += sc2;
        s2.pointsAgainst += sc1;
        s2.diff = s2.pointsFor - s2.pointsAgainst;
      }

      if (!match.winner_id && sc1 === sc2) {
        if (s1) {
          s1.draws += 1;
          s1.points += rules.drawPoints;
        }
        if (s2) {
          s2.draws += 1;
          s2.points += rules.drawPoints;
        }
      } else {
        const winnerStats = match.winner_id === match.p1_id ? s1 : s2;
        const loserStats = match.winner_id === match.p1_id ? s2 : s1;

        if (winnerStats) {
          winnerStats.wins += 1;
          winnerStats.points += rules.winPoints;
        }
        if (loserStats) {
          loserStats.losses += 1;
          // In Double Elimination, losing in UPPER with a Lower Bracket drop does NOT eliminate
          if (match.stage !== 'GROUP' && !match.loser_next_match_id) {
            loserStats.state = 'ELIMINATED';
          }
        }
      }
    }
  }

  // Teams eliminated during Group Stage once Playoffs begin
  if (playoffMatches.length > 0) {
    for (const [id, st] of statsMap.entries()) {
      if (!playoffParticipants.has(id)) {
        st.state = 'ELIMINATED';
      }
    }
  }

  // Pure Round Robin champion when FINISHED
  if (!championId && tournamentStatus === 'FINISHED' && matches.length > 0) {
    const ranked = sortStandings([...statsMap.values()]);
    if (ranked[0]) {
      championId = ranked[0].participant.id;
    }
  }

  if (championId && statsMap.has(championId)) {
    statsMap.get(championId)!.state = 'CHAMPION';
  }

  return sortStandings([...statsMap.values()]);
}
