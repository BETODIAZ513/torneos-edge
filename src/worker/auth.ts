const MAX_FAILED_ATTEMPTS = 5;
const WINDOW_MS = 10 * 60 * 1000;

export type PinCheckResult =
  | { ok: true }
  | { ok: false; status: 401 | 429 | 500; error: string; retryAfterSeconds?: number };

async function sha256(value: string): Promise<Uint8Array> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

async function constantTimeEquals(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) {
    diff |= ha[i] ^ hb[i];
  }
  return diff === 0;
}

export function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const forwarded = request.headers.get('X-Forwarded-For');
  if (forwarded && forwarded.trim()) return forwarded.split(',')[0].trim();
  return 'local';
}

/**
 * Validates the referee/organizer PIN against env.REFEREE_PIN with constant-time comparison
 * and per-IP rate limiting backed by D1 (auth_attempts).
 */
export async function verifyRefereePin(
  env: Env,
  request: Request,
  providedPin: string | undefined | null,
): Promise<PinCheckResult> {
  if (!env.REFEREE_PIN) {
    return { ok: false, status: 500, error: 'PIN de árbitro no configurado en el servidor.' };
  }

  const ip = getClientIp(request);
  const now = Date.now();

  const existing = await env.DB.prepare(
    'SELECT attempts, window_start, locked_until FROM auth_attempts WHERE ip = ?',
  )
    .bind(ip)
    .first<{ attempts: number; window_start: number; locked_until: number }>();

  if (existing && existing.locked_until > now) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.locked_until - now) / 1000));
    return {
      ok: false,
      status: 429,
      retryAfterSeconds,
      error: `Demasiados intentos fallidos. Espera ${retryAfterSeconds}s antes de reintentar.`,
    };
  }

  const candidate = (providedPin ?? '').trim();
  const matches = candidate.length > 0 && (await constantTimeEquals(candidate, env.REFEREE_PIN));

  if (matches) {
    if (existing) {
      await env.DB.prepare('DELETE FROM auth_attempts WHERE ip = ?').bind(ip).run();
    }
    return { ok: true };
  }

  // Record failed attempt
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
    .bind(ip, nextAttempts, nextWindowStart, lockedUntil)
    .run();

  if (lockedUntil > now) {
    const retryAfterSeconds = Math.ceil(WINDOW_MS / 1000);
    return {
      ok: false,
      status: 429,
      retryAfterSeconds,
      error: `PIN bloqueado temporalmente por seguridad. Espera ${retryAfterSeconds}s.`,
    };
  }

  const remaining = MAX_FAILED_ATTEMPTS - nextAttempts;
  return {
    ok: false,
    status: 401,
    error: `PIN de árbitro inválido. Intentos restantes: ${remaining}.`,
  };
}
