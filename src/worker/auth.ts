import type { AuthUser, Tournament, TournamentRole } from '../shared/types';

const MAX_FAILED_ATTEMPTS = 5;
const WINDOW_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE = 'te_session';
const GOOGLE_OAUTH_COOKIE = 'te_google_oauth';
const GOOGLE_OAUTH_TTL_SECONDS = 600;

export interface GoogleOAuthCookiePayload {
  state: string;
  codeVerifier: string;
  returnTo: string;
}

export interface TournamentDbRow extends Tournament {
  referee_pin: string | null;
}

export type PinCheckResult =
  | { ok: true }
  | { ok: false; status: 401 | 429 | 500; error: string; retryAfterSeconds?: number };

export type RateLimitStatus =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number; error: string };

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function toBase64Url(bytes: Uint8Array): string {
  let str = '';
  for (let i = 0; i < bytes.length; i++) {
    str += String.fromCharCode(bytes[i]);
  }
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(value: string): Promise<Uint8Array> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

export async function sha256Hex(value: string): Promise<string> {
  return toHex(await sha256(value));
}

export function constantTimeBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function constantTimeEquals(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256(a), sha256(b)]);
  return constantTimeBytesEqual(ha, hb);
}

export async function hashPassword(
  password: string,
  existingSaltHex?: string,
): Promise<{ hash: string; salt: string }> {
  const saltBytes = existingSaltHex
    ? fromHex(existingSaltHex)
    : crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes as Uint8Array<ArrayBuffer>,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return {
    hash: toHex(new Uint8Array(derivedBits)),
    salt: toHex(saltBytes),
  };
}

export async function verifyPassword(
  password: string,
  storedHash: string,
  storedSalt: string,
): Promise<boolean> {
  if (!storedHash || !storedSalt) return false;
  const derived = await hashPassword(password, storedSalt);
  return constantTimeBytesEqual(fromHex(derived.hash), fromHex(storedHash));
}

export function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const forwarded = request.headers.get('X-Forwarded-For');
  if (forwarded && forwarded.trim()) return forwarded.split(',')[0].trim();
  return 'local';
}

export async function checkRateLimit(env: Env, key: string): Promise<RateLimitStatus> {
  const now = Date.now();
  const existing = await env.DB.prepare(
    'SELECT attempts, window_start, locked_until FROM auth_attempts WHERE ip = ?',
  )
    .bind(key)
    .first<{ attempts: number; window_start: number; locked_until: number }>();

  if (existing && existing.locked_until > now) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.locked_until - now) / 1000));
    return {
      allowed: false,
      retryAfterSeconds,
      error: `Demasiados intentos fallidos. Espera ${retryAfterSeconds}s antes de reintentar.`,
    };
  }
  return { allowed: true };
}

export async function recordFailedAttempt(
  env: Env,
  key: string,
): Promise<{ locked: boolean; remaining: number; retryAfterSeconds?: number }> {
  const now = Date.now();
  const existing = await env.DB.prepare(
    'SELECT attempts, window_start, locked_until FROM auth_attempts WHERE ip = ?',
  )
    .bind(key)
    .first<{ attempts: number; window_start: number; locked_until: number }>();

  const windowExpired = !existing || now - existing.window_start > WINDOW_MS;
  const nextAttempts = windowExpired ? 1 : existing.attempts + 1;
  const nextWindowStart = windowExpired ? now : existing.window_start;
  const lockedUntil = nextAttempts >= MAX_FAILED_ATTEMPTS ? now + WINDOW_MS : 0;

  await env.DB.prepare(
    `INSERT INTO auth_attempts (ip, attempts, window_start, locked_until)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(ip) DO UPDATE SET
       attempts = excluded.attempts,
       window_start = excluded.window_start,
       locked_until = excluded.locked_until`,
  )
    .bind(key, nextAttempts, nextWindowStart, lockedUntil)
    .run();

  if (lockedUntil > now) {
    return {
      locked: true,
      remaining: 0,
      retryAfterSeconds: Math.ceil(WINDOW_MS / 1000),
    };
  }
  return { locked: false, remaining: MAX_FAILED_ATTEMPTS - nextAttempts };
}

export async function clearFailedAttempts(env: Env, key: string): Promise<void> {
  await env.DB.prepare('DELETE FROM auth_attempts WHERE ip = ?').bind(key).run();
}

/**
 * Validates the global referee/organizer PIN against env.REFEREE_PIN with constant-time
 * comparison and per-IP rate limiting backed by D1.
 */
export async function verifyRefereePin(
  env: Env,
  request: Request,
  providedPin: string | undefined | null,
): Promise<PinCheckResult> {
  if (!env.REFEREE_PIN) {
    return { ok: false, status: 500, error: 'PIN de árbitro no configurado en el servidor.' };
  }

  const key = getClientIp(request);
  const limit = await checkRateLimit(env, key);
  if (!limit.allowed) {
    return {
      ok: false,
      status: 429,
      retryAfterSeconds: limit.retryAfterSeconds,
      error: limit.error,
    };
  }

  const candidate = (providedPin ?? '').trim();
  const matches = candidate.length > 0 && (await constantTimeEquals(candidate, env.REFEREE_PIN));
  if (matches) {
    await clearFailedAttempts(env, key);
    return { ok: true };
  }

  const fail = await recordFailedAttempt(env, key);
  if (fail.locked) {
    return {
      ok: false,
      status: 429,
      retryAfterSeconds: fail.retryAfterSeconds,
      error: `PIN bloqueado temporalmente por seguridad. Espera ${fail.retryAfterSeconds}s.`,
    };
  }

  return {
    ok: false,
    status: 401,
    error: `PIN inválido. Intentos restantes: ${fail.remaining}.`,
  };
}

export function generateSixDigitPin(): string {
  const arr = crypto.getRandomValues(new Uint32Array(1));
  return String(100000 + (arr[0] % 900000));
}

function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function buildSessionCookie(rawToken: string, isHttps: boolean): string {
  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export function buildClearSessionCookie(isHttps: boolean): string {
  const attrs = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export async function createSession(env: Env, userId: string): Promise<string> {
  const rawToken = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
  )
    .bind(tokenHash, userId, now + SESSION_TTL_MS, now)
    .run();
  return rawToken;
}

export async function getSessionUser(env: Env, request: Request): Promise<AuthUser | null> {
  const rawToken = parseCookieValue(request.headers.get('Cookie'), SESSION_COOKIE);
  if (!rawToken) return null;

  const tokenHash = await sha256Hex(rawToken);
  const row = await env.DB.prepare(
    `SELECT u.id, u.name, u.email, u.avatar_url AS avatarUrl
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  )
    .bind(tokenHash, Date.now())
    .first<AuthUser>();

  return row ?? null;
}

export function sanitizeReturnTo(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/\\') ||
    /[\r\n]/.test(trimmed) ||
    trimmed.length > 512
  ) {
    return '/';
  }
  return trimmed;
}

export function generateOAuthState(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function generatePkcePair(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
}> {
  const codeVerifier = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await sha256(codeVerifier);
  const codeChallenge = toBase64Url(digest);
  return { codeVerifier, codeChallenge };
}

export function buildGoogleOAuthCookie(
  payload: GoogleOAuthCookiePayload,
  isHttps: boolean,
): string {
  const encoded = encodeURIComponent(JSON.stringify(payload));
  const attrs = [
    `${GOOGLE_OAUTH_COOKIE}=${encoded}`,
    'Path=/api/auth/google',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${GOOGLE_OAUTH_TTL_SECONDS}`,
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export function buildClearGoogleOAuthCookie(isHttps: boolean): string {
  const attrs = [
    `${GOOGLE_OAUTH_COOKIE}=`,
    'Path=/api/auth/google',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export function parseGoogleOAuthCookie(
  cookieHeader: string | null,
): GoogleOAuthCookiePayload | null {
  const raw = parseCookieValue(cookieHeader, GOOGLE_OAUTH_COOKIE);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<GoogleOAuthCookiePayload> | null;
    if (
      !parsed ||
      typeof parsed.state !== 'string' ||
      !parsed.state ||
      typeof parsed.codeVerifier !== 'string' ||
      !parsed.codeVerifier ||
      typeof parsed.returnTo !== 'string'
    ) {
      return null;
    }
    return {
      state: parsed.state,
      codeVerifier: parsed.codeVerifier,
      returnTo: sanitizeReturnTo(parsed.returnTo),
    };
  } catch {
    return null;
  }
}

export async function deleteSession(env: Env, request: Request): Promise<void> {
  const rawToken = parseCookieValue(request.headers.get('Cookie'), SESSION_COOKIE);
  if (!rawToken) return;
  const tokenHash = await sha256Hex(rawToken);
  await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

export interface TournamentAccessResolution {
  role: TournamentRole;
  user: AuthUser | null;
  pinError?: { status: 401 | 429; error: string; retryAfterSeconds?: number };
}

/**
 * Resolves the caller's role for a given tournament via session user (Organizer or assigned Referee)
 * or via tournament/legacy PIN.
 */
export async function resolveTournamentAccess(
  env: Env,
  request: Request,
  tournament: Pick<TournamentDbRow, 'id' | 'organizer_id' | 'referee_pin'>,
): Promise<TournamentAccessResolution> {
  const user = await getSessionUser(env, request);

  if (user) {
    if (tournament.organizer_id && tournament.organizer_id === user.id) {
      return { role: 'ORGANIZER', user };
    }
    const isAssigned = await env.DB.prepare(
      'SELECT 1 AS ok FROM tournament_referees WHERE tournament_id = ? AND user_id = ?',
    )
      .bind(tournament.id, user.id)
      .first<{ ok: number }>();
    if (isAssigned) {
      return { role: 'REFEREE', user };
    }
  }

  const providedPin = request.headers.get('X-Referee-Pin')?.trim() ?? '';
  if (providedPin) {
    const key = `pin:${getClientIp(request)}`;
    const limit = await checkRateLimit(env, key);
    if (!limit.allowed) {
      return {
        role: 'NONE',
        user,
        pinError: {
          status: 429,
          error: limit.error,
          retryAfterSeconds: limit.retryAfterSeconds,
        },
      };
    }

    if (
      tournament.referee_pin &&
      (await constantTimeEquals(providedPin, tournament.referee_pin))
    ) {
      await clearFailedAttempts(env, key);
      return { role: 'REFEREE', user };
    }

    if (
      !tournament.organizer_id &&
      env.REFEREE_PIN &&
      (await constantTimeEquals(providedPin, env.REFEREE_PIN))
    ) {
      await clearFailedAttempts(env, key);
      return { role: 'ORGANIZER', user };
    }

    const fail = await recordFailedAttempt(env, key);
    if (fail.locked) {
      return {
        role: 'NONE',
        user,
        pinError: {
          status: 429,
          error: `PIN bloqueado temporalmente por seguridad. Espera ${fail.retryAfterSeconds}s.`,
          retryAfterSeconds: fail.retryAfterSeconds,
        },
      };
    }

    return {
      role: 'NONE',
      user,
      pinError: {
        status: 401,
        error: `PIN del torneo inválido. Intentos restantes: ${fail.remaining}.`,
      },
    };
  }

  return { role: 'NONE', user };
}
