import { Hono } from 'hono';
import { DEFAULT_RULES, parseTournamentRules } from '../shared/presets';
import { computeGroupStandings } from '../shared/standings';
import type {
  AppConfig,
  AuthUser,
  Chronicle,
  HealthResponse,
  InviteTokenItem,
  ManagedTournament,
  Match,
  Participant,
  Tournament,
  TournamentDetailResponse,
  TournamentFormat,
  TournamentRules,
} from '../shared/types';
import {
  cleanTeamList,
  extractRosterFromImage,
  extractRosterFromText,
  generateAndSaveRoundChronicle,
  moderateTeamName,
} from './ai';
import {
  buildClearGoogleOAuthCookie,
  buildClearSessionCookie,
  buildGoogleOAuthCookie,
  buildSessionCookie,
  checkRateLimit,
  clearFailedAttempts,
  constantTimeEquals,
  createSession,
  deleteSession,
  generateOAuthState,
  generatePkcePair,
  generateSixDigitPin,
  getClientIp,
  getSessionUser,
  hashPassword,
  parseGoogleOAuthCookie,
  recordFailedAttempt,
  resolveTournamentAccess,
  sanitizeReturnTo,
  type TournamentDbRow,
  verifyPassword,
  verifyRefereePin,
} from './auth';
import {
  generateDoubleEliminationBracket,
  generateGroupPlayoffsBracket,
  generateRoundRobinStage,
  generateSingleEliminationBracket,
  resolveMatchResult,
} from './bracket';
import { verifyTurnstileToken } from './turnstile';

const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_EVIDENCE_BYTES = 3 * 1024 * 1024; // 3 MB
const MAX_ROSTER_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB
const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

const VALID_FORMATS = new Set<TournamentFormat>([
  'SINGLE_ELIM',
  'DOUBLE_ELIM',
  'ROUND_ROBIN',
  'GROUPS_SINGLE_ELIM',
  'GROUPS_DOUBLE_ELIM',
]);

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

function toPublicTournament(row: TournamentDbRow): Tournament {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    game: row.game,
    format: row.format,
    rules_json: row.rules_json,
    status: row.status,
    organizer_id: row.organizer_id ?? null,
    require_invite: row.require_invite ?? 0,
    created_at: row.created_at,
  };
}

function randomTokenHex(byteLen = 16): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLen));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function buildInsertMatchStatement(db: D1Database, m: Match): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO matches (
        id, tournament_id, round, match_number, stage, stage_round, group_name, status,
        p1_id, p2_id, score1, score2, winner_id,
        next_match_id, next_match_slot, loser_next_match_id, loser_next_match_slot,
        is_walkover, evidence_key, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      m.id,
      m.tournament_id,
      m.round,
      m.match_number,
      m.stage,
      m.stage_round,
      m.group_name,
      m.status,
      m.p1_id,
      m.p2_id,
      m.score1,
      m.score2,
      m.winner_id,
      m.next_match_id,
      m.next_match_slot,
      m.loser_next_match_id,
      m.loser_next_match_slot,
      m.is_walkover,
      m.evidence_key,
      m.updated_at,
    );
}

function requireOrganizerResponse(
  c: { header: Function; json: Function },
  access: Awaited<ReturnType<typeof resolveTournamentAccess>>,
) {
  if (access.pinError) {
    if (access.pinError.retryAfterSeconds) {
      c.header('Retry-After', String(access.pinError.retryAfterSeconds));
    }
    return c.json({ error: access.pinError.error }, access.pinError.status);
  }
  if (access.role === 'REFEREE') {
    return c.json(
      { error: 'Solo el organizador del torneo puede realizar esta acción.' },
      403,
    );
  }
  return c.json(
    { error: 'Inicia sesión como organizador de este torneo para continuar.' },
    401,
  );
}

function requireRefereeOrOrganizerResponse(
  c: { header: Function; json: Function },
  access: Awaited<ReturnType<typeof resolveTournamentAccess>>,
) {
  if (access.pinError) {
    if (access.pinError.retryAfterSeconds) {
      c.header('Retry-After', String(access.pinError.retryAfterSeconds));
    }
    return c.json({ error: access.pinError.error }, access.pinError.status);
  }
  return c.json(
    { error: 'Se requiere ser organizador o árbitro asignado de este torneo.' },
    401,
  );
}

app.get('/api/config', (c) => {
  const environment = (c.env.ENVIRONMENT || 'development') as AppConfig['environment'];
  const config: AppConfig = {
    environment,
    turnstileSiteKey: c.env.TURNSTILE_SITEKEY,
    demoSeedEnabled: false,
    googleAuthEnabled: Boolean(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET),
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

// --- User Authentication & Sessions ---

app.get('/api/auth/me', async (c) => {
  const user = await getSessionUser(c.env, c.req.raw);
  c.header('Cache-Control', 'no-store');
  return c.json({ user });
});

app.post('/api/auth/register', async (c) => {
  const body = await c.req
    .json<{ name?: string; email?: string; password?: string }>()
    .catch(() => null);
  const name = body?.name?.trim() ?? '';
  const email = body?.email?.trim().toLowerCase() ?? '';
  const password = body?.password ?? '';

  if (name.length < 2 || name.length > 50) {
    return c.json({ error: 'El nombre debe tener entre 2 y 50 caracteres.' }, 400);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return c.json({ error: 'Ingresa un correo electrónico válido.' }, 400);
  }
  if (password.length < 6 || password.length > 100) {
    return c.json({ error: 'La contraseña debe tener al menos 6 caracteres.' }, 400);
  }

  const userId = crypto.randomUUID();
  const { hash, salt } = await hashPassword(password);
  const now = Date.now();

  try {
    await c.env.DB.prepare(
      `INSERT INTO users (id, name, email, password_hash, password_salt, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(userId, name, email, hash, salt, now)
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      return c.json({ error: 'Ya existe una cuenta registrada con ese correo.' }, 409);
    }
    return c.json({ error: 'No se pudo crear la cuenta.' }, 500);
  }

  const sessionToken = await createSession(c.env, userId);
  const isHttps = new URL(c.req.url).protocol === 'https:';
  c.header('Set-Cookie', buildSessionCookie(sessionToken, isHttps));

  const user: AuthUser = { id: userId, name, email };
  return c.json({ user }, 201);
});

app.post('/api/auth/login', async (c) => {
  const limitKey = `login:${getClientIp(c.req.raw)}`;
  const limit = await checkRateLimit(c.env, limitKey);
  if (!limit.allowed) {
    c.header('Retry-After', String(limit.retryAfterSeconds));
    return c.json({ error: limit.error }, 429);
  }

  const body = await c.req
    .json<{ email?: string; password?: string }>()
    .catch(() => null);
  const email = body?.email?.trim().toLowerCase() ?? '';
  const password = body?.password ?? '';

  if (!email || !password) {
    return c.json({ error: 'Ingresa correo y contraseña.' }, 400);
  }

  const row = await c.env.DB.prepare(
    'SELECT id, name, email, password_hash, password_salt, avatar_url FROM users WHERE email = ?',
  )
    .bind(email)
    .first<{
      id: string;
      name: string;
      email: string;
      password_hash: string;
      password_salt: string;
      avatar_url: string | null;
    }>();

  if (row && !row.password_hash) {
    return c.json(
      {
        error:
          'Esta cuenta usa inicio de sesión con Google. Pulsa "Continuar con Google".',
      },
      401,
    );
  }

  const valid = row ? await verifyPassword(password, row.password_hash, row.password_salt) : false;
  if (!row || !valid) {
    const fail = await recordFailedAttempt(c.env, limitKey);
    if (fail.locked) {
      c.header('Retry-After', String(fail.retryAfterSeconds));
      return c.json(
        { error: `Cuenta bloqueada temporalmente. Espera ${fail.retryAfterSeconds}s.` },
        429,
      );
    }
    return c.json(
      { error: `Correo o contraseña incorrectos. Intentos restantes: ${fail.remaining}.` },
      401,
    );
  }

  await clearFailedAttempts(c.env, limitKey);
  const sessionToken = await createSession(c.env, row.id);
  const isHttps = new URL(c.req.url).protocol === 'https:';
  c.header('Set-Cookie', buildSessionCookie(sessionToken, isHttps));

  const user: AuthUser = {
    id: row.id,
    name: row.name,
    email: row.email,
    avatarUrl: row.avatar_url ?? null,
  };
  return c.json({ user });
});

app.get('/api/auth/google/start', async (c) => {
  const reqUrl = new URL(c.req.url);
  const isHttps = reqUrl.protocol === 'https:';
  const returnTo = sanitizeReturnTo(c.req.query('returnTo'));

  const buildErrorRedirect = (code: string) => {
    const target = new URL(returnTo, reqUrl.origin);
    target.searchParams.delete('auth');
    target.searchParams.set('authError', code);
    return `${target.pathname}${target.search}`;
  };

  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) {
    return c.redirect(buildErrorRedirect('google_not_configured'), 302);
  }

  const state = generateOAuthState();
  const { codeVerifier, codeChallenge } = await generatePkcePair();
  const redirectUri = `${reqUrl.origin}/api/auth/google/callback`;

  const googleAuthUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  googleAuthUrl.searchParams.set('client_id', c.env.GOOGLE_CLIENT_ID);
  googleAuthUrl.searchParams.set('redirect_uri', redirectUri);
  googleAuthUrl.searchParams.set('response_type', 'code');
  googleAuthUrl.searchParams.set('scope', 'openid email profile');
  googleAuthUrl.searchParams.set('state', state);
  googleAuthUrl.searchParams.set('code_challenge', codeChallenge);
  googleAuthUrl.searchParams.set('code_challenge_method', 'S256');
  googleAuthUrl.searchParams.set('prompt', 'select_account');

  c.header(
    'Set-Cookie',
    buildGoogleOAuthCookie({ state, codeVerifier, returnTo }, isHttps),
  );
  return c.redirect(googleAuthUrl.toString(), 302);
});

app.get('/api/auth/google/callback', async (c) => {
  const reqUrl = new URL(c.req.url);
  const isHttps = reqUrl.protocol === 'https:';
  const oauthCookie = parseGoogleOAuthCookie(c.req.header('Cookie') ?? null);
  const returnTo = sanitizeReturnTo(oauthCookie?.returnTo);

  const buildRedirectTarget = (key: 'auth' | 'authError', value: string) => {
    const u = new URL(returnTo, reqUrl.origin);
    u.searchParams.delete('auth');
    u.searchParams.delete('authError');
    u.searchParams.set(key, value);
    return `${u.pathname}${u.search}`;
  };

  const redirectWithError = (code: string) => {
    c.header('Set-Cookie', buildClearGoogleOAuthCookie(isHttps), { append: true });
    return c.redirect(buildRedirectTarget('authError', code), 302);
  };

  const oauthError = c.req.query('error');
  if (oauthError) {
    return redirectWithError(
      oauthError === 'access_denied' ? 'google_cancelled' : 'google_failed',
    );
  }

  const code = c.req.query('code');
  const state = c.req.query('state');
  if (!oauthCookie || !code || !state || !(await constantTimeEquals(state, oauthCookie.state))) {
    return redirectWithError('google_state_mismatch');
  }

  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) {
    return redirectWithError('google_not_configured');
  }

  const redirectUri = `${reqUrl.origin}/api/auth/google/callback`;
  let accessToken = '';
  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: c.env.GOOGLE_CLIENT_ID,
        client_secret: c.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        code_verifier: oauthCookie.codeVerifier,
      }),
    });
    if (!tokenRes.ok) {
      return redirectWithError('google_token_error');
    }
    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      return redirectWithError('google_token_error');
    }
    accessToken = tokenData.access_token;
  } catch {
    return redirectWithError('google_token_error');
  }

  let profile: {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };
  try {
    const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!profileRes.ok) {
      return redirectWithError('google_profile_error');
    }
    profile = (await profileRes.json()) as typeof profile;
  } catch {
    return redirectWithError('google_profile_error');
  }

  if (!profile.sub || !profile.email) {
    return redirectWithError('google_profile_error');
  }
  if (profile.email_verified !== true) {
    return redirectWithError('google_unverified_email');
  }

  const googleSub = profile.sub.trim();
  const email = profile.email.trim().toLowerCase();
  const name = (profile.name?.trim() || email.split('@')[0]).slice(0, 50);
  const avatarUrl = profile.picture?.trim() || null;

  let userId = '';
  const existingBySub = await c.env.DB.prepare(
    'SELECT id, avatar_url FROM users WHERE google_sub = ?',
  )
    .bind(googleSub)
    .first<{ id: string; avatar_url: string | null }>();

  if (existingBySub) {
    userId = existingBySub.id;
    if (avatarUrl && existingBySub.avatar_url !== avatarUrl) {
      await c.env.DB.prepare('UPDATE users SET avatar_url = ? WHERE id = ?')
        .bind(avatarUrl, userId)
        .run();
    }
  } else {
    const existingByEmail = await c.env.DB.prepare(
      'SELECT id FROM users WHERE email = ?',
    )
      .bind(email)
      .first<{ id: string }>();

    if (existingByEmail) {
      userId = existingByEmail.id;
      await c.env.DB.prepare(
        'UPDATE users SET google_sub = ?, avatar_url = COALESCE(?, avatar_url) WHERE id = ?',
      )
        .bind(googleSub, avatarUrl, userId)
        .run();
    } else {
      userId = crypto.randomUUID();
      await c.env.DB.prepare(
        `INSERT INTO users (id, name, email, password_hash, password_salt, google_sub, avatar_url, created_at)
         VALUES (?, ?, ?, '', '', ?, ?, ?)`,
      )
        .bind(userId, name, email, googleSub, avatarUrl, Date.now())
        .run();
    }
  }

  const sessionToken = await createSession(c.env, userId);
  c.header('Set-Cookie', buildSessionCookie(sessionToken, isHttps), { append: true });
  c.header('Set-Cookie', buildClearGoogleOAuthCookie(isHttps), { append: true });
  return c.redirect(buildRedirectTarget('auth', 'google'), 302);
});

app.post('/api/auth/logout', async (c) => {
  await deleteSession(c.env, c.req.raw);
  const isHttps = new URL(c.req.url).protocol === 'https:';
  c.header('Set-Cookie', buildClearSessionCookie(isHttps));
  return c.json({ ok: true });
});

app.post('/api/auth/verify', async (c) => {
  const body = await c.req.json<{ slug?: string }>().catch(() => null);
  if (body?.slug) {
    const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
      .bind(body.slug)
      .first<TournamentDbRow>();
    if (!tournament) {
      return c.json({ error: 'Torneo no encontrado.' }, 404);
    }
    const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
    if (access.role !== 'NONE') {
      return c.json({ ok: true, role: access.role, slug: tournament.slug });
    }
    if (access.pinError) {
      if (access.pinError.retryAfterSeconds) {
        c.header('Retry-After', String(access.pinError.retryAfterSeconds));
      }
      return c.json({ error: access.pinError.error }, access.pinError.status);
    }
    return c.json({ error: 'PIN inválido para este torneo.' }, 401);
  }

  const key = `pin:${getClientIp(c.req.raw)}`;
  const limit = await checkRateLimit(c.env, key);
  if (!limit.allowed) {
    c.header('Retry-After', String(limit.retryAfterSeconds));
    return c.json({ error: limit.error }, 429);
  }

  const providedPin = c.req.header('X-Referee-Pin')?.trim() ?? '';
  if (providedPin.length > 0) {
    const { results } = await c.env.DB.prepare(
      'SELECT slug, referee_pin FROM tournaments WHERE referee_pin IS NOT NULL ORDER BY created_at DESC',
    ).all<{ slug: string; referee_pin: string }>();

    for (const row of results) {
      if (row.referee_pin && (await constantTimeEquals(providedPin, row.referee_pin))) {
        await clearFailedAttempts(c.env, key);
        return c.json({ ok: true, role: 'REFEREE', slug: row.slug });
      }
    }

    if (c.env.REFEREE_PIN && (await constantTimeEquals(providedPin, c.env.REFEREE_PIN))) {
      await clearFailedAttempts(c.env, key);
      return c.json({ ok: true, role: 'ORGANIZER' });
    }
  }

  const fail = await recordFailedAttempt(c.env, key);
  if (fail.locked) {
    c.header('Retry-After', String(fail.retryAfterSeconds));
    return c.json(
      { error: `PIN bloqueado temporalmente por seguridad. Espera ${fail.retryAfterSeconds}s.` },
      429,
    );
  }
  return c.json({ error: `PIN de torneo inválido. Intentos restantes: ${fail.remaining}.` }, 401);
});

// --- AI Roster Extraction (Excel/CSV text or Photo) ---

app.post('/api/ai/parse-roster', async (c) => {
  const user = await getSessionUser(c.env, c.req.raw);
  if (!user) {
    const pinHeader = c.req.header('X-Referee-Pin');
    if (!pinHeader) {
      return c.json({ error: 'Inicia sesión para usar el importador inteligente.' }, 401);
    }
    const auth = await verifyRefereePin(c.env, c.req.raw, pinHeader);
    if (!auth.ok) {
      if (auth.retryAfterSeconds) c.header('Retry-After', String(auth.retryAfterSeconds));
      return c.json({ error: auth.error }, auth.status);
    }
  }

  const form = await c.req.formData().catch(() => null);
  if (!form) {
    return c.json({ error: 'Envía un archivo o texto válido.' }, 400);
  }

  const image = form.get('image');
  if (image && typeof image !== 'string' && image.size > 0) {
    if (!ALLOWED_IMAGE_TYPES[image.type]) {
      return c.json({ error: 'La imagen debe ser PNG, JPEG o WebP.' }, 400);
    }
    if (image.size > MAX_ROSTER_IMAGE_BYTES) {
      return c.json({ error: 'La imagen no debe superar los 4 MB.' }, 400);
    }
    const bytes = await image.arrayBuffer();
    const parsed = await extractRosterFromImage(c.env, bytes, image.type);
    return c.json(parsed);
  }

  const text = String(form.get('text') ?? '').trim();
  if (!text) {
    return c.json({ error: 'Adjunta una foto o pega/carga el contenido del Excel.' }, 400);
  }

  const parsed = await extractRosterFromText(c.env, text);
  return c.json(parsed);
});

// --- Tournaments CRUD & Access ---

app.get('/api/tournaments', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, slug, name, game, format, rules_json, status, organizer_id, require_invite, created_at
     FROM tournaments
     ORDER BY created_at DESC`,
  ).all<Tournament>();
  c.header('Cache-Control', 'no-store');
  return c.json({ tournaments: results });
});

app.post('/api/tournaments', async (c) => {
  const user = await getSessionUser(c.env, c.req.raw);
  if (!user) {
    const pinHeader = c.req.header('X-Referee-Pin');
    if (!pinHeader) {
      return c.json({ error: 'Inicia sesión para crear un torneo.' }, 401);
    }
    const auth = await verifyRefereePin(c.env, c.req.raw, pinHeader);
    if (!auth.ok) {
      if (auth.retryAfterSeconds) c.header('Retry-After', String(auth.retryAfterSeconds));
      return c.json({ error: auth.error }, auth.status);
    }
  }

  const body = await c.req
    .json<{
      name?: string;
      game?: string;
      slug?: string;
      format?: TournamentFormat;
      rules?: Partial<TournamentRules>;
      requireInvite?: boolean;
      initialTeams?: string[];
    }>()
    .catch(() => null);

  const name = body?.name?.trim() ?? '';
  const game = body?.game?.trim() ?? '';
  if (name.length < 3 || game.length < 2) {
    return c.json({ error: 'Nombre del torneo y juego/deporte son obligatorios.' }, 400);
  }

  const format: TournamentFormat =
    body?.format && VALID_FORMATS.has(body.format) ? body.format : 'SINGLE_ELIM';

  const rules: TournamentRules = {
    bestOf:
      body?.rules?.bestOf === 3 || body?.rules?.bestOf === 5
        ? body.rules.bestOf
        : DEFAULT_RULES.bestOf,
    finalBestOf:
      body?.rules?.finalBestOf === 3 || body?.rules?.finalBestOf === 5
        ? body.rules.finalBestOf
        : body?.rules?.bestOf === 3 || body?.rules?.bestOf === 5
          ? body.rules.bestOf
          : DEFAULT_RULES.finalBestOf,
    allowDraws: Boolean(body?.rules?.allowDraws),
    winPoints:
      typeof body?.rules?.winPoints === 'number' && body.rules.winPoints > 0
        ? body.rules.winPoints
        : DEFAULT_RULES.winPoints,
    drawPoints:
      typeof body?.rules?.drawPoints === 'number' && body.rules.drawPoints >= 0
        ? body.rules.drawPoints
        : DEFAULT_RULES.drawPoints,
    groupCount: body?.rules?.groupCount === 1 ? 1 : 2,
  };

  const baseSlug = slugify(body?.slug?.trim() || name) || `torneo-${Date.now()}`;
  const existing = await c.env.DB.prepare('SELECT id FROM tournaments WHERE slug = ?')
    .bind(baseSlug)
    .first();
  const slug = existing ? `${baseSlug}-${Math.floor(100 + Math.random() * 900)}` : baseSlug;

  const refereePin = generateSixDigitPin();
  const requireInvite = body?.requireInvite === false ? 0 : 1;
  const now = Date.now();

  const tournamentRow: TournamentDbRow = {
    id: crypto.randomUUID(),
    slug,
    name,
    game,
    format,
    rules_json: JSON.stringify(rules),
    status: 'OPEN',
    organizer_id: user?.id ?? null,
    require_invite: requireInvite,
    referee_pin: refereePin,
    created_at: now,
  };

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO tournaments (
        id, slug, name, game, format, rules_json, status,
        organizer_id, referee_pin, require_invite, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      tournamentRow.id,
      tournamentRow.slug,
      tournamentRow.name,
      tournamentRow.game,
      tournamentRow.format,
      tournamentRow.rules_json,
      tournamentRow.status,
      tournamentRow.organizer_id,
      tournamentRow.referee_pin,
      tournamentRow.require_invite,
      tournamentRow.created_at,
    ),
  ];

  const initialTeams = Array.isArray(body?.initialTeams)
    ? cleanTeamList(body.initialTeams)
    : [];

  initialTeams.forEach((teamName, idx) => {
    statements.push(
      c.env.DB.prepare(
        `INSERT OR IGNORE INTO participants (id, tournament_id, name, seed, logo_key, moderation_status, created_at)
         VALUES (?, ?, ?, ?, NULL, 'APPROVED', ?)`,
      ).bind(crypto.randomUUID(), tournamentRow.id, teamName, idx + 1, now + idx),
    );
  });

  await c.env.DB.batch(statements);

  return c.json(
    {
      tournament: toPublicTournament(tournamentRow),
      refereePin,
      teamsImported: initialTeams.length,
    },
    201,
  );
});

app.all('/api/tournaments', (c) => {
  c.header('Allow', 'GET, POST');
  return c.json({ error: 'Método no permitido.' }, 405);
});

app.get('/api/tournaments/mine', async (c) => {
  const user = await getSessionUser(c.env, c.req.raw);
  if (!user) {
    c.header('Cache-Control', 'no-store');
    return c.json({ tournaments: [] });
  }

  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.slug, t.name, t.game, t.format, t.rules_json, t.status,
            t.organizer_id, t.require_invite, t.created_at,
            CASE WHEN t.organizer_id = ? THEN 'ORGANIZER' ELSE 'REFEREE' END AS my_role
     FROM tournaments t
     WHERE t.organizer_id = ?
        OR EXISTS (
          SELECT 1 FROM tournament_referees tr
          WHERE tr.tournament_id = t.id AND tr.user_id = ?
        )
     ORDER BY t.created_at DESC`,
  )
    .bind(user.id, user.id, user.id)
    .all<ManagedTournament>();

  c.header('Cache-Control', 'no-store');
  return c.json({ tournaments: results });
});

app.get('/api/tournaments/:slug', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare(
    `SELECT id, slug, name, game, format, rules_json, status, organizer_id, require_invite, created_at
     FROM tournaments WHERE slug = ?`,
  )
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

app.get('/api/tournaments/:slug/access', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  let referees: { id: string; name: string; email: string }[] = [];

  if (access.role === 'ORGANIZER') {
    const { results } = await c.env.DB.prepare(
      `SELECT u.id, u.name, u.email
       FROM tournament_referees tr
       JOIN users u ON u.id = tr.user_id
       WHERE tr.tournament_id = ?
       ORDER BY tr.created_at ASC`,
    )
      .bind(tournament.id)
      .all<{ id: string; name: string; email: string }>();
    referees = results;
  }

  return c.json({
    role: access.role,
    refereePin: access.role === 'ORGANIZER' ? tournament.referee_pin : null,
    referees,
  });
});

app.post('/api/tournaments/:slug/referee-pin/rotate', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }

  const nextPin = generateSixDigitPin();
  await c.env.DB.prepare('UPDATE tournaments SET referee_pin = ? WHERE id = ?')
    .bind(nextPin, tournament.id)
    .run();

  return c.json({ refereePin: nextPin });
});

app.delete('/api/tournaments/:slug', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }

  const [logosRes, evidenceRes] = await c.env.DB.batch([
    c.env.DB.prepare(
      'SELECT logo_key FROM participants WHERE tournament_id = ? AND logo_key IS NOT NULL',
    ).bind(tournament.id),
    c.env.DB.prepare(
      'SELECT evidence_key FROM matches WHERE tournament_id = ? AND evidence_key IS NOT NULL',
    ).bind(tournament.id),
  ]);

  const r2Keys: string[] = [];
  for (const row of (logosRes.results ?? []) as { logo_key: string }[]) {
    if (row.logo_key) r2Keys.push(row.logo_key);
  }
  for (const row of (evidenceRes.results ?? []) as { evidence_key: string }[]) {
    if (row.evidence_key) r2Keys.push(row.evidence_key);
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      'UPDATE matches SET next_match_id = NULL, loser_next_match_id = NULL WHERE tournament_id = ?',
    ).bind(tournament.id),
    c.env.DB.prepare('DELETE FROM invite_tokens WHERE tournament_id = ?').bind(tournament.id),
    c.env.DB.prepare('DELETE FROM tournament_referees WHERE tournament_id = ?').bind(
      tournament.id,
    ),
    c.env.DB.prepare('DELETE FROM chronicles WHERE tournament_id = ?').bind(tournament.id),
    c.env.DB.prepare('DELETE FROM matches WHERE tournament_id = ?').bind(tournament.id),
    c.env.DB.prepare('DELETE FROM participants WHERE tournament_id = ?').bind(tournament.id),
    c.env.DB.prepare('DELETE FROM tournaments WHERE id = ?').bind(tournament.id),
  ]);

  if (r2Keys.length > 0) {
    c.executionCtx.waitUntil(Promise.all(r2Keys.map((k) => c.env.R2.delete(k))));
  }

  return c.json({ ok: true });
});

// --- Single-Use Invites & Referee Management ---

app.get('/api/tournaments/:slug/invites', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();
  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT
       i.token,
       i.tournament_id,
       i.kind,
       i.label,
       i.used_at,
       i.used_by_id,
       i.created_at,
       CASE
         WHEN i.kind = 'TEAM' THEN p.name
         WHEN i.kind = 'REFEREE' THEN u.name
         ELSE NULL
       END AS used_by_name
     FROM invite_tokens i
     LEFT JOIN participants p ON i.kind = 'TEAM' AND p.id = i.used_by_id
     LEFT JOIN users u ON i.kind = 'REFEREE' AND u.id = i.used_by_id
     WHERE i.tournament_id = ?
     ORDER BY i.created_at DESC`,
  )
    .bind(tournament.id)
    .all<InviteTokenItem>();

  return c.json({ invites: results });
});

app.post('/api/tournaments/:slug/invites', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();
  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }

  const body = await c.req
    .json<{ kind?: 'TEAM' | 'REFEREE'; count?: number; label?: string }>()
    .catch(() => null);
  const kind = body?.kind === 'REFEREE' ? 'REFEREE' : 'TEAM';
  const count = Math.min(20, Math.max(1, Number(body?.count) || 1));
  const label = body?.label?.trim().slice(0, 40) || null;
  const now = Date.now();

  const created: InviteTokenItem[] = [];
  const statements: D1PreparedStatement[] = [];

  for (let i = 0; i < count; i++) {
    const token = randomTokenHex(12);
    created.push({
      token,
      tournament_id: tournament.id,
      kind,
      label,
      used_at: null,
      used_by_id: null,
      created_at: now + i,
    });
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO invite_tokens (token, tournament_id, kind, label, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(token, tournament.id, kind, label, access.user?.id ?? null, now + i),
    );
  }

  await c.env.DB.batch(statements);
  return c.json({ invites: created }, 201);
});

app.delete('/api/tournaments/:slug/invites/:token', async (c) => {
  const slug = c.req.param('slug');
  const token = c.req.param('token');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();
  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }

  await c.env.DB.prepare(
    'DELETE FROM invite_tokens WHERE token = ? AND tournament_id = ? AND used_at IS NULL',
  )
    .bind(token, tournament.id)
    .run();

  return c.json({ ok: true });
});

app.get('/api/tournaments/:slug/invites/:token/check', async (c) => {
  const slug = c.req.param('slug');
  const token = c.req.param('token');

  const row = await c.env.DB.prepare(
    `SELECT i.kind, i.label, i.used_at, i.expires_at, t.name AS tournament_name, t.status
     FROM invite_tokens i
     JOIN tournaments t ON t.id = i.tournament_id
     WHERE t.slug = ? AND i.token = ?`,
  )
    .bind(slug, token)
    .first<{
      kind: 'TEAM' | 'REFEREE';
      label: string | null;
      used_at: number | null;
      expires_at: number | null;
      tournament_name: string;
      status: string;
    }>();

  if (!row) {
    return c.json({ valid: false, used: false, reason: 'Enlace no encontrado.' });
  }

  const used = row.used_at !== null;
  const expired = row.expires_at !== null && row.expires_at <= Date.now();
  return c.json({
    valid: !used && !expired,
    used,
    expired,
    kind: row.kind,
    label: row.label,
    tournamentName: row.tournament_name,
    tournamentStatus: row.status,
  });
});

app.post('/api/tournaments/:slug/referees', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();
  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }

  const body = await c.req.json<{ email?: string }>().catch(() => null);
  const email = body?.email?.trim().toLowerCase() ?? '';
  if (!email) {
    return c.json({ error: 'Ingresa el correo del usuario a asignar.' }, 400);
  }

  const targetUser = await c.env.DB.prepare(
    'SELECT id, name, email FROM users WHERE email = ?',
  )
    .bind(email)
    .first<AuthUser>();
  if (!targetUser) {
    return c.json(
      { error: 'No existe una cuenta registrada con ese correo. Comparte un enlace de árbitro.' },
      404,
    );
  }
  if (tournament.organizer_id && targetUser.id === tournament.organizer_id) {
    return c.json({ error: 'El organizador ya tiene permisos de árbitro en su torneo.' }, 400);
  }

  await c.env.DB.prepare(
    'INSERT OR IGNORE INTO tournament_referees (tournament_id, user_id, created_at) VALUES (?, ?, ?)',
  )
    .bind(tournament.id, targetUser.id, Date.now())
    .run();

  return c.json({ referee: targetUser }, 201);
});

app.delete('/api/tournaments/:slug/referees/:userId', async (c) => {
  const slug = c.req.param('slug');
  const userId = c.req.param('userId');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();
  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }

  await c.env.DB.prepare(
    'DELETE FROM tournament_referees WHERE tournament_id = ? AND user_id = ?',
  )
    .bind(tournament.id, userId)
    .run();

  return c.json({ ok: true });
});

app.post('/api/tournaments/:slug/referees/accept', async (c) => {
  const user = await getSessionUser(c.env, c.req.raw);
  if (!user) {
    return c.json({ error: 'Inicia sesión para aceptar la invitación de árbitro.' }, 401);
  }

  const slug = c.req.param('slug');
  const body = await c.req.json<{ token?: string }>().catch(() => null);
  const token = body?.token?.trim() ?? '';
  if (!token) {
    return c.json({ error: 'Falta el código de invitación.' }, 400);
  }

  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();
  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const now = Date.now();
  const batchRes = await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO tournament_referees (tournament_id, user_id, created_at)
       SELECT ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM invite_tokens
         WHERE token = ? AND tournament_id = ? AND kind = 'REFEREE' AND used_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?)
       )`,
    ).bind(tournament.id, user.id, now, token, tournament.id, now),
    c.env.DB.prepare(
      `UPDATE invite_tokens
       SET used_at = ?, used_by_id = ?
       WHERE token = ? AND tournament_id = ? AND kind = 'REFEREE' AND used_at IS NULL`,
    ).bind(now, user.id, token, tournament.id),
  ]);

  if ((batchRes[1]?.meta?.changes ?? 0) === 0) {
    return c.json(
      { error: 'Este enlace de invitación para árbitro ya fue utilizado o no es válido.' },
      410,
    );
  }

  return c.json({ ok: true });
});

// --- Participant Registration (Public with optional/required single-use invite + Bulk/Manual) ---

app.post('/api/tournaments/:slug/participants', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();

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
  const inviteToken = String(form.get('invite_token') ?? '').trim();
  const logoEntry = form.get('logo');

  if (tournament.require_invite === 1 && !inviteToken) {
    return c.json(
      { error: 'Este torneo requiere un enlace de invitación de un solo uso.' },
      403,
    );
  }

  if (inviteToken) {
    const inviteCheck = await c.env.DB.prepare(
      `SELECT used_at, expires_at FROM invite_tokens
       WHERE token = ? AND tournament_id = ? AND kind = 'TEAM'`,
    )
      .bind(inviteToken, tournament.id)
      .first<{ used_at: number | null; expires_at: number | null }>();

    if (
      !inviteCheck ||
      inviteCheck.used_at !== null ||
      (inviteCheck.expires_at !== null && inviteCheck.expires_at <= Date.now())
    ) {
      return c.json(
        { error: 'Este enlace de invitación ya fue utilizado o no es válido.' },
        410,
      );
    }
  }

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
    const ext = ALLOWED_IMAGE_TYPES[logoEntry.type];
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

  const now = Date.now();

  try {
    if (inviteToken) {
      // Atomic single-use redemption: only inserts & burns token if unused
      const batchRes = await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO participants (id, tournament_id, name, seed, logo_key, moderation_status, created_at)
           SELECT ?, ?, ?, COALESCE((SELECT MAX(seed) FROM participants WHERE tournament_id = ?), 0) + 1, ?, 'APPROVED', ?
           WHERE EXISTS (
             SELECT 1 FROM invite_tokens
             WHERE token = ? AND tournament_id = ? AND kind = 'TEAM' AND used_at IS NULL
               AND (expires_at IS NULL OR expires_at > ?)
           )`,
        ).bind(
          participantId,
          tournament.id,
          name,
          tournament.id,
          logoKey,
          now,
          inviteToken,
          tournament.id,
          now,
        ),
        c.env.DB.prepare(
          `UPDATE invite_tokens
           SET used_at = ?, used_by_id = ?
           WHERE token = ? AND tournament_id = ? AND kind = 'TEAM' AND used_at IS NULL
             AND EXISTS (SELECT 1 FROM participants WHERE id = ?)`,
        ).bind(now, participantId, inviteToken, tournament.id, participantId),
      ]);

      if ((batchRes[0]?.meta?.changes ?? 0) === 0) {
        if (logoKey) c.executionCtx.waitUntil(c.env.R2.delete(logoKey));
        return c.json(
          { error: 'Este enlace de invitación ya fue utilizado o expiró.' },
          410,
        );
      }
    } else {
      await c.env.DB.prepare(
        `INSERT INTO participants (id, tournament_id, name, seed, logo_key, moderation_status, created_at)
         VALUES (?, ?, ?, COALESCE((SELECT MAX(seed) FROM participants WHERE tournament_id = ?), 0) + 1, ?, 'APPROVED', ?)`,
      )
        .bind(participantId, tournament.id, name, tournament.id, logoKey, now)
        .run();
    }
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

  const inserted = await c.env.DB.prepare('SELECT * FROM participants WHERE id = ?')
    .bind(participantId)
    .first<Participant>();

  return c.json({ participant: inserted, moderationSource: moderation.source }, 201);
});

app.post('/api/tournaments/:slug/participants/manual', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }
  if (tournament.status !== 'OPEN') {
    return c.json({ error: 'Las inscripciones están cerradas porque el torneo ya inició.' }, 409);
  }

  const body = await c.req.json<{ name?: string }>().catch(() => null);
  const name = body?.name?.trim() ?? '';

  const moderation = await moderateTeamName(c.env, name);
  if (!moderation.allowed) {
    return c.json({ error: moderation.reason }, 400);
  }

  const countRow = await c.env.DB.prepare(
    'SELECT COALESCE(MAX(seed), 0) AS max_seed FROM participants WHERE tournament_id = ?',
  )
    .bind(tournament.id)
    .first<{ max_seed: number }>();
  const nextSeed = (countRow?.max_seed ?? 0) + 1;
  const participantId = crypto.randomUUID();
  const now = Date.now();

  try {
    await c.env.DB.prepare(
      `INSERT INTO participants (id, tournament_id, name, seed, logo_key, moderation_status, created_at)
       VALUES (?, ?, ?, ?, NULL, 'APPROVED', ?)`,
    )
      .bind(participantId, tournament.id, name, nextSeed, now)
      .run();
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message.includes('UNIQUE')) {
      return c.json({ error: 'Ya existe un equipo con ese nombre en este torneo.' }, 409);
    }
    return c.json({ error: 'No se pudo registrar el equipo.' }, 500);
  }

  return c.json(
    {
      participant: {
        id: participantId,
        tournament_id: tournament.id,
        name,
        seed: nextSeed,
        logo_key: null,
        moderation_status: 'APPROVED',
        created_at: now,
      },
    },
    201,
  );
});

app.post('/api/tournaments/:slug/participants/bulk', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }
  if (tournament.status !== 'OPEN') {
    return c.json({ error: 'Las inscripciones están cerradas porque el torneo ya inició.' }, 409);
  }

  const body = await c.req.json<{ names?: string[] }>().catch(() => null);
  const names = Array.isArray(body?.names) ? cleanTeamList(body.names) : [];
  if (names.length === 0) {
    return c.json({ error: 'No hay nombres válidos para importar.' }, 400);
  }

  const countRow = await c.env.DB.prepare(
    'SELECT COALESCE(MAX(seed), 0) AS max_seed FROM participants WHERE tournament_id = ?',
  )
    .bind(tournament.id)
    .first<{ max_seed: number }>();
  let seedCounter = (countRow?.max_seed ?? 0) + 1;
  const now = Date.now();

  const statements = names.map((teamName, idx) =>
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO participants (id, tournament_id, name, seed, logo_key, moderation_status, created_at)
       VALUES (?, ?, ?, ?, NULL, 'APPROVED', ?)`,
    ).bind(crypto.randomUUID(), tournament.id, teamName, seedCounter++, now + idx),
  );

  const results = await c.env.DB.batch(statements);
  const inserted = results.reduce((sum, r) => sum + (r.meta?.changes ?? 0), 0);

  return c.json({ ok: true, inserted, skipped: names.length - inserted }, 201);
});

async function serveImmutableR2Object(
  c: { env: Env; req: { path: string }; json: Function },
  prefix: string,
) {
  const key = c.req.path.replace(new RegExp(`^/api/${prefix}/`), '');
  if (!key || !key.startsWith(`${prefix}/`) || key.includes('..')) {
    return c.json({ error: 'Archivo inválido.' }, 400);
  }

  const object = await c.env.R2.get(key);
  if (!object) {
    return c.json({ error: 'Archivo no encontrado.' }, 404);
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('ETag', object.httpEtag);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');

  return new Response(object.body, { status: 200, headers });
}

app.get('/api/logos/*', (c) => serveImmutableR2Object(c, 'logos'));
app.get('/api/evidence/*', (c) => serveImmutableR2Object(c, 'evidence'));

// --- Organizer Lifecycle Controls ---

app.post('/api/tournaments/:slug/seed', async (c) => {
  if (c.env.ENVIRONMENT === 'production') {
    return c.json({ error: 'Los datos demo están deshabilitados en producción.' }, 403);
  }

  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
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
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }
  if (tournament.status !== 'OPEN') {
    return c.json({ error: 'El torneo ya fue iniciado.' }, 409);
  }

  const { results: participants } = await c.env.DB.prepare(
    `SELECT * FROM participants
     WHERE tournament_id = ? AND moderation_status = 'APPROVED'
     ORDER BY seed ASC, created_at ASC`,
  )
    .bind(tournament.id)
    .all<Participant>();

  const rules = parseTournamentRules(tournament.rules_json);
  const format = tournament.format || 'SINGLE_ELIM';

  if (format === 'DOUBLE_ELIM' && participants.length < 4) {
    return c.json(
      { error: 'Doble Eliminación (Upper / Lower) requiere al menos 4 equipos.' },
      400,
    );
  }
  if ((format === 'GROUPS_SINGLE_ELIM' || format === 'GROUPS_DOUBLE_ELIM') && participants.length < 4) {
    return c.json(
      { error: 'Los torneos con Fase de Grupos y Playoffs requieren al menos 4 equipos.' },
      400,
    );
  }
  if (participants.length < 2) {
    return c.json({ error: 'Se necesitan al menos 2 equipos aprobados para iniciar.' }, 400);
  }

  let matches: Match[];
  if (format === 'SINGLE_ELIM') {
    matches = generateSingleEliminationBracket(tournament.id, participants);
  } else if (format === 'DOUBLE_ELIM') {
    matches = generateDoubleEliminationBracket(tournament.id, participants);
  } else {
    matches = generateRoundRobinStage(tournament.id, participants, rules.groupCount);
  }

  const insertStatements = matches.map((m) => buildInsertMatchStatement(c.env.DB, m));
  const updateTournament = c.env.DB.prepare(
    `UPDATE tournaments SET status = 'IN_PROGRESS' WHERE id = ? AND status = 'OPEN'`,
  ).bind(tournament.id);

  await c.env.DB.batch([...insertStatements, updateTournament]);

  return c.json({ ok: true, matchesGenerated: matches.length });
});

app.post('/api/tournaments/:slug/advance-playoffs', async (c) => {
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }
  if (tournament.format !== 'GROUPS_SINGLE_ELIM' && tournament.format !== 'GROUPS_DOUBLE_ELIM') {
    return c.json({ error: 'Este torneo no tiene etapa de Playoffs tras grupos.' }, 400);
  }
  if (tournament.status !== 'IN_PROGRESS') {
    return c.json({ error: 'El torneo debe estar en curso para generar Playoffs.' }, 409);
  }

  const [participantsRes, matchesRes] = await c.env.DB.batch([
    c.env.DB.prepare(
      'SELECT * FROM participants WHERE tournament_id = ? ORDER BY seed ASC, created_at ASC',
    ).bind(tournament.id),
    c.env.DB.prepare(
      'SELECT * FROM matches WHERE tournament_id = ? ORDER BY round ASC, match_number ASC',
    ).bind(tournament.id),
  ]);

  const participants = (participantsRes.results ?? []) as Participant[];
  const existingMatches = (matchesRes.results ?? []) as Match[];

  const groupMatches = existingMatches.filter((m) => m.stage === 'GROUP');
  const playoffMatches = existingMatches.filter((m) => m.stage !== 'GROUP');

  if (playoffMatches.length > 0) {
    return c.json({ error: 'Los Playoffs ya fueron generados para este torneo.' }, 409);
  }
  if (groupMatches.length === 0 || groupMatches.some((m) => m.status === 'PENDING')) {
    return c.json(
      { error: 'Completa todos los partidos de la Fase de Grupos antes de pasar a Playoffs.' },
      409,
    );
  }

  const rules = parseTournamentRules(tournament.rules_json);
  const groupStandings = computeGroupStandings(participants, existingMatches, rules);
  const generated = generateGroupPlayoffsBracket(
    tournament.id,
    tournament.format,
    groupStandings,
  );

  await c.env.DB.batch(generated.map((m) => buildInsertMatchStatement(c.env.DB, m)));
  return c.json({ ok: true, matchesGenerated: generated.length });
});

app.delete('/api/tournaments/:slug/participants/:participantId', async (c) => {
  const slug = c.req.param('slug');
  const participantId = c.req.param('participantId');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }
  if (tournament.status !== 'OPEN') {
    return c.json({ error: 'No se pueden eliminar equipos una vez iniciado el torneo.' }, 409);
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
  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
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

  const slug = c.req.param('slug');
  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE slug = ?')
    .bind(slug)
    .first<TournamentDbRow>();

  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER') {
    return requireOrganizerResponse(c, access);
  }

  const { results: evRows } = await c.env.DB.prepare(
    'SELECT evidence_key FROM matches WHERE tournament_id = ? AND evidence_key IS NOT NULL',
  )
    .bind(tournament.id)
    .all<{ evidence_key: string }>();

  await c.env.DB.batch([
    c.env.DB.prepare(
      'UPDATE matches SET next_match_id = NULL, loser_next_match_id = NULL WHERE tournament_id = ?',
    ).bind(tournament.id),
    c.env.DB.prepare('DELETE FROM chronicles WHERE tournament_id = ?').bind(tournament.id),
    c.env.DB.prepare('DELETE FROM matches WHERE tournament_id = ?').bind(tournament.id),
    c.env.DB.prepare("UPDATE tournaments SET status = 'OPEN' WHERE id = ?").bind(tournament.id),
  ]);

  if (evRows.length > 0) {
    c.executionCtx.waitUntil(Promise.all(evRows.map((r) => c.env.R2.delete(r.evidence_key))));
  }

  return c.json({ ok: true });
});

// --- Referee Endpoints (Organizer OR Assigned Referee) ---

app.post('/api/matches/:id/evidence', async (c) => {
  const matchId = c.req.param('id');
  const match = await c.env.DB.prepare('SELECT * FROM matches WHERE id = ?')
    .bind(matchId)
    .first<Match>();

  if (!match) {
    return c.json({ error: 'Partido no encontrado.' }, 404);
  }

  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE id = ?')
    .bind(match.tournament_id)
    .first<TournamentDbRow>();
  if (!tournament) {
    return c.json({ error: 'Torneo no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER' && access.role !== 'REFEREE') {
    return requireRefereeOrOrganizerResponse(c, access);
  }

  const form = await c.req.formData().catch(() => null);
  const file = form?.get('image');
  if (!file || typeof file === 'string' || file.size === 0) {
    return c.json({ error: 'Adjunta una imagen válida.' }, 400);
  }
  const ext = ALLOWED_IMAGE_TYPES[file.type];
  if (!ext) {
    return c.json({ error: 'La evidencia debe ser PNG, JPEG o WebP.' }, 400);
  }
  if (file.size > MAX_EVIDENCE_BYTES) {
    return c.json({ error: 'La imagen de evidencia no debe superar los 3 MB.' }, 400);
  }

  const key = `evidence/${match.tournament_id}/${match.id}-${crypto.randomUUID()}.${ext}`;
  const bytes = await file.arrayBuffer();
  await c.env.R2.put(key, bytes, {
    httpMetadata: {
      contentType: file.type,
      cacheControl: 'public, max-age=31536000, immutable',
    },
  });

  await c.env.DB.prepare('UPDATE matches SET evidence_key = ?, updated_at = ? WHERE id = ?')
    .bind(key, Date.now(), match.id)
    .run();

  if (match.evidence_key) {
    c.executionCtx.waitUntil(c.env.R2.delete(match.evidence_key));
  }

  return c.json({ ok: true, evidence_key: key });
});

app.post('/api/matches/:id/result', async (c) => {
  const matchId = c.req.param('id');
  const match = await c.env.DB.prepare('SELECT * FROM matches WHERE id = ?')
    .bind(matchId)
    .first<Match>();

  if (!match) {
    return c.json({ error: 'Partido no encontrado.' }, 404);
  }

  const tournament = await c.env.DB.prepare('SELECT * FROM tournaments WHERE id = ?')
    .bind(match.tournament_id)
    .first<TournamentDbRow>();

  if (!tournament) {
    return c.json({ error: 'Torneo asociado no encontrado.' }, 404);
  }

  const access = await resolveTournamentAccess(c.env, c.req.raw, tournament);
  if (access.role !== 'ORGANIZER' && access.role !== 'REFEREE') {
    return requireRefereeOrOrganizerResponse(c, access);
  }

  const body = await c.req
    .json<{ score1?: number; score2?: number; walkover?: 1 | 2 }>()
    .catch(() => null);
  const score1 = Number(body?.score1);
  const score2 = Number(body?.score2);
  const walkover = body?.walkover === 1 || body?.walkover === 2 ? body.walkover : undefined;

  const rules = parseTournamentRules(tournament.rules_json);
  const resolution = resolveMatchResult(match, score1, score2, {
    allowDraws: rules.allowDraws,
    walkover,
  });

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
       SET score1 = ?, score2 = ?, winner_id = ?, is_walkover = ?, status = 'FINISHED', updated_at = ?
       WHERE id = ? AND status = 'PENDING'`,
    ).bind(
      resolution.score1,
      resolution.score2,
      resolution.winnerId,
      resolution.isWalkover,
      now,
      match.id,
    ),
  ];

  if (match.next_match_id && match.next_match_slot && resolution.winnerId) {
    const slotCol = match.next_match_slot === 1 ? 'p1_id' : 'p2_id';
    statements.push(
      c.env.DB.prepare(
        `UPDATE matches SET ${slotCol} = ?, updated_at = ? WHERE id = ? AND ${slotCol} IS NULL`,
      ).bind(resolution.winnerId, now, match.next_match_id),
    );
  }

  if (match.loser_next_match_id && match.loser_next_match_slot && resolution.loserId) {
    const loserCol = match.loser_next_match_slot === 1 ? 'p1_id' : 'p2_id';
    statements.push(
      c.env.DB.prepare(
        `UPDATE matches SET ${loserCol} = ?, updated_at = ? WHERE id = ? AND ${loserCol} IS NULL`,
      ).bind(resolution.loserId, now, match.loser_next_match_id),
    );
  }

  const isTournamentFinal =
    match.stage === 'GRAND_FINAL' || (match.stage === 'UPPER' && !match.next_match_id);
  if (isTournamentFinal) {
    statements.push(
      c.env.DB.prepare(`UPDATE tournaments SET status = 'FINISHED' WHERE id = ?`).bind(
        match.tournament_id,
      ),
    );
  }

  const batchResults = await c.env.DB.batch(statements);
  if ((batchResults[0]?.meta?.changes ?? 0) === 0) {
    const latest = await c.env.DB.prepare('SELECT * FROM matches WHERE id = ?')
      .bind(match.id)
      .first<Match>();
    if (latest) {
      const retry = resolveMatchResult(latest, resolution.score1, resolution.score2, {
        allowDraws: rules.allowDraws,
      });
      if (retry.kind === 'idempotent') {
        return c.json({ ok: true, idempotent: true, match: latest });
      }
    }
    return c.json({ error: 'El partido ya fue actualizado por otra petición.' }, 409);
  }

  if (tournament.format === 'ROUND_ROBIN') {
    const pendingTotal = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM matches WHERE tournament_id = ? AND status = 'PENDING'`,
    )
      .bind(match.tournament_id)
      .first<{ cnt: number }>();
    if ((pendingTotal?.cnt ?? 1) === 0) {
      await c.env.DB.prepare(`UPDATE tournaments SET status = 'FINISHED' WHERE id = ?`)
        .bind(match.tournament_id)
        .run();
    }
  }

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

app.all('*', (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

export default app;
