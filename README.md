# Torneos Edge 🏆⚡

Plataforma de gestión y transmisión en vivo de torneos deportivos y esports construida íntegramente sobre el edge de **Cloudflare** (**Workers + Static Assets**, **D1**, **R2**, **Turnstile** y **Workers AI**), con interfaz animada en **React 19 + Vite + Tailwind CSS v4 + Framer Motion** (Modo Día y Modo Noche).

- **Staging / Pruebas:** https://torneos-edge-staging.beto-diaz-27.workers.dev
- **Producción:** https://torneos-edge.beto-diaz-27.workers.dev
- **Repositorio:** https://github.com/BETODIAZ513/torneos-edge

---

## Arquitectura del Sistema

```mermaid
flowchart LR
  User["Espectador / Organizador / Árbitro"] -->|HTTPS + Proxy Inverso| Edge["Cloudflare Worker (Hono + Static Assets)"]
  Edge -->|Archivos React/Vite| Assets["ASSETS (dist/)"]
  Edge -->|OAuth 2.0 PKCE S256| Google["Google Identity Platform"]
  Edge -->|Control de Bots| Turnstile["Cloudflare Turnstile (siteverify)"]
  Edge -->|Moderación, Crónicas y OCR/Visión| AI["Workers AI (Llama 3.1 8B / Mistral Small 3.1 / Moondream)"]
  Edge -->|Transacciones Atómicas + Sesiones + Rate Limit| D1["Cloudflare D1 (SQLite)"]
  Edge -->|Logos y Evidencias Inmutables| R2["Cloudflare R2"]
```

---

## Funcionalidades y Cobertura Técnica

| Área | Implementación en `torneos-edge` |
|---|---|
| **Formatos Multi-Deporte** | Eliminación Directa (`SINGLE_ELIM`), Doble Eliminación (`DOUBLE_ELIM` Upper/Lower/Gran Final), Liga (`ROUND_ROBIN`), Grupos → Eliminación Directa (`GROUPS_SINGLE_ELIM`) y Grupos → Upper & Lower (`GROUPS_DOUBLE_ELIM`), con presets para Dota 2, Valorant, Fútbol 7, EA FC 25, Smash Bros y Básquet 3×3. |
| **Auth y Google OAuth 2.0** | Registro/inicio con correo (PBKDF2 SHA-256, 100 000 iteraciones) y **Google OAuth 2.0 (Authorization Code + PKCE S256 + `state` CSRF + `email_verified`)**, aislamiento estricto de torneos por cuenta en `GET /api/tournaments/mine`, asignación de árbitros, enlaces de un solo uso con QR y PIN exclusivo por torneo. |
| **Importador IA (Excel / Foto)** | Transcripción automática de listas desde `.xlsx`/`.xls`/`.csv`, texto de chat o fotos (incluyendo listas escritas a mano) usando SheetJS + Workers AI Vision. |
| **Modo Día / Modo Noche** | Tema claro y oscuro persistente en `localStorage` sin parpadeo inicial y sincronizado con el widget de Turnstile. |
| **Workers + D1 + R2 + Turnstile** | API REST en **Hono** (`Cache-Control: no-store`), actualizaciones de marcadores idempotentes y atómicas con `env.DB.batch([...])`, escudos/evidencias inmutables en **R2** y verificación server-side `siteverify` en **Turnstile**. |

---

## Estructura del Proyecto

```text
torneos-edge/
├── .github/workflows/deploy.yml       # CI (Vitest + tsc + Vite build) y CD opcional
├── migrations/
│   ├── 0001_init.sql                  # Tablas base (tournaments, participants, matches, chronicles, auth_attempts)
│   ├── 0002_formats_and_referee.sql   # Formatos multi-etapa, Upper/Lower, walkovers y evidencias
│   ├── 0003_auth_invites.sql          # Usuarios, sesiones, árbitros e invitaciones de un solo uso
│   └── 0004_google_oauth.sql          # Identidad Google (google_sub único y avatar_url)
├── seeds/demo.sql                     # Datos de prueba aislados (solo local y staging)
├── src/
│   ├── shared/                        # Tipos, presets deportivos y cálculo puro de tabla
│   ├── worker/                        # Hono API, motor DAG de llaves, PKCE/auth, Turnstile y Workers AI
│   └── web/                           # React 19 + Framer Motion + Tailwind v4
├── tests/                             # Pruebas unitarias Vitest (bracket, standings, auth & PKCE)
├── .dev.vars.example                  # Plantilla segura de variables secretas locales
├── SECURITY.md                        # Política y controles de seguridad
└── wrangler.jsonc                     # Bindings explícitos para dev, staging y production
```

---

## Configuración Local y Despliegue

```bash
# 1. Instalar dependencias
npm install

# 2. Copiar plantilla de secretos locales (no subir .dev.vars a Git)
cp .dev.vars.example .dev.vars

# 3. Migraciones locales y pruebas
npm run migrate:local
npm test
npm run typecheck
npm run build

# 4. Desarrollo local (Worker + Assets + D1/R2 locales)
npm run dev

# 5. Despliegue a Staging o Producción
npm run migrate:staging
npm run deploy:staging
```

> **Nota de seguridad:** Los secretos `REFEREE_PIN`, `TURNSTILE_SECRET` y `GOOGLE_CLIENT_SECRET` se configuran exclusivamente mediante `npx wrangler secret put <NOMBRE> --env <entorno>` (o en `.dev.vars` en local, ignorado por `.gitignore`) y **nunca** deben subirse al repositorio. Consulta [SECURITY.md](./SECURITY.md) para más detalles.
