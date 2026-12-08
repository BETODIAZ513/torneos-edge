import { bandedRoundLabel } from '../shared/presets';
import type { Match, ParsedRosterResponse, Participant, Tournament } from '../shared/types';

const MODEL = '@cf/meta/llama-3.1-8b-instruct' as keyof AiModels;
const VISION_MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct' as keyof AiModels;
const FALLBACK_VISION_MODEL = '@cf/moondream/moondream3.1-9B-A2B' as keyof AiModels;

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

  const roundTitle = bandedRoundLabel(round, tournament.format);

  const summaryLines = roundMatches.map((m) => {
    const p1 = m.p1_id ? (nameMap.get(m.p1_id) ?? 'Equipo 1') : 'TBD';
    const p2 = m.p2_id ? (nameMap.get(m.p2_id) ?? 'Equipo 2') : 'BYE';
    if (m.status === 'BYE') {
      const winner = m.winner_id ? (nameMap.get(m.winner_id) ?? p1) : p1;
      return `Llave ${m.match_number}: ${winner} avanzó por BYE.`;
    }
    if (!m.winner_id && m.score1 === m.score2) {
      return `Llave ${m.match_number}: ${p1} ${m.score1 ?? 0} - ${m.score2 ?? 0} ${p2} (Empate).`;
    }
    const winner = m.winner_id ? (nameMap.get(m.winner_id) ?? '') : '';
    const woTag = m.is_walkover ? ' [W.O.]' : '';
    return `Llave ${m.match_number}: ${p1} ${m.score1 ?? 0} - ${m.score2 ?? 0} ${p2} (Ganador: ${winner}${woTag}).`;
  });

  let headline = `Cierre de ${roundTitle} en ${tournament.name}`;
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
          content: `Torneo: ${tournament.name} (${tournament.game}). Etapa: ${roundTitle}. Resultados:\n${summaryLines.join('\n')}`,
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

const HEADER_SKIP_WORDS = new Set([
  'equipo',
  'equipos',
  'team',
  'teams',
  'nombre',
  'nombres',
  'jugador',
  'jugadores',
  'delegado',
  'capitan',
  'capitán',
  'correo',
  'email',
  'telefono',
  'teléfono',
  'celular',
  'dni',
  'pago',
  'estado',
  'grupo',
  'seed',
  'n',
  'no',
  'nro',
  'id',
  'participante',
  'participantes',
  'lista',
  'nro',
  'num',
  'numero',
  'número',
]);

/**
 * Normalizes, deduplicates, and filters junk/header entries from extracted team lists.
 */
export function cleanTeamList(raw: string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const item of raw) {
    const text = String(item ?? '')
      .trim()
      .replace(/^[\s•*\-–—]+/, '')
      .replace(/^\d{1,3}\s*[.):\-]\s*/, '')
      .replace(/^["']|["']$/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (text.length < 2 || text.length > 40) continue;
    if (/^\d+$/.test(text)) continue;
    if (text.includes('@')) continue;

    const normalized = text.toLowerCase();
    const alphaOnly = normalized.replace(/[^a-z0-9áéíóúñü]/g, '');
    if (!alphaOnly || HEADER_SKIP_WORDS.has(normalized) || HEADER_SKIP_WORDS.has(alphaOnly)) {
      continue;
    }
    if (BLOCKED_TERMS_REGEX.test(text)) continue;

    if (!seen.has(normalized)) {
      seen.add(normalized);
      cleaned.push(text);
      if (cleaned.length >= 64) break;
    }
  }

  return cleaned;
}

function arrayBufferToBase64(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < arr.length; i += chunkSize) {
    binary += String.fromCharCode(...arr.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function deterministicParseLines(rawText: string): string[] {
  const lines = rawText.split(/\r?\n/);
  const candidates: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // If CSV/TSV row, look at first non-numeric cell (or second if first is an index like "1,Equipo")
    const cells = trimmed.split(/[,\t;|]/).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cells.length > 1) {
      const first = cells[0];
      const pick = /^\d{1,3}$/.test(first) && cells[1] ? cells[1] : first;
      candidates.push(pick);
    } else {
      candidates.push(trimmed);
    }
  }
  return cleanTeamList(candidates);
}

/**
 * Uses Workers AI to extract clean team names (plus optional tournament title/game)
 * from spreadsheet CSV/TSV or pasted chat text, with deterministic fallback.
 */
export async function extractRosterFromText(
  env: Env,
  rawText: string,
): Promise<ParsedRosterResponse> {
  const snippet = rawText.slice(0, 12_000).trim();
  if (!snippet) {
    return { teams: [], suggestedTournamentName: null, suggestedGame: null, source: 'parser' };
  }

  try {
    const aiRaw = await env.AI.run(MODEL, {
      messages: [
        {
          role: 'system',
          content:
            'Extrae la lista de equipos o jugadores desde los datos entregados (CSV de Excel o texto). Ignora encabezados, teléfonos, correos, DNIs y columnas de pago. Responde ÚNICAMENTE con JSON válido: {"suggestedTournamentName": string|null, "suggestedGame": string|null, "teams": string[]}.',
        },
        {
          role: 'user',
          content: snippet,
        },
      ],
      max_tokens: 700,
      temperature: 0.1,
    });

    const text = extractTextResponse(aiRaw);
    const parsed = tryParseJson<{
      suggestedTournamentName?: string | null;
      suggestedGame?: string | null;
      teams?: string[];
    }>(text);

    if (parsed && Array.isArray(parsed.teams)) {
      const teams = cleanTeamList(parsed.teams);
      if (teams.length > 0) {
        return {
          teams,
          suggestedTournamentName: parsed.suggestedTournamentName?.trim() || null,
          suggestedGame: parsed.suggestedGame?.trim() || null,
          source: 'ai',
        };
      }
    }
  } catch {
    // Fallback to deterministic parser below
  }

  return {
    teams: deterministicParseLines(snippet),
    suggestedTournamentName: null,
    suggestedGame: null,
    source: 'parser',
  };
}

/**
 * Uses Workers AI Vision models to transcribe a photo/screenshot of a team list.
 */
export async function extractRosterFromImage(
  env: Env,
  bytes: ArrayBuffer,
  mimeType: string,
): Promise<ParsedRosterResponse> {
  const dataUri = `data:${mimeType};base64,${arrayBufferToBase64(bytes)}`;

  try {
    const aiRaw = await (env.AI.run as Function)(VISION_MODEL, {
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Transcribe todos los nombres de equipos o jugadores visibles en esta imagen. Ignora números de orden, teléfonos o títulos de tabla. Responde ÚNICAMENTE con JSON válido: {"suggestedTournamentName": string|null, "suggestedGame": string|null, "teams": string[]}.',
            },
            {
              type: 'image_url',
              image_url: { url: dataUri },
            },
          ],
        },
      ],
      max_tokens: 600,
      temperature: 0.1,
    });

    const text = extractTextResponse(aiRaw);
    const parsed = tryParseJson<{
      suggestedTournamentName?: string | null;
      suggestedGame?: string | null;
      teams?: string[];
    }>(text);

    if (parsed && Array.isArray(parsed.teams)) {
      const teams = cleanTeamList(parsed.teams);
      if (teams.length > 0) {
        return {
          teams,
          suggestedTournamentName: parsed.suggestedTournamentName?.trim() || null,
          suggestedGame: parsed.suggestedGame?.trim() || null,
          source: 'vision',
        };
      }
    }
  } catch {
    // Fall back to Moondream below
  }

  try {
    const mdRaw = await (env.AI.run as Function)(FALLBACK_VISION_MODEL, {
      task: 'query',
      image: dataUri,
      question:
        'List all team or player names written in this image. Reply ONLY with JSON: {"teams": ["name1", "name2"]}.',
      max_tokens: 400,
      temperature: 0.1,
    });
    const text = extractTextResponse(mdRaw);
    const parsed = tryParseJson<{ teams?: string[] }>(text);
    const teams = parsed?.teams ? cleanTeamList(parsed.teams) : deterministicParseLines(text);
    return {
      teams,
      suggestedTournamentName: null,
      suggestedGame: null,
      source: 'vision',
    };
  } catch {
    return { teams: [], suggestedTournamentName: null, suggestedGame: null, source: 'vision' };
  }
}
