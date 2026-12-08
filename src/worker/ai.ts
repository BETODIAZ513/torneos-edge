import type { Match, Participant, Tournament } from '../shared/types';

const MODEL = '@cf/meta/llama-3.1-8b-instruct' as keyof AiModels;

const BLOCKED_TERMS_REGEX =
  /\b(puta|puto|mierda|carajo|imbecil|estupido|idiota|pendejo|conchatumare|ctm|malparido|maricon|nazi|hitler|porn|xxx|fuck|shit|bitch|asshole)\b/i;

export interface ModerationResult {
  allowed: boolean;
  reason: string;
  source: 'rule' | 'ai' | 'fallback';
}

function extractTextResponse(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object' && 'response' in raw) {
    const resp = (raw as { response: unknown }).response;
    if (typeof resp === 'string') return resp;
    if (resp && typeof resp === 'object') return JSON.stringify(resp);
  }
  return '';
}

function tryParseJson<T>(text: string): T | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

/**
 * Moderates team/player names with a fast deterministic filter first, then Workers AI.
 */
export async function moderateTeamName(env: Env, rawName: string): Promise<ModerationResult> {
  const name = rawName.trim();
  if (name.length < 2 || name.length > 40) {
    return {
      allowed: false,
      reason: 'El nombre debe tener entre 2 y 40 caracteres.',
      source: 'rule',
    };
  }
  if (!/^[\p{L}\p{N}\s._-]+$/u.test(name)) {
    return {
      allowed: false,
      reason: 'Solo se permiten letras, números, espacios y los símbolos . _ -',
      source: 'rule',
    };
  }
  if (BLOCKED_TERMS_REGEX.test(name)) {
    return {
      allowed: false,
      reason: 'Nombre rechazado por contener lenguaje ofensivo o inapropiado.',
      source: 'rule',
    };
  }

  try {
    const aiRaw = await env.AI.run(MODEL, {
      messages: [
        {
          role: 'system',
          content:
            'Eres un moderador estricto de nombres de equipos deportivos y esports. Responde ÚNICAMENTE con un objeto JSON válido: {"allowed": boolean, "reason": string}. Rechaza insultos, groserías en español o inglés, odio, referencias sexuales o spam. Acepta nombres competitivos normales.',
        },
        {
          role: 'user',
          content: `Evalúa este nombre de equipo: "${name}"`,
        },
      ],
      max_tokens: 120,
      temperature: 0.1,
    });

    const text = extractTextResponse(aiRaw);
    const parsed = tryParseJson<{ allowed?: boolean; reason?: string }>(text);
    if (parsed && typeof parsed.allowed === 'boolean') {
      return {
        allowed: parsed.allowed,
        reason: parsed.reason?.trim() || (parsed.allowed ? 'Aprobado.' : 'Rechazado por moderación IA.'),
        source: 'ai',
      };
    }
  } catch {
    // Graceful fallback if local dev is offline or AI binding is temporarily unavailable
  }

  return { allowed: true, reason: 'Aprobado.', source: 'fallback' };
}

/**
 * Generates and stores an idempotent sports chronicle once every match in a round completes.
 */
export async function generateAndSaveRoundChronicle(
  env: Env,
  tournamentId: string,
  round: number,
): Promise<void> {
  const tournament = await env.DB.prepare('SELECT * FROM tournaments WHERE id = ?')
    .bind(tournamentId)
    .first<Tournament>();
  if (!tournament) return;

  const { results: roundMatches } = await env.DB.prepare(
    'SELECT * FROM matches WHERE tournament_id = ? AND round = ? ORDER BY match_number ASC',
  )
    .bind(tournamentId, round)
    .all<Match>();

  if (roundMatches.length === 0 || roundMatches.some((m) => m.status === 'PENDING')) {
    return;
  }

  const { results: participants } = await env.DB.prepare(
    'SELECT id, name FROM participants WHERE tournament_id = ?',
  )
    .bind(tournamentId)
    .all<Pick<Participant, 'id' | 'name'>>();

  const nameMap = new Map(participants.map((p) => [p.id, p.name]));

  const summaryLines = roundMatches.map((m) => {
    const p1 = m.p1_id ? (nameMap.get(m.p1_id) ?? 'Equipo 1') : 'TBD';
    const p2 = m.p2_id ? (nameMap.get(m.p2_id) ?? 'Equipo 2') : 'BYE';
    if (m.status === 'BYE') {
      const winner = m.winner_id ? (nameMap.get(m.winner_id) ?? p1) : p1;
      return `Llave ${m.match_number}: ${winner} avanzó por BYE.`;
    }
    const winner = m.winner_id ? (nameMap.get(m.winner_id) ?? '') : '';
    return `Llave ${m.match_number}: ${p1} ${m.score1 ?? 0} - ${m.score2 ?? 0} ${p2} (Ganador: ${winner}).`;
  });

  let headline = `Cierre de la Ronda ${round} en ${tournament.name}`;
  let summaryText = summaryLines.join(' ');

  try {
    const aiRaw = await env.AI.run(MODEL, {
      messages: [
        {
          role: 'system',
          content:
            'Eres un periodista deportivo entusiasta. Redacta una crónica breve en español basada SOLO en los resultados entregados. Responde ÚNICAMENTE con JSON válido: {"headline": string, "summary": string} (summary máximo 60 palabras).',
        },
        {
          role: 'user',
          content: `Torneo: ${tournament.name} (${tournament.game}). Ronda ${round}. Resultados:\n${summaryLines.join('\n')}`,
        },
      ],
      max_tokens: 220,
      temperature: 0.5,
    });

    const text = extractTextResponse(aiRaw);
    const parsed = tryParseJson<{ headline?: string; summary?: string }>(text);
    if (parsed?.headline && parsed?.summary) {
      headline = parsed.headline.trim().slice(0, 120);
      summaryText = parsed.summary.trim().slice(0, 600);
    }
  } catch {
    // Fallback headline & deterministic summary remain intact
  }

  await env.DB.prepare(
    `INSERT OR IGNORE INTO chronicles (id, tournament_id, round, headline, summary_text, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(crypto.randomUUID(), tournamentId, round, headline, summaryText, Date.now())
    .run();
}
