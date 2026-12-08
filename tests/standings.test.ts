import { describe, expect, it } from 'vitest';
import { computeStandings } from '../src/shared/standings';
import type { Match, Participant } from '../src/shared/types';

const participants: Participant[] = [
  { id: 'p1', tournament_id: 't1', name: 'Alpha', seed: 1, logo_key: null, moderation_status: 'APPROVED', created_at: 1 },
  { id: 'p2', tournament_id: 't1', name: 'Beta', seed: 2, logo_key: null, moderation_status: 'APPROVED', created_at: 2 },
  { id: 'p3', tournament_id: 't1', name: 'Gamma', seed: 3, logo_key: null, moderation_status: 'APPROVED', created_at: 3 },
  { id: 'p4', tournament_id: 't1', name: 'Delta', seed: 4, logo_key: null, moderation_status: 'APPROVED', created_at: 4 },
];

describe('computeStandings', () => {
  it('marks all teams WAITING when tournament is OPEN', () => {
    const rows = computeStandings(participants, [], 'OPEN');
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.state === 'WAITING' && r.played === 0)).toBe(true);
    expect(rows.map((r) => r.participant.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
  });

  it('tracks ACTIVE, ELIMINATED, and CHAMPION with exact stats', () => {
    const matches: Match[] = [
      {
        id: 'm1',
        tournament_id: 't1',
        round: 1,
        match_number: 1,
        status: 'FINISHED',
        p1_id: 'p1',
        p2_id: 'p4',
        score1: 2,
        score2: 0,
        winner_id: 'p1',
        next_match_id: 'm3',
        next_match_slot: 1,
        updated_at: 10,
      },
      {
        id: 'm2',
        tournament_id: 't1',
        round: 1,
        match_number: 2,
        status: 'FINISHED',
        p1_id: 'p2',
        p2_id: 'p3',
        score1: 1,
        score2: 2,
        winner_id: 'p3',
        next_match_id: 'm3',
        next_match_slot: 2,
        updated_at: 11,
      },
      {
        id: 'm3',
        tournament_id: 't1',
        round: 2,
        match_number: 1,
        status: 'FINISHED',
        p1_id: 'p1',
        p2_id: 'p3',
        score1: 3,
        score2: 1,
        winner_id: 'p1',
        next_match_id: null,
        next_match_slot: null,
        updated_at: 12,
      },
    ];

    const rows = computeStandings(participants, matches, 'FINISHED');
    expect(rows[0].participant.id).toBe('p1');
    expect(rows[0].state).toBe('CHAMPION');
    expect(rows[0].wins).toBe(2);
    expect(rows[0].losses).toBe(0);
    expect(rows[0].pointsFor).toBe(5);
    expect(rows[0].pointsAgainst).toBe(1);
    expect(rows[0].diff).toBe(4);

    const gamma = rows.find((r) => r.participant.id === 'p3')!;
    expect(gamma.state).toBe('ELIMINATED');
    expect(gamma.wins).toBe(1);
    expect(gamma.losses).toBe(1);
    expect(gamma.highestRound).toBe(2);
  });
});
