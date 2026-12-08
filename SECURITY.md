# Política de Seguridad (`Torneos Edge`)

## Versiones soportadas

| Rama / Entorno | Estado de soporte |
|---|---|
| `main` | Soportado activamente |

## Reporte privado de vulnerabilidades

Si detectas una vulnerabilidad de seguridad, **no abras un issue público** con detalles explotables ni credenciales. Reporta el hallazgo de forma privada a través de **GitHub Security Advisories** en este repositorio o contactando directamente al propietario de la cuenta.

## Controles de seguridad incorporados

1. **Aislamiento de secretos:** Las llaves privadas (`REFEREE_PIN`, `TURNSTILE_SECRET`, `GOOGLE_CLIENT_SECRET`) nunca se almacenan en el repositorio. En local residen en `.dev.vars` (ignorado por Git) y en Cloudflare Workers mediante `wrangler secret put`.
2. **Google OAuth 2.0 + PKCE (`S256`):** Flujo Authorization Code con `code_challenge_method=S256`, parámetro anti-CSRF `state` validado en tiempo constante en cookie `HttpOnly; SameSite=Lax; Secure`, verificación estricta de correo (`email_verified === true`) y protección anti-open-redirect (`sanitizeReturnTo`).
3. **Autenticación y sesiones:** Contraseñas locales derivadas con **PBKDF2 (SHA-256, 100 000 iteraciones, salt aleatorio de 16 bytes)** y tokens de sesión guardados por hash SHA-256 en D1 (`HttpOnly`, `SameSite=Lax`).
4. **Anti-fuerza bruta y antibots:** Rate limiting en Cloudflare D1 (`429 Too Many Requests` + `Retry-After` tras 5 intentos fallidos en 10 minutos), comparación de PIN en tiempo constante y validación server-side obligatoria (`fail-closed`) de **Cloudflare Turnstile**.
5. **Aislamiento de roles y permisos:** En **Panel de Gestión**, `/api/tournaments/mine` expone únicamente torneos donde la cuenta autenticada es `ORGANIZER` o `REFEREE`, mientras que las mutaciones sensibles validan el rol en servidor.
6. **Integridad transaccional y almacenamiento:** Marcadores actualizados en una sola transacción atómica D1 (`env.DB.batch`) con idempotencia y protección `409 Conflict`, más validación de MIME y límites de tamaño para archivos subidos a Cloudflare R2.
