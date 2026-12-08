import { Hono } from 'hono';
import type {
  AppConfig,
  Chronicle,
  HealthResponse,
  Match,
  Participant,
  Tournament,
  TournamentDetailResponse,
} from '../shared/types';
import { verifyRefereePin } from './auth';
import { generateAndSaveRoundChronicle, moderateTeamName } from './ai';
import { generateSingleEliminationBracket, resolveMatchResult } from './bracket';
import { verifyTurnstileToken } from './turnstile';

const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_LOGO_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

const app = new Hono<{ Bindings: Env }>();

// Default strict no-store cache policy for all dynamic API responses
app.use('/api/*', async (c, next) => {
  await next();
  if (!c.res.headers.has('Cache-Control')) {
    c.res.headers.set('Cache-Control', 'no-store');
  }
});

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

app.get('/api/config', (c) => {
  const environment = (c.env.ENVIRONMENT || 'development') as AppConfig['environment'];
  const config: AppConfig = {
    environment,
    turnstileSiteKey: c.env.TURNSTILE_SITEKEY,
    demoSeedEnabled: environment !== 'production',
  };
  c.header('Cache-Control', 'no-store');
  return c.json(config);
});

app.get('/api/health', (c) => {
  const cf = (c.req.raw as Request & { cf?: { colo?: string } }).cf;
  const payload: HealthResponse = {
    ok: true,
    environment: c.env.ENVIRONMENT || 'development',
    colo: cf?.colo ?? 'LOCAL',
    timestamp: Date.now(),
  };
  c.header('Cache-Control', 'no-store');
  return c.json(payload);
});

app.post('/api/auth/verify', async (c) => {
  const auth = await verifyRefereePin(c.env, c.req.raw, c.req.header('X-Referee-Pin'));
  if (!auth.ok) {
    if (auth.retryAfterSeconds) c.header('Retry-After', String(auth.retryAfterSeconds));
    return c.json({ error: auth.error }, auth.status);
  }
  return c.json({ ok: true });
});

app.get('/api/tournaments', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM tournaments ORDER BY created_at DESC',
  ).all<Tournament>();
  c.header('Cache-Control', 'no-store');
  return c.json({ tournaments: results });
});

app.post('/api/tournaments', async (c) => {
  const auth = await verifyRefereePin(c.env, c.req.raw, c.req.header('X-Referee-Pin'));
  if (!auth.ok) {
    if (auth.retryAfterSeconds) c.header('Retry-After', String(auth.retryAfterSeconds));
    return c.json({ error: auth.error }, auth.status);
  }

  const body = await c.req.json<{ name?: string; game?: string; slug?: string }>().catch(() => null);
  const name = body?.name?.trim() ?? '';
  const game = body?.game?.trim() ?? '';
  if (name.length < 3 || game.length < 2) {
    return c.json({ error: 'Nombre del torneo y juego/deporte son obligatorios.' }, 400);
  }

  const baseSlug = slugify(body?.slug?.trim() || name) || `torneo-${Date.now()}`;
  const existing = await c.env.DB.prepare('SELECT id FROM tournaments WHERE slug = ?')
    .bind(baseSlug)
    .first();
  const slug = existing ? `${baseSlug}-${Math.floor(100 + Math.random() * 900)}` : baseSlug;

  const tournament: Tournament = {
    id: crypto.randomUUID(),
    slug,
    name,
    game,
    status: 'OPEN',
    created_at: Date.now(),
  };

  await c.env.DB.prepare(
    'INSERT INTO tournaments (id, slug, name, game, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(tournament.id, tournament.slug, tournament.name, tournament.game, tournament.status, tournament.created_at)
    .run();

  return c.json({ tournament }, 201);
});

app.all('/api/tournaments', (c) => {
  c.header('Allow', 'GET, POST');
  return c.json({ error: 'Método no permitido.' }, 405);
});

app.get('/api/tournaments/:slug', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<Tournament>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const [participantsRes, matchesRes, chroniclesRes] = await c.env.DB.batch([
    c.env.DB.prepare(
      'SELECT * FROM participants WHERE tournament_id = ? ORDER BY seed ASC, created_at ASC',
    ).bind(tournament.id),
    c.env.DB.prepare(
      'SELECT * FROM matches WHERE tournament_id = ? ORDER BY round ASC, match_number ASC',
    ).bind(tournament.id),
    c.env.DB.prepare(
      'SELECT * FROM chronicles WHERE tournament_id = ? ORDER BY round DESC',
    ).bind(tournament.id),
  ]);

  const payload: TournamentDetailResponse = {
    tournament,
    participants: (participantsRes.results ?? []) as Participant[],
    matches: (matchesRes.results ?? []) as Match[],
    chronicles: (chroniclesRes.results ?? []) as Chronicle[],
  };

  c.header('Cache-Control', 'no-store');
  return c.json(payload);
});

app.post('/api/tournaments/:slug/participants', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<Tournament>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }
  if (tournament.status !== 'OPEN') {
    return c.json({ error: 'Las inscripciones están cerradas porque el torneo ya inició.' }, 409);
  }

  const form = await c.req.formData().catch(() => null);
  if (!form) {
    return c.json({ error: 'Formato inválido. Usa multipart/form-data.' }, 400);
  }

  const name = String(form.get('name') ?? '').trim();
  const turnstileToken = String(form.get('cf-turnstile-response') ?? '');
  const logoEntry = form.get('logo');

  const botCheck = await verifyTurnstileToken(c.env, c.req.raw, turnstileToken);
  if (!botCheck.ok) {
    return c.json({ error: botCheck.error }, 403);
  }

  const moderation = await moderateTeamName(c.env, name);
  if (!moderation.allowed) {
    return c.json({ error: moderation.reason, moderationSource: moderation.source }, 400);
  }

  const participantId = crypto.randomUUID();
  let logoKey: string | null = null;

  if (logoEntry && typeof logoEntry !== 'string' && logoEntry.size > 0) {
    const ext = ALLOWED_LOGO_TYPES[logoEntry.type];
    if (!ext) {
      return c.json({ error: 'El logo debe ser PNG, JPEG o WebP.' }, 400);
    }
    if (logoEntry.size > MAX_LOGO_BYTES) {
      return c.json({ error: 'El logo no debe superar los 2 MB.' }, 400);
    }
    logoKey = `logos/${tournament.id}/${participantId}-${crypto.randomUUID()}.${ext}`;
    const bytes = await logoEntry.arrayBuffer();
    await c.env.R2.put(logoKey, bytes, {
      httpMetadata: {
        contentType: logoEntry.type,
        cacheControl: 'public, max-age=31536000, immutable',
      },
    });
  }

  const countRow = await c.env.DB.prepare(
    'SELECT COALESCE(MAX(seed), 0) AS max_seed FROM participants WHERE tournament_id = ?',
  )
    .bind(tournament.id)
    .first<{ max_seed: number }>();
  const nextSeed = (countRow?.max_seed ?? 0) + 1;
  const now = Date.now();

  try {
    await c.env.DB.prepare(
      `INSERT INTO participants (id, tournament_id, name, seed, logo_key, moderation_status, created_at)
       VALUES (?, ?, ?, ?, ?, 'APPROVED', ?)`,
    )
      .bind(participantId, tournament.id, name, nextSeed, logoKey, now)
      .run();
  } catch (err) {
    if (logoKey) {
      c.executionCtx.waitUntil(c.env.R2.delete(logoKey));
    }
    const message = err instanceof Error ? err.message : '';
    if (message.includes('UNIQUE')) {
      return c.json({ error: 'Ya existe un equipo con ese nombre en este torneo.' }, 409);
    }
    return c.json({ error: 'No se pudo registrar el equipo.' }, 500);
  }

  const participant: Participant = {
    id: participantId,
    tournament_id: tournament.id,
    name,
    seed: nextSeed,
    logo_key: logoKey,
    moderation_status: 'APPROVED',
    created_at: now,
  };

  return c.json({ participant, moderationSource: moderation.source }, 201);
});

app.get('/api/logos/*', async (c) => {
  const key = c.req.path.replace(/^\/api\/logos\//, '');
  if (!key || !key.startsWith('logos/') || key.includes('..')) {
    return c.json({ error: 'Logo inválido.' }, 400);
  }

  const object = await c.env.R2.get(key);
  if (!object) {
    return c.json({ error: 'Logo no encontrado.' }, 404);
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('ETag', object.httpEtag);
  // Long immutable cache for versioned logo URLs
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');

  return new Response(object.body, { status: 200, headers });
});

app.post('/api/tournaments/:slug/seed', async (c) => {
  if (c.env.ENVIRONMENT === 'production') {
    return c.json({ error: 'Los datos demo están deshabilitados en producción.' }, 403);
  }

  const auth = await verifyRefereePin(c.env, c.req.raw, c.req.header('X-Referee-Pin'));
  if (!auth.ok) {
    if (auth.retryAfterSeconds) c.header('Retry-After', String(auth.retryAfterSeconds));
    return c.json({ error: auth.error }, auth.status);
  }

  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<Tournament>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }
  if (tournament.status !== 'OPEN') {
    return c.json({ error: 'El torneo ya inició.' }, 409);
  }

  const demoNames = [
    'Ayacucho Esports',
    'Los Wari',
    'Halcones Edge',
    'Titán Cloud',
    'Rayo Andino',
    'Fénix Digital',
  ];

  const countRow = await c.env.DB.prepare(
    'SELECT COALESCE(MAX(seed), 0) AS max_seed FROM participants WHERE tournament_id = ?',
  )
    .bind(tournament.id)
    .first<{ max_seed: number }>();
  let seedCounter = (countRow?.max_seed ?? 0) + 1;
  const now = Date.now();

  const statements = demoNames.map((teamName, idx) =>
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO participants (id, tournament_id, name, seed, logo_key, moderation_status, created_at)
       VALUES (?, ?, ?, ?, NULL, 'APPROVED', ?)`,
    ).bind(`demo-${tournament.id}-${idx + 1}`, tournament.id, teamName, seedCounter++, now + idx),
  );

  await c.env.DB.batch(statements);
  return c.json({ ok: true, seeded: demoNames.length });
});

app.post('/api/tournaments/:slug/start', async (c) => {
  const auth = await verifyRefereePin(c.env, c.req.raw, c.req.header('X-Referee-Pin'));
  if (!auth.ok) {
    if (auth.retryAfterSeconds) c.header('Retry-After', String(auth.retryAfterSeconds));
    return c.json({ error: auth.error }, auth.status);
  }

  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<Tournament>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }
  if (tournament.status !== 'OPEN') {
    return c.json({ error: 'El bracket ya fue generado para este torneo.' }, 409);
  }

  const { results: participants } = await c.env.DB.prepare(
    `SELECT * FROM participants
     WHERE tournament_id = ? AND moderation_status = 'APPROVED'
     ORDER BY seed ASC, created_at ASC`,
  )
    .bind(tournament.id)
    .all<Participant>();

  if (participants.length < 2) {
    return c.json({ error: 'Se necesitan al menos 2 equipos aprobados para iniciar.' }, 400);
  }

  const matches = generateSingleEliminationBracket(tournament.id, participants);

  const insertStatements = matches.map((m) =>
    c.env.DB.prepare(
      `INSERT INTO matches (
        id, tournament_id, round, match_number, status,
        p1_id, p2_id, score1, score2, winner_id,
        next_match_id, next_match_slot, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      m.id,
      m.tournament_id,
      m.round,
      m.match_number,
      m.status,
      m.p1_id,
      m.p2_id,
      m.score1,
      m.score2,
      m.winner_id,
      m.next_match_id,
      m.next_match_slot,
      m.updated_at,
    ),
  );

  const updateTournament = c.env.DB.prepare(
    `UPDATE tournaments SET status = 'IN_PROGRESS' WHERE id = ? AND status = 'OPEN'`,
  ).bind(tournament.id);

  await c.env.DB.batch([...insertStatements, updateTournament]);

  return c.json({ ok: true, matchesGenerated: matches.length });
});

app.delete('/api/tournaments/:slug/participants/:participantId', async (c) => {
  const auth = await verifyRefereePin(c.env, c.req.raw, c.req.header('X-Referee-Pin'));
  if (!auth.ok) {
    if (auth.retryAfterSeconds) c.header('Retry-After', String(auth.retryAfterSeconds));
    return c.json({ error: auth.error }, auth.status);
  }

  const slug = c.req.param('slug');
  const participantId = c.req.param('participantId');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<Tournament>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }
  if (tournament.status !== 'OPEN') {
    return c.json({ error: 'No se pueden eliminar equipos una vez iniciado el bracket.' }, 409);
  }

  const participant = await c.env.DB.prepare(
    'SELECT * FROM participants WHERE id = ? AND tournament_id = ?',
  )
    .bind(participantId, tournament.id)
    .first<Participant>();

  if (!participant) {
    return c.json({ error: 'Equipo no encontrado en este torneo.' }, 404);
  }

  await c.env.DB.prepare('DELETE FROM participants WHERE id = ? AND tournament_id = ?')
    .bind(participant.id, tournament.id)
    .run();

  if (participant.logo_key) {
    c.executionCtx.waitUntil(c.env.R2.delete(participant.logo_key));
  }

  return c.json({ ok: true });
});

app.post('/api/tournaments/:slug/shuffle', async (c) => {
  const auth = await verifyRefereePin(c.env, c.req.raw, c.req.header('X-Referee-Pin'));
  if (!auth.ok) {
    if (auth.retryAfterSeconds) c.header('Retry-After', String(auth.retryAfterSeconds));
    return c.json({ error: auth.error }, auth.status);
  }

  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<Tournament>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }
  if (tournament.status !== 'OPEN') {
    return c.json({ error: 'No se pueden mezclar seeds después de iniciar el torneo.' }, 409);
  }

  const { results: participants } = await c.env.DB.prepare(
    'SELECT id FROM participants WHERE tournament_id = ? ORDER BY seed ASC',
  )
    .bind(tournament.id)
    .all<{ id: string }>();

  if (participants.length < 2) {
    return c.json({ error: 'Se necesitan al menos 2 equipos para mezclar seeds.' }, 400);
  }

  // Fisher-Yates shuffle
  const shuffled = [...participants];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const statements = shuffled.map((p, idx) =>
    c.env.DB.prepare('UPDATE participants SET seed = ? WHERE id = ? AND tournament_id = ?').bind(
      idx + 1,
      p.id,
      tournament.id,
    ),
  );

  await c.env.DB.batch(statements);
  return c.json({ ok: true, count: shuffled.length });
});

app.post('/api/tournaments/:slug/reset', async (c) => {
  if (c.env.ENVIRONMENT === 'production') {
    return c.json({ error: 'Reinicio demo deshabilitado en producción.' }, 403);
  }

  const auth = await verifyRefereePin(c.env, c.req.raw, c.req.header('X-Referee-Pin'));
  if (!auth.ok) {
    if (auth.retryAfterSeconds) c.header('Retry-After', String(auth.retryAfterSeconds));
    return c.json({ error: auth.error }, auth.status);
  }

  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<Tournament>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM chronicles WHERE tournament_id = ?').bind(tournament.id),
    c.env.DB.prepare('DELETE FROM matches WHERE tournament_id = ?').bind(tournament.id),
    c.env.DB.prepare("UPDATE tournaments SET status = 'OPEN' WHERE id = ?").bind(tournament.id),
  ]);

  return c.json({ ok: true });
});

app.post('/api/matches/:id/result', async (c) => {
  const auth = await verifyRefereePin(c.env, c.req.raw, c.req.header('X-Referee-Pin'));
  if (!auth.ok) {
    if (auth.retryAfterSeconds) c.header('Retry-After', String(auth.retryAfterSeconds));
    return c.json({ error: auth.error }, auth.status);
  }

  const matchId = c.req.param('id');
  const body = await c.req.json<{ score1?: number; score2?: number }>().catch(() => null);
  const score1 = Number(body?.score1);
  const score2 = Number(body?.score2);

  const match = await c.env.DB.prepare('SELECT * FROM matches WHERE id = ?')
    .bind(matchId)
    .first<Match>();

  if (!match) {
    return c.json({ error: 'Partido no encontrado.' }, 404);
  }

  const resolution = resolveMatchResult(match, score1, score2);
  if (resolution.kind === 'invalid') {
    return c.json({ error: resolution.reason }, 400);
  }
  if (resolution.kind === 'conflict') {
    return c.json({ error: resolution.reason }, 409);
  }
  if (resolution.kind === 'idempotent') {
    return c.json({ ok: true, idempotent: true, match });
  }

  const now = Date.now();
  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE matches
       SET score1 = ?, score2 = ?, winner_id = ?, status = 'FINISHED', updated_at = ?
       WHERE id = ? AND status = 'PENDING'`,
    ).bind(score1, score2, resolution.winnerId, now, match.id),
  ];

  if (match.next_match_id && match.next_match_slot) {
    const slotCol = match.next_match_slot === 1 ? 'p1_id' : 'p2_id';
    statements.push(
      c.env.DB.prepare(
        `UPDATE matches SET ${slotCol} = ?, updated_at = ? WHERE id = ? AND ${slotCol} IS NULL`,
      ).bind(resolution.winnerId, now, match.next_match_id),
    );
  } else {
    statements.push(
      c.env.DB.prepare(`UPDATE tournaments SET status = 'FINISHED' WHERE id = ?`).bind(
        match.tournament_id,
      ),
    );
  }

  const batchResults = await c.env.DB.batch(statements);
  if ((batchResults[0]?.meta?.changes ?? 0) === 0) {
    // Concurrent update occurred; check if idempotent or conflicting
    const latest = await c.env.DB.prepare('SELECT * FROM matches WHERE id = ?')
      .bind(match.id)
      .first<Match>();
    if (latest) {
      const retry = resolveMatchResult(latest, score1, score2);
      if (retry.kind === 'idempotent') {
        return c.json({ ok: true, idempotent: true, match: latest });
      }
    }
    return c.json({ error: 'El partido ya fue actualizado por otra petición.' }, 409);
  }

  // If no PENDING matches remain in this round, generate chronicle asynchronously
  const pendingInRound = await c.env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM matches WHERE tournament_id = ? AND round = ? AND status = 'PENDING'`,
  )
    .bind(match.tournament_id, match.round)
    .first<{ cnt: number }>();

  if ((pendingInRound?.cnt ?? 1) === 0) {
    c.executionCtx.waitUntil(
      generateAndSaveRoundChronicle(c.env, match.tournament_id, match.round),
    );
  }

  const updatedMatch = await c.env.DB.prepare('SELECT * FROM matches WHERE id = ?')
    .bind(match.id)
    .first<Match>();

  return c.json({ ok: true, idempotent: false, match: updatedMatch });
});

app.all('/api/matches/:id/result', (c) => {
  c.header('Allow', 'POST');
  return c.json({ error: 'Método no permitido.' }, 405);
});

app.all('/api/*', (c) => {
  return c.json({ error: 'Ruta de API no encontrada.' }, 404);
});

// Serve static React assets for all non-API routes
app.all('*', (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

export default app;
