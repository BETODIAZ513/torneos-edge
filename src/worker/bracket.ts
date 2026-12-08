import type { Match, MatchStage, Participant, TeamStanding } from '../shared/types';

export function nextPowerOf2(n: number): number {
  let size = 2;
  while (size < n) size *= 2;
  return size;
}

export function buildSeedOrder(bracketSize: number): number[] {
  let order = [1, 2];
  while (order.length < bracketSize) {
    const nextSum = order.length * 2 + 1;
    const expanded: number[] = [];
    for (const seed of order) {
      expanded.push(seed, nextSum - seed);
    }
    order = expanded;
  }
  return order;
}

function bandedRound(stage: MatchStage, stageRound: number): number {
  if (stage === 'GROUP') return stageRound;
  if (stage === 'UPPER') return 100 + stageRound;
  if (stage === 'LOWER') return 200 + stageRound;
  return 300 + stageRound;
}

function makeEmptyMatch(
  tournamentId: string,
  stage: MatchStage,
  stageRound: number,
  matchNumber: number,
  now: number,
  id: string,
  groupName: string | null = null,
): Match {
  return {
    id,
    tournament_id: tournamentId,
    round: bandedRound(stage, stageRound),
    match_number: matchNumber,
    stage,
    stage_round: stageRound,
    group_name: groupName,
    status: 'PENDING',
    p1_id: null,
    p2_id: null,
    score1: null,
    score2: null,
    winner_id: null,
    next_match_id: null,
    next_match_slot: null,
    loser_next_match_id: null,
    loser_next_match_slot: null,
    is_walkover: 0,
    evidence_key: null,
    updated_at: now,
  };
}

/**
 * Generates a single-elimination directed acyclic bracket with automatic Round 1 BYEs.
 */
export function generateSingleEliminationBracket(
  tournamentId: string,
  participants: Pick<Participant, 'id' | 'seed'>[],
  now = Date.now(),
  makeId: (stage: MatchStage, stageRound: number, matchNumber: number) => string = () =>
    crypto.randomUUID(),
): Match[] {
  if (participants.length < 2) {
    throw new Error('Se necesitan al menos 2 participantes para generar la llave.');
  }

  const ordered = [...participants].sort((a, b) => a.seed - b.seed);
  const bracketSize = nextPowerOf2(ordered.length);
  const totalRounds = Math.log2(bracketSize);
  const seedSlots = buildSeedOrder(bracketSize);

  const byRound = new Map<number, Match[]>();

  for (let round = 1; round <= totalRounds; round++) {
    const matchCount = bracketSize / Math.pow(2, round);
    const roundMatches: Match[] = [];
    for (let i = 1; i <= matchCount; i++) {
      roundMatches.push(
        makeEmptyMatch(tournamentId, 'UPPER', round, i, now, makeId('UPPER', round, i)),
      );
    }
    byRound.set(round, roundMatches);
  }

  for (let round = 1; round < totalRounds; round++) {
    const current = byRound.get(round)!;
    const next = byRound.get(round + 1)!;
    for (let idx = 0; idx < current.length; idx++) {
      const target = next[Math.floor(idx / 2)];
      current[idx].next_match_id = target.id;
      current[idx].next_match_slot = idx % 2 === 0 ? 1 : 2;
    }
  }

  const round1 = byRound.get(1)!;
  for (let idx = 0; idx < round1.length; idx++) {
    const match = round1[idx];
    const seed1 = seedSlots[idx * 2];
    const seed2 = seedSlots[idx * 2 + 1];
    match.p1_id = ordered[seed1 - 1]?.id ?? null;
    match.p2_id = ordered[seed2 - 1]?.id ?? null;

    if (match.p1_id && !match.p2_id) {
      match.status = 'BYE';
      match.winner_id = match.p1_id;
    } else if (!match.p1_id && match.p2_id) {
      match.status = 'BYE';
      match.winner_id = match.p2_id;
    }

    if (match.status === 'BYE' && match.winner_id && match.next_match_id) {
      const nextMatch = byRound.get(2)!.find((m) => m.id === match.next_match_id)!;
      if (match.next_match_slot === 1) {
        nextMatch.p1_id = match.winner_id;
      } else {
        nextMatch.p2_id = match.winner_id;
      }
    }
  }

  const allMatches: Match[] = [];
  for (let round = totalRounds; round >= 1; round--) {
    allMatches.push(...byRound.get(round)!);
  }
  return allMatches;
}

/**
 * Generates a complete Double Elimination bracket (Upper Bracket + Lower Bracket + Grand Final)
 * with automatic BYE propagation and Lower Bracket short-circuiting.
 */
export function generateDoubleEliminationBracket(
  tournamentId: string,
  participants: Pick<Participant, 'id' | 'seed'>[],
  now = Date.now(),
  makeId: (stage: MatchStage, stageRound: number, matchNumber: number) => string = () =>
    crypto.randomUUID(),
): Match[] {
  if (participants.length < 4) {
    throw new Error('Se necesitan al menos 4 participantes para Doble Eliminación.');
  }

  const ordered = [...participants].sort((a, b) => a.seed - b.seed);
  const bracketSize = nextPowerOf2(ordered.length);
  const k = Math.log2(bracketSize); // Upper rounds (k >= 2)
  const lbRoundsCount = 2 * (k - 1);
  const seedSlots = buildSeedOrder(bracketSize);

  const upperRounds = new Map<number, Match[]>();
  const lowerRounds = new Map<number, Match[]>();

  // 1. Build Upper Bracket rounds
  for (let r = 1; r <= k; r++) {
    const count = bracketSize / Math.pow(2, r);
    const list: Match[] = [];
    for (let i = 1; i <= count; i++) {
      list.push(makeEmptyMatch(tournamentId, 'UPPER', r, i, now, makeId('UPPER', r, i)));
    }
    upperRounds.set(r, list);
  }

  // 2. Build Lower Bracket rounds
  for (let m = 1; m <= k - 1; m++) {
    const count = bracketSize / Math.pow(2, m + 1);
    const oddRound = 2 * m - 1;
    const evenRound = 2 * m;
    const oddList: Match[] = [];
    const evenList: Match[] = [];
    for (let i = 1; i <= count; i++) {
      oddList.push(
        makeEmptyMatch(tournamentId, 'LOWER', oddRound, i, now, makeId('LOWER', oddRound, i)),
      );
      evenList.push(
        makeEmptyMatch(tournamentId, 'LOWER', evenRound, i, now, makeId('LOWER', evenRound, i)),
      );
    }
    lowerRounds.set(oddRound, oddList);
    lowerRounds.set(evenRound, evenList);
  }

  // 3. Build Grand Final
  const grandFinal = makeEmptyMatch(
    tournamentId,
    'GRAND_FINAL',
    1,
    1,
    now,
    makeId('GRAND_FINAL', 1, 1),
  );

  // 4. Wire Upper Bracket winners & losers
  for (let r = 1; r < k; r++) {
    const curr = upperRounds.get(r)!;
    const next = upperRounds.get(r + 1)!;
    for (let idx = 0; idx < curr.length; idx++) {
      curr[idx].next_match_id = next[Math.floor(idx / 2)].id;
      curr[idx].next_match_slot = idx % 2 === 0 ? 1 : 2;
    }
  }
  const upperFinal = upperRounds.get(k)![0];
  upperFinal.next_match_id = grandFinal.id;
  upperFinal.next_match_slot = 1;

  // UB R1 losers -> LB R1
  const ubR1 = upperRounds.get(1)!;
  const lbR1 = lowerRounds.get(1)!;
  for (let idx = 0; idx < ubR1.length; idx++) {
    ubR1[idx].loser_next_match_id = lbR1[Math.floor(idx / 2)].id;
    ubR1[idx].loser_next_match_slot = idx % 2 === 0 ? 1 : 2;
  }

  // UB R(m+1) losers -> LB R(2m) slot 2 (reversed index to prevent rematches)
  for (let m = 1; m <= k - 1; m++) {
    const ubRound = upperRounds.get(m + 1)!;
    const lbEven = lowerRounds.get(2 * m)!;
    const count = lbEven.length;
    for (let j = 0; j < count; j++) {
      const targetIdx = count - 1 - j;
      ubRound[j].loser_next_match_id = lbEven[targetIdx].id;
      ubRound[j].loser_next_match_slot = 2;
    }
  }

  // 5. Wire Lower Bracket winners
  for (let m = 1; m <= k - 1; m++) {
    const oddList = lowerRounds.get(2 * m - 1)!;
    const evenList = lowerRounds.get(2 * m)!;
    for (let j = 0; j < oddList.length; j++) {
      oddList[j].next_match_id = evenList[j].id;
      oddList[j].next_match_slot = 1;
    }
    if (m < k - 1) {
      const nextOdd = lowerRounds.get(2 * m + 1)!;
      for (let j = 0; j < evenList.length; j++) {
        evenList[j].next_match_id = nextOdd[Math.floor(j / 2)].id;
        evenList[j].next_match_slot = j % 2 === 0 ? 1 : 2;
      }
    }
  }
  const lowerFinal = lowerRounds.get(lbRoundsCount)![0];
  lowerFinal.next_match_id = grandFinal.id;
  lowerFinal.next_match_slot = 2;

  // 6. Seed UB R1 & propagate R1 BYEs
  for (let idx = 0; idx < ubR1.length; idx++) {
    const match = ubR1[idx];
    const seed1 = seedSlots[idx * 2];
    const seed2 = seedSlots[idx * 2 + 1];
    match.p1_id = ordered[seed1 - 1]?.id ?? null;
    match.p2_id = ordered[seed2 - 1]?.id ?? null;

    if (match.p1_id && !match.p2_id) {
      match.status = 'BYE';
      match.winner_id = match.p1_id;
    } else if (!match.p1_id && match.p2_id) {
      match.status = 'BYE';
      match.winner_id = match.p2_id;
    }

    if (match.status === 'BYE' && match.winner_id) {
      match.loser_next_match_id = null;
      match.loser_next_match_slot = null;
      const nextMatch = upperRounds.get(2)!.find((m) => m.id === match.next_match_id)!;
      if (match.next_match_slot === 1) nextMatch.p1_id = match.winner_id;
      else nextMatch.p2_id = match.winner_id;
    }
  }

  // 7. Short-circuit Lower Bracket nodes that have 0 or 1 active incoming feeder
  const allUpperMatches = [...upperRounds.values()].flat();
  const allLowerMatches = [...lowerRounds.values()].flat();

  for (let lr = 1; lr <= lbRoundsCount; lr++) {
    const lbList = lowerRounds.get(lr)!;
    for (const lbMatch of lbList) {
      const incomingUpper = allUpperMatches.filter(
        (u) => u.status !== 'BYE' && u.loser_next_match_id === lbMatch.id,
      );
      const incomingLower = allLowerMatches.filter(
        (l) => l.status !== 'BYE' && l.next_match_id === lbMatch.id,
      );
      const totalFeeders = incomingUpper.length + incomingLower.length;

      if (totalFeeders === 0) {
        lbMatch.status = 'BYE';
        lbMatch.next_match_id = null;
        lbMatch.next_match_slot = null;
      } else if (totalFeeders === 1) {
        lbMatch.status = 'BYE';
        const targetId = lbMatch.next_match_id;
        const targetSlot = lbMatch.next_match_slot;
        for (const u of incomingUpper) {
          u.loser_next_match_id = targetId;
          u.loser_next_match_slot = targetSlot;
        }
        for (const l of incomingLower) {
          l.next_match_id = targetId;
          l.next_match_slot = targetSlot;
        }
        lbMatch.next_match_id = null;
        lbMatch.next_match_slot = null;
      }
    }
  }

  // Return in FK-safe reverse topological order: GRAND_FINAL -> LOWER desc -> UPPER desc
  const result: Match[] = [grandFinal];
  for (let lr = lbRoundsCount; lr >= 1; lr--) {
    result.push(...lowerRounds.get(lr)!);
  }
  for (let ur = k; ur >= 1; ur--) {
    result.push(...upperRounds.get(ur)!);
  }
  return result;
}

/**
 * Generates Round Robin matches (1 or 2 balanced serpentine groups) using the Circle Method.
 */
export function generateRoundRobinStage(
  tournamentId: string,
  participants: Pick<Participant, 'id' | 'seed'>[],
  groupCount: 1 | 2 = 1,
  now = Date.now(),
  makeId: (stage: MatchStage, stageRound: number, matchNumber: number) => string = () =>
    crypto.randomUUID(),
): Match[] {
  if (participants.length < 2) {
    throw new Error('Se necesitan al menos 2 participantes para generar los grupos.');
  }

  const ordered = [...participants].sort((a, b) => a.seed - b.seed);
  const effectiveGroups = groupCount === 2 && ordered.length >= 6 ? 2 : 1;

  const groups = new Map<string, (string | null)[]>();
  if (effectiveGroups === 1) {
    groups.set(
      'A',
      ordered.map((p) => p.id),
    );
  } else {
    const groupA: string[] = [];
    const groupB: string[] = [];
    // Balanced serpentine seeding: 1->A, 2->B, 3->B, 4->A, 5->A, 6->B...
    ordered.forEach((p, idx) => {
      const cycle = idx % 4;
      if (cycle === 0 || cycle === 3) groupA.push(p.id);
      else groupB.push(p.id);
    });
    groups.set('A', groupA);
    groups.set('B', groupB);
  }

  const perRoundMatches = new Map<number, Match[]>();

  for (const [groupName, teamIds] of groups.entries()) {
    const list = [...teamIds];
    if (list.length % 2 === 1) list.push(null); // bye placeholder for odd group size
    const n = list.length;
    const numRounds = n - 1;

    for (let r = 1; r <= numRounds; r++) {
      const bucket = perRoundMatches.get(r) ?? [];
      for (let i = 0; i < n / 2; i++) {
        const p1 = list[i];
        const p2 = list[n - 1 - i];
        if (!p1 || !p2) continue;
        const matchNumber = bucket.length + 1;
        const m = makeEmptyMatch(
          tournamentId,
          'GROUP',
          r,
          matchNumber,
          now,
          makeId('GROUP', r, matchNumber),
          groupName,
        );
        m.p1_id = r % 2 === 0 && i === 0 ? p2 : p1;
        m.p2_id = r % 2 === 0 && i === 0 ? p1 : p2;
        bucket.push(m);
      }
      perRoundMatches.set(r, bucket);

      // Rotate all elements except index 0
      const last = list.pop()!;
      list.splice(1, 0, last);
    }
  }

  const allMatches: Match[] = [];
  for (const r of [...perRoundMatches.keys()].sort((a, b) => a - b)) {
    allMatches.push(...perRoundMatches.get(r)!);
  }
  return allMatches;
}

/**
 * Generates Playoffs from finished Group Standings:
 * - GROUPS_SINGLE_ELIM: Top 4 cross-seeded into Single Elimination.
 * - GROUPS_DOUBLE_ELIM: Classic Dota 2 style (2 groups of 3+ -> top 2 to UB, 3rd to LB; else top 4 into Double Elim).
 */
export function generateGroupPlayoffsBracket(
  tournamentId: string,
  format: 'GROUPS_SINGLE_ELIM' | 'GROUPS_DOUBLE_ELIM',
  groupStandings: Map<string, TeamStanding[]>,
  now = Date.now(),
  makeId: (stage: MatchStage, stageRound: number, matchNumber: number) => string = () =>
    crypto.randomUUID(),
): Match[] {
  const groupA = groupStandings.get('A') ?? [];
  const groupB = groupStandings.get('B') ?? [];

  if (format === 'GROUPS_SINGLE_ELIM') {
    const qualifiers: Pick<Participant, 'id' | 'seed'>[] = [];
    if (groupB.length >= 2 && groupA.length >= 2) {
      // Cross-seed: A1 vs B2, B1 vs A2
      qualifiers.push(
        { id: groupA[0].participant.id, seed: 1 },
        { id: groupB[0].participant.id, seed: 2 },
        { id: groupA[1].participant.id, seed: 3 },
        { id: groupB[1].participant.id, seed: 4 },
      );
    } else {
      const combined = [...groupA, ...groupB].slice(0, 4);
      combined.forEach((s, idx) => qualifiers.push({ id: s.participant.id, seed: idx + 1 }));
    }
    return generateSingleEliminationBracket(tournamentId, qualifiers, now, makeId);
  }

  // GROUPS_DOUBLE_ELIM
  if (groupA.length >= 3 && groupB.length >= 3) {
    // Authentic Dota 2 / Esports 6-team Playoffs:
    // Top 2 of each group -> Upper Bracket R1 (A1 vs B2, B1 vs A2)
    // 3rd of each group -> Lower Bracket R1 awaiting UB R1 losers
    const ub1m1 = makeEmptyMatch(tournamentId, 'UPPER', 1, 1, now, makeId('UPPER', 1, 1));
    const ub1m2 = makeEmptyMatch(tournamentId, 'UPPER', 1, 2, now, makeId('UPPER', 1, 2));
    const ubFinal = makeEmptyMatch(tournamentId, 'UPPER', 2, 1, now, makeId('UPPER', 2, 1));

    const lb1m1 = makeEmptyMatch(tournamentId, 'LOWER', 1, 1, now, makeId('LOWER', 1, 1));
    const lb1m2 = makeEmptyMatch(tournamentId, 'LOWER', 1, 2, now, makeId('LOWER', 1, 2));
    const lbSemi = makeEmptyMatch(tournamentId, 'LOWER', 2, 1, now, makeId('LOWER', 2, 1));
    const lbFinal = makeEmptyMatch(tournamentId, 'LOWER', 3, 1, now, makeId('LOWER', 3, 1));

    const grandFinal = makeEmptyMatch(
      tournamentId,
      'GRAND_FINAL',
      1,
      1,
      now,
      makeId('GRAND_FINAL', 1, 1),
    );

    // Seed participants
    ub1m1.p1_id = groupA[0].participant.id; // A1
    ub1m1.p2_id = groupB[1].participant.id; // B2
    ub1m2.p1_id = groupB[0].participant.id; // B1
    ub1m2.p2_id = groupA[1].participant.id; // A2

    lb1m1.p2_id = groupB[2].participant.id; // B3
    lb1m2.p2_id = groupA[2].participant.id; // A3

    // Wire pointers
    ub1m1.next_match_id = ubFinal.id;
    ub1m1.next_match_slot = 1;
    ub1m1.loser_next_match_id = lb1m1.id;
    ub1m1.loser_next_match_slot = 1;

    ub1m2.next_match_id = ubFinal.id;
    ub1m2.next_match_slot = 2;
    ub1m2.loser_next_match_id = lb1m2.id;
    ub1m2.loser_next_match_slot = 1;

    ubFinal.next_match_id = grandFinal.id;
    ubFinal.next_match_slot = 1;
    ubFinal.loser_next_match_id = lbFinal.id;
    ubFinal.loser_next_match_slot = 2;

    lb1m1.next_match_id = lbSemi.id;
    lb1m1.next_match_slot = 1;
    lb1m2.next_match_id = lbSemi.id;
    lb1m2.next_match_slot = 2;

    lbSemi.next_match_id = lbFinal.id;
    lbSemi.next_match_slot = 1;

    lbFinal.next_match_id = grandFinal.id;
    lbFinal.next_match_slot = 2;

    // FK-safe order: GRAND_FINAL -> LOWER desc -> UPPER desc
    return [grandFinal, lbFinal, lbSemi, lb1m1, lb1m2, ubFinal, ub1m1, ub1m2];
  }

  // Fallback for 1 group or smaller fields: top 4 into standard Double Elimination
  const top4 = [...groupA, ...groupB]
    .slice(0, 4)
    .map((s, idx) => ({ id: s.participant.id, seed: idx + 1 }));
  return generateDoubleEliminationBracket(tournamentId, top4, now, makeId);
}

export type ScoreResolution =
  | {
      kind: 'update';
      winnerId: string | null;
      loserId: string | null;
      score1: number;
      score2: number;
      isWalkover: number;
    }
  | { kind: 'idempotent'; winnerId: string | null }
  | { kind: 'conflict'; reason: string }
  | { kind: 'invalid'; reason: string };

/**
 * Pure score transition validator supporting draws (in groups), walkovers,
 * winner/loser routing, and safe idempotent replay.
 */
export function resolveMatchResult(
  match: Pick<Match, 'status' | 'stage' | 'p1_id' | 'p2_id' | 'score1' | 'score2' | 'winner_id'>,
  rawScore1: number,
  rawScore2: number,
  options: { allowDraws?: boolean; walkover?: 1 | 2 } = {},
): ScoreResolution {
  const isWalkover = options.walkover === 1 || options.walkover === 2 ? 1 : 0;
  const score1 = options.walkover === 1 ? 1 : options.walkover === 2 ? 0 : rawScore1;
  const score2 = options.walkover === 1 ? 0 : options.walkover === 2 ? 1 : rawScore2;

  if (!Number.isInteger(score1) || !Number.isInteger(score2) || score1 < 0 || score2 < 0) {
    return { kind: 'invalid', reason: 'Los puntajes deben ser enteros mayores o iguales a 0.' };
  }

  const canDraw = Boolean(options.allowDraws) && match.stage === 'GROUP' && !isWalkover;
  if (score1 === score2 && !canDraw) {
    return { kind: 'invalid', reason: 'Debe haber un ganador en esta etapa (no se permite empate).' };
  }

  if (match.status === 'BYE') {
    return { kind: 'conflict', reason: 'No se puede registrar marcador en un partido BYE.' };
  }

  if (match.status === 'FINISHED') {
    if (match.score1 === score1 && match.score2 === score2) {
      return { kind: 'idempotent', winnerId: match.winner_id };
    }
    return { kind: 'conflict', reason: 'El partido ya tiene un marcador distinto registrado.' };
  }

  if (!match.p1_id || !match.p2_id) {
    return { kind: 'invalid', reason: 'El partido aún no tiene ambos participantes asignados.' };
  }

  if (score1 === score2) {
    return {
      kind: 'update',
      winnerId: null,
      loserId: null,
      score1,
      score2,
      isWalkover: 0,
    };
  }

  const winnerId = score1 > score2 ? match.p1_id : match.p2_id;
  const loserId = score1 > score2 ? match.p2_id : match.p1_id;

  return {
    kind: 'update',
    winnerId,
    loserId,
    score1,
    score2,
    isWalkover,
  };
}
