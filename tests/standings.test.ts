import { describe, expect, it } from 'vitest';
import { computeGroupStandings, computeStandings } from '../src/shared/standings';
import type { Match, Participant } from '../src/shared/types';

const participants: Participant[] = [
  { id: 'p1', tournament_id: 't1', name: 'Alpha', seed: 1, logo_key: null, moderation_status: 'APPROVED', created_at: 1 },
  { id: 'p2', tournament_id: 't1', name: 'Beta', seed: 2, logo_key: null, moderation_status: 'APPROVED', created_at: 2 },
  { id: 'p3', tournament_id: 't1', name: 'Gamma', seed: 3, logo_key: null, moderation_status: 'APPROVED', created_at: 3 },
  { id: 'p4', tournament_id: 't1', name: 'Delta', seed: 4, logo_key: null, moderation_status: 'APPROVED', created_at: 4 },
];

describe('computeStandings & Group Standings', () => {
  it('marks all teams WAITING when tournament is OPEN', () => {
    const rows = computeStandings(participants, [], 'OPEN');
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.state === 'WAITING' && r.played === 0)).toBe(true);
  });

  it('keeps Upper Bracket loser ACTIVE when loser_next_match_id exists', () => {
    const matches: Match[] = [
      {
        id: 'ub1',
        tournament_id: 't1',
        round: 101,
        match_number: 1,
        stage: 'UPPER',
        stage_round: 1,
        group_name: null,
        status: 'FINISHED',
        p1_id: 'p1',
        p2_id: 'p4',
        score1: 2,
        score2: 0,
        winner_id: 'p1',
        next_match_id: 'ub2',
        next_match_slot: 1,
        loser_next_match_id: 'lb1',
        loser_next_match_slot: 1,
        is_walkover: 0,
        evidence_key: null,
        updated_at: 10,
      },
    ];

    const rows = computeStandings(participants, matches, 'IN_PROGRESS');
    const delta = rows.find((r) => r.participant.id === 'p4')!;
    expect(delta.losses).toBe(1);
    expect(delta.state).toBe('ACTIVE');
  });

  it('computes group points including draws', () => {
    const groupMatches: Match[] = [
      {
        id: 'g1',
        tournament_id: 't1',
        round: 1,
        match_number: 1,
        stage: 'GROUP',
        stage_round: 1,
        group_name: 'A',
        status: 'FINISHED',
        p1_id: 'p1',
        p2_id: 'p2',
        score1: 1,
        score2: 1,
        winner_id: null,
        next_match_id: null,
        next_match_slot: null,
        loser_next_match_id: null,
        loser_next_match_slot: null,
        is_walkover: 0,
        evidence_key: null,
        updated_at: 10,
      },
    ];

    const groups = computeGroupStandings(participants.slice(0, 2), groupMatches, {
      bestOf: 1,
      finalBestOf: 1,
      allowDraws: true,
      winPoints: 3,
      drawPoints: 1,
      groupCount: 1,
    });
    const tableA = groups.get('A')!;
    expect(tableA[0].draws).toBe(1);
    expect(tableA[0].points).toBe(1);
  });
});
