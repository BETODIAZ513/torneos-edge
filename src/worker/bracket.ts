import type { Match, Participant } from '../shared/types';

/**
 * Returns the smallest power of 2 >= n (minimum 2).
 */
export function nextPowerOf2(n: number): number {
  let size = 2;
  while (size < n) {
    size *= 2;
  }
  return size;
}

/**
 * Standard tournament seed pairing order for a bracket of size 2^k.
 * Ensures top seeds meet as late as possible and receive Round 1 byes first.
 */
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

/**
 * Generates a complete single-elimination directed acyclic bracket with automatic
 * Round 1 BYEs and immediate advancement into Round 2.
 */
export function generateSingleEliminationBracket(
  tournamentId: string,
  participants: Pick<Participant, 'id' | 'seed'>[],
  now = Date.now(),
  makeId: (round: number, matchNumber: number) => string = () => crypto.randomUUID(),
): Match[] {
  if (participants.length < 2) {
    throw new Error('Se necesitan al menos 2 participantes para generar la llave.');
  }

  const ordered = [...participants].sort((a, b) => a.seed - b.seed);
  const bracketSize = nextPowerOf2(ordered.length);
  const totalRounds = Math.log2(bracketSize);
  const seedSlots = buildSeedOrder(bracketSize);

  const byRound = new Map<number, Match[]>();

  // Create empty match nodes for every round
  for (let round = 1; round <= totalRounds; round++) {
    const matchCount = bracketSize / Math.pow(2, round);
    const roundMatches: Match[] = [];
    for (let i = 1; i <= matchCount; i++) {
      roundMatches.push({
        id: makeId(round, i),
        tournament_id: tournamentId,
        round,
        match_number: i,
        status: 'PENDING',
        p1_id: null,
        p2_id: null,
        score1: null,
        score2: null,
        winner_id: null,
        next_match_id: null,
        next_match_slot: null,
        updated_at: now,
      });
    }
    byRound.set(round, roundMatches);
  }

  // Wire DAG links (next_match_id & next_match_slot)
  for (let round = 1; round < totalRounds; round++) {
    const current = byRound.get(round)!;
    const next = byRound.get(round + 1)!;
    for (let idx = 0; idx < current.length; idx++) {
      const target = next[Math.floor(idx / 2)];
      current[idx].next_match_id = target.id;
      current[idx].next_match_slot = idx % 2 === 0 ? 1 : 2;
    }
  }

  // Assign Round 1 participants using standard seeding and resolve BYEs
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

  // Return matches sorted from Final down to Round 1 so FK inserts succeed in order
  const allMatches: Match[] = [];
  for (let round = totalRounds; round >= 1; round--) {
    allMatches.push(...byRound.get(round)!);
  }
  return allMatches;
}

export type ScoreResolution =
  | { kind: 'update'; winnerId: string }
  | { kind: 'idempotent'; winnerId: string }
  | { kind: 'conflict'; reason: string }
  | { kind: 'invalid'; reason: string };

/**
 * Pure score transition validator supporting safe idempotent replay.
 */
export function resolveMatchResult(
  match: Pick<Match, 'status' | 'p1_id' | 'p2_id' | 'score1' | 'score2' | 'winner_id'>,
  score1: number,
  score2: number,
): ScoreResolution {
  if (!Number.isInteger(score1) || !Number.isInteger(score2) || score1 < 0 || score2 < 0) {
    return { kind: 'invalid', reason: 'Los puntajes deben ser enteros mayores o iguales a 0.' };
  }
  if (score1 === score2) {
    return { kind: 'invalid', reason: 'No se permiten empates en eliminación directa.' };
  }
  if (match.status === 'BYE') {
    return { kind: 'conflict', reason: 'No se puede registrar marcador en un partido BYE.' };
  }
  if (match.status === 'FINISHED') {
    if (match.score1 === score1 && match.score2 === score2 && match.winner_id) {
      return { kind: 'idempotent', winnerId: match.winner_id };
    }
    return { kind: 'conflict', reason: 'El partido ya tiene un marcador distinto registrado.' };
  }
  if (!match.p1_id || !match.p2_id) {
    return { kind: 'invalid', reason: 'El partido aún no tiene ambos participantes asignados.' };
  }

  return {
    kind: 'update',
    winnerId: score1 > score2 ? match.p1_id : match.p2_id,
  };
}
