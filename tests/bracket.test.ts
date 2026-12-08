import { describe, expect, it } from 'vitest';
import {
  buildSeedOrder,
  generateSingleEliminationBracket,
  nextPowerOf2,
  resolveMatchResult,
} from '../src/worker/bracket';
import type { Match } from '../src/shared/types';

function makeParticipants(count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    id: `p${idx + 1}`,
    seed: idx + 1,
  }));
}

function deterministicId(round: number, matchNumber: number) {
  return `r${round}-m${matchNumber}`;
}

describe('Single Elimination Bracket Engine', () => {
  it('computes powers of 2 and standard seed order', () => {
    expect(nextPowerOf2(3)).toBe(4);
    expect(nextPowerOf2(6)).toBe(8);
    expect(nextPowerOf2(8)).toBe(8);
    expect(buildSeedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(buildSeedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it('throws when fewer than 2 participants are provided', () => {
    expect(() => generateSingleEliminationBracket('t1', makeParticipants(1))).toThrow();
  });

  it.each([3, 4, 6, 8])('generates valid DAG with exact match counts for %i teams', (count) => {
    const matches = generateSingleEliminationBracket(
      't1',
      makeParticipants(count),
      1000,
      deterministicId,
    );
    const bracketSize = nextPowerOf2(count);
    const totalRounds = Math.log2(bracketSize);

    expect(matches).toHaveLength(bracketSize - 1);

    const finals = matches.filter((m) => m.round === totalRounds);
    expect(finals).toHaveLength(1);
    expect(finals[0].next_match_id).toBeNull();

    // Every non-final match must point to a valid match in round + 1
    const matchById = new Map(matches.map((m) => [m.id, m]));
    for (const match of matches) {
      if (match.round < totalRounds) {
        expect(match.next_match_id).toBeTruthy();
        const target = matchById.get(match.next_match_id!);
        expect(target).toBeDefined();
        expect(target!.round).toBe(match.round + 1);
      }
    }

    // All round 1 BYEs must pre-advance their winner to round 2
    const round1Byes = matches.filter((m) => m.round === 1 && m.status === 'BYE');
    expect(round1Byes).toHaveLength(bracketSize - count);

    for (const bye of round1Byes) {
      expect(bye.winner_id).toBeTruthy();
      const target = matchById.get(bye.next_match_id!)!;
      const slotValue = bye.next_match_slot === 1 ? target.p1_id : target.p2_id;
      expect(slotValue).toBe(bye.winner_id);
    }

    // Ordering for FK safety: finals appear before earlier rounds
    expect(matches[0].round).toBe(totalRounds);
    expect(matches[matches.length - 1].round).toBe(1);
  });

  it('gives top seeds the byes in a 6-team tournament', () => {
    const matches = generateSingleEliminationBracket(
      't6',
      makeParticipants(6),
      1000,
      deterministicId,
    );
    const byes = matches.filter((m) => m.status === 'BYE').map((m) => m.winner_id);
    expect(byes.sort()).toEqual(['p1', 'p2']);
  });
});

describe('resolveMatchResult (atomic & idempotent transitions)', () => {
  const pendingMatch: Match = {
    id: 'r1-m1',
    tournament_id: 't1',
    round: 1,
    match_number: 1,
    status: 'PENDING',
    p1_id: 'p1',
    p2_id: 'p2',
    score1: null,
    score2: null,
    winner_id: null,
    next_match_id: 'r2-m1',
    next_match_slot: 1,
    updated_at: 1000,
  };

  it('resolves valid score and chooses correct winner', () => {
    expect(resolveMatchResult(pendingMatch, 2, 1)).toEqual({ kind: 'update', winnerId: 'p1' });
    expect(resolveMatchResult(pendingMatch, 0, 3)).toEqual({ kind: 'update', winnerId: 'p2' });
  });

  it('rejects ties, negative numbers, and non-integers', () => {
    expect(resolveMatchResult(pendingMatch, 1, 1).kind).toBe('invalid');
    expect(resolveMatchResult(pendingMatch, -1, 2).kind).toBe('invalid');
    expect(resolveMatchResult(pendingMatch, 1.5, 0).kind).toBe('invalid');
  });

  it('treats re-sending the exact same score on a FINISHED match as idempotent', () => {
    const finished: Match = {
      ...pendingMatch,
      status: 'FINISHED',
      score1: 2,
      score2: 1,
      winner_id: 'p1',
    };
    expect(resolveMatchResult(finished, 2, 1)).toEqual({ kind: 'idempotent', winnerId: 'p1' });
  });

  it('returns conflict when re-sending a different score on a FINISHED match', () => {
    const finished: Match = {
      ...pendingMatch,
      status: 'FINISHED',
      score1: 2,
      score2: 1,
      winner_id: 'p1',
    };
    expect(resolveMatchResult(finished, 1, 2).kind).toBe('conflict');
  });
});
