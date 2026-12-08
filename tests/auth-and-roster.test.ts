import { describe, expect, it } from 'vitest';
import { cleanTeamList } from '../src/worker/ai';
import {
  buildGoogleOAuthCookie,
  generatePkcePair,
  hashPassword,
  parseGoogleOAuthCookie,
  sanitizeReturnTo,
  verifyPassword,
} from '../src/worker/auth';

describe('PBKDF2 Password Hashing', () => {
  it('verifies matching password and rejects wrong password', async () => {
    const { hash, salt } = await hashPassword('clave-segura-2026');
    expect(hash).toHaveLength(64);
    expect(salt).toHaveLength(32);

    expect(await verifyPassword('clave-segura-2026', hash, salt)).toBe(true);
    expect(await verifyPassword('clave-incorrecta', hash, salt)).toBe(false);
  });
});

describe('cleanTeamList (Excel / Vision roster sanitizer)', () => {
  it('strips numbering, skips table headers/emails, and deduplicates case-insensitively', () => {
    const raw = [
      'N°',
      'Equipo',
      '1. Ayacucho Esports',
      '2) Los Wari',
      '- ayacucho esports',
      '• Halcones Edge',
      '42',
      'correo@unsch.edu.pe',
      'Nombre',
      'A',
      '   Titán   Cloud  ',
    ];

    expect(cleanTeamList(raw)).toEqual([
      'Ayacucho Esports',
      'Los Wari',
      'Halcones Edge',
      'Titán Cloud',
    ]);
  });
});

describe('Google OAuth PKCE & redirect security helpers', () => {
  it('allows relative returnTo paths and rejects open-redirect vectors', () => {
    expect(sanitizeReturnTo('/?tab=referee&t=copa')).toBe('/?tab=referee&t=copa');
    expect(sanitizeReturnTo('https://evil.com')).toBe('/');
    expect(sanitizeReturnTo('//evil.com')).toBe('/');
    expect(sanitizeReturnTo('/\\evil.com')).toBe('/');
    expect(sanitizeReturnTo("/ok\r\nLocation: https://evil.com")).toBe('/');
    expect(sanitizeReturnTo(undefined)).toBe('/');
  });

  it('generates valid S256 PKCE pairs and round-trips the OAuth cookie safely', async () => {
    const pkce = await generatePkcePair();
    expect(pkce.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pkce.codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pkce.codeChallenge).not.toBe(pkce.codeVerifier);

    const cookieHeader = buildGoogleOAuthCookie(
      {
        state: 'state-token-123',
        codeVerifier: pkce.codeVerifier,
        returnTo: '/?tab=referee',
      },
      true,
    );
    expect(cookieHeader).toContain('HttpOnly');
    expect(cookieHeader).toContain('SameSite=Lax');
    expect(cookieHeader).toContain('Secure');

    const cookiePair = cookieHeader.split(';')[0];
    expect(parseGoogleOAuthCookie(cookiePair)).toEqual({
      state: 'state-token-123',
      codeVerifier: pkce.codeVerifier,
      returnTo: '/?tab=referee',
    });
    expect(parseGoogleOAuthCookie('te_google_oauth=malformed')).toBeNull();
  });
});
