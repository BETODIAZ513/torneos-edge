import { describe, expect, it } from 'vitest';
import { computeGroupStandings } from '../src/shared/standings';
import type { Match, MatchStage, Participant } from '../src/shared/types';
import {
  buildSeedOrder,
  generateDoubleEliminationBracket,
  generateGroupPlayoffsBracket,
  generateRoundRobinStage,
  generateSingleEliminationBracket,
  nextPowerOf2,
  resolveMatchResult,
} from '../src/worker/bracket';

function makeParticipants(count: number): Participant[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `p${idx + 1}`,
    tournament_id: 't1',
    name: `Equipo ${idx + 1}`,
    seed: idx + 1,
    logo_key: null,
    moderation_status: 'APPROVED',
    created_at: 1000 + idx,
  }));
}

function deterministicId(stage: MatchStage, stageRound: number, matchNumber: number) {
  return `${stage.toLowerCase()}-r${stageRound}-m${matchNumber}`;
}

function simulateBracketToEnd(matches: Match[]) {
  const byId = new Map(matches.map((m) => [m.id, { ...m }]));
  let safety = 0;

  while (safety++ < 100) {
    const ready = [...byId.values()].filter(
      (m) => m.status === 'PENDING' && m.p1_id && m.p2_id,
    );
    if (ready.length === 0) break;

    for (const m of ready) {
      const res = resolveMatchResult(m, 2, 1);
      if (res.kind !== 'update') throw new Error('Unexpected score resolution: ' + res.kind);
      m.status = 'FINISHED';
      m.score1 = res.score1;
      m.score2 = res.score2;
      m.winner_id = res.winnerId;

      if (m.next_match_id && m.next_match_slot && res.winnerId) {
        const next = byId.get(m.next_match_id)!;
        if (m.next_match_slot === 1) next.p1_id = res.winnerId;
        else next.p2_id = res.winnerId;
      }
      if (m.loser_next_match_id && m.loser_next_match_slot && res.loserId) {
        const drop = byId.get(m.loser_next_match_id)!;
        if (m.loser_next_match_slot === 1) drop.p1_id = res.loserId;
        else drop.p2_id = res.loserId;
      }
    }
  }

  return [...byId.values()];
}

describe('Single Elimination Bracket Engine', () => {
  it('computes powers of 2 and standard seed order', () => {
    expect(nextPowerOf2(3)).toBe(4);
    expect(nextPowerOf2(6)).toBe(8);
    expect(buildSeedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(buildSeedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it.each([3, 4, 6, 8])('generates valid DAG for %i teams', (count) => {
    const matches = generateSingleEliminationBracket(
      't1',
      makeParticipants(count),
      1000,
      deterministicId,
    );
    const bracketSize = nextPowerOf2(count);
    expect(matches).toHaveLength(bracketSize - 1);

    const finals = matches.filter((m) => !m.next_match_id);
    expect(finals).toHaveLength(1);

    const simulated = simulateBracketToEnd(matches);
    expect(simulated.some((m) => m.status === 'PENDING')).toBe(false);
    expect(simulated.find((m) => !m.next_match_id)?.winner_id).toBeTruthy();
  });
});

describe('Double Elimination Bracket Engine (Upper / Lower / Grand Final)', () => {
  it.each([4, 5, 6, 7, 8])(
    'simulates %i teams cleanly to a single Grand Final champion with zero deadlocks',
    (count) => {
      const matches = generateDoubleEliminationBracket(
        't-de',
        makeParticipants(count),
        1000,
        deterministicId,
      );

      // Verify FK-safe order: every next_match_id and loser_next_match_id appears BEFORE its feeder
      const indexById = new Map(matches.map((m, idx) => [m.id, idx]));
      for (let idx = 0; idx < matches.length; idx++) {
        const m = matches[idx];
        if (m.next_match_id) {
          expect(indexById.get(m.next_match_id)!).toBeLessThan(idx);
        }
        if (m.loser_next_match_id) {
          expect(indexById.get(m.loser_next_match_id)!).toBeLessThan(idx);
        }
      }

      const simulated = simulateBracketToEnd(matches);
      expect(simulated.some((m) => m.status === 'PENDING')).toBe(false);

      const nonByeCount = simulated.filter((m) => m.status === 'FINISHED').length;
      expect(nonByeCount).toBe(2 * count - 2);

      const gf = simulated.find((m) => m.stage === 'GRAND_FINAL')!;
      expect(gf.status).toBe('FINISHED');
      expect(gf.winner_id).toBeTruthy();
    },
  );
});

describe('Round Robin & Group -> Playoffs (Dota 2 / Fútbol)', () => {
  it.each([
    [4, 1 as const, 6],
    [6, 2 as const, 6],
    [7, 2 as const, 9],
  ])('generates round robin for %i teams in %i group(s)', (count, groupCount, expectedMatches) => {
    const matches = generateRoundRobinStage(
      't-rr',
      makeParticipants(count),
      groupCount,
      1000,
      deterministicId,
    );
    expect(matches).toHaveLength(expectedMatches);

    // Unique (round, match_number)
    const keys = new Set(matches.map((m) => `${m.round}-${m.match_number}`));
    expect(keys.size).toBe(matches.length);
  });

  it('simulates full 6-team Dota 2 Group Stage -> Upper & Lower Bracket to Champion', () => {
    const participants = makeParticipants(6);
    const groupMatches = generateRoundRobinStage('t-dota', participants, 2, 1000, deterministicId);
    const finishedGroups = simulateBracketToEnd(groupMatches);
    const groupStandings = computeGroupStandings(participants, finishedGroups);

    expect(groupStandings.get('A')).toHaveLength(3);
    expect(groupStandings.get('B')).toHaveLength(3);

    const playoffs = generateGroupPlayoffsBracket(
      't-dota',
      'GROUPS_DOUBLE_ELIM',
      groupStandings,
      2000,
      deterministicId,
    );

    expect(playoffs.some((m) => m.stage === 'UPPER')).toBe(true);
    expect(playoffs.some((m) => m.stage === 'LOWER')).toBe(true);
    expect(playoffs.some((m) => m.stage === 'GRAND_FINAL')).toBe(true);

    const finishedPlayoffs = simulateBracketToEnd(playoffs);
    expect(finishedPlayoffs.some((m) => m.status === 'PENDING')).toBe(false);
    expect(finishedPlayoffs.find((m) => m.stage === 'GRAND_FINAL')?.winner_id).toBeTruthy();
  });
});

describe('resolveMatchResult (idempotency, draws, walkovers)', () => {
  const groupMatch: Match = {
    id: 'g-1',
    tournament_id: 't1',
    round: 1,
    match_number: 1,
    stage: 'GROUP',
    stage_round: 1,
    group_name: 'A',
    status: 'PENDING',
    p1_id: 'p1',
    p2_id: 'p2',
    score1: null,
    score2: null,
    winner_id: null,
    next_match_id: null,
    next_match_slot: null,
    loser_next_match_id: null,
    loser_next_match_slot: null,
    is_walkover: 0,
    evidence_key: null,
    updated_at: 1000,
  };

  it('allows draws only in GROUP stage when allowDraws=true', () => {
    expect(resolveMatchResult(groupMatch, 1, 1, { allowDraws: false }).kind).toBe('invalid');
    const drawRes = resolveMatchResult(groupMatch, 1, 1, { allowDraws: true });
    expect(drawRes).toEqual({
      kind: 'update',
      winnerId: null,
      loserId: null,
      score1: 1,
      score2: 1,
      isWalkover: 0,
    });
  });

  it('supports walkover resolution and idempotent replay', () => {
    const wo = resolveMatchResult(groupMatch, 0, 0, { walkover: 2 });
    expect(wo).toEqual({
      kind: 'update',
      winnerId: 'p2',
      loserId: 'p1',
      score1: 0,
      score2: 1,
      isWalkover: 1,
    });

    const finished: Match = {
      ...groupMatch,
      status: 'FINISHED',
      score1: 0,
      score2: 1,
      winner_id: 'p2',
      is_walkover: 1,
    };
    expect(resolveMatchResult(finished, 0, 1).kind).toBe('idempotent');
    expect(resolveMatchResult(finished, 2, 0).kind).toBe('conflict');
  });
});
