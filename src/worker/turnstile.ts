import { getClientIp } from './auth';

const EXPECTED_ACTION = 'register_team';

interface SiteverifyResponse {
  success: boolean;
  action?: string;
  hostname?: string;
  'error-codes'?: string[];
}

export interface TurnstileVerification {
  ok: boolean;
  error?: string;
}

/**
 * Canonical server-side Turnstile siteverify check. Fails closed on any network/validation error.
 */
export async function verifyTurnstileToken(
  env: Env,
  request: Request,
  token: string | null | undefined,
): Promise<TurnstileVerification> {
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
    return { ok: false, error: 'Falta completar la verificación antibots Turnstile.' };
  }

  const expectedHostnames = new Set(
    (env.TURNSTILE_HOSTNAMES ?? '')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean),
  );

  if (!env.TURNSTILE_SECRET || expectedHostnames.size === 0) {
    return { ok: false, error: 'Turnstile no está configurado correctamente en este ambiente.' };
  }

  let result: SiteverifyResponse;
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        secret: env.TURNSTILE_SECRET,
        response: token,
        remoteip: getClientIp(request),
      }),
    });
    if (!response.ok) {
      return { ok: false, error: 'No se pudo validar Turnstile en este momento.' };
    }
    result = (await response.json()) as SiteverifyResponse;
  } catch {
    return { ok: false, error: 'Error de conexión al validar verificación antibots.' };
  }

  if (!result.success) {
    return { ok: false, error: 'Verificación antibots rechazada. Recarga el captcha e intenta de nuevo.' };
  }

  const isDevDummy =
    env.ENVIRONMENT === 'development' && result.hostname === 'example.com' && !result.action;

  if (!isDevDummy) {
    if (result.action !== EXPECTED_ACTION) {
      return { ok: false, error: 'Acción de Turnstile inválida.' };
    }
    if (!result.hostname || !expectedHostnames.has(result.hostname)) {
      return { ok: false, error: 'Dominio de Turnstile no autorizado.' };
    }
  }

  return { ok: true };
}
