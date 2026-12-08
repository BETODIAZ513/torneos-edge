# Torneos Edge 🏆⚡

Plataforma de gestión y transmisión en vivo de torneos deportivos y esports construida íntegramente sobre el edge de **Cloudflare** (Workers + Static Assets, D1, R2, Turnstile y Workers AI), con interfaz animada en **React 19 + Vite + Tailwind CSS + Framer Motion**.

- **Producción (limpio, sin datos demo):** https://torneos-edge.beto-diaz-27.workers.dev
- **Staging / Pruebas (torneo demo `copa-unsch-2026`):** https://torneos-edge-staging.beto-diaz-27.workers.dev
- **Repositorio:** https://github.com/BETODIAZ513/torneos-edge

---

## Arquitectura del Sistema

```mermaid
flowchart LR
  User["Espectador / Jugador / Árbitro"] -->|HTTPS + Proxy Inverso| Edge["Cloudflare Worker (Hono + Static Assets)"]
  Edge -->|Archivos React/Vite| Assets["ASSETS (dist/)"]
  Edge -->|Control de Bots| Turnstile["Cloudflare Turnstile (siteverify)"]
  Edge -->|Moderación y Crónicas| AI["Workers AI (@cf/meta/llama-3.1-8b-instruct)"]
  Edge -->|Transacciones Atómicas + Rate Limit| D1["Cloudflare D1 (SQLite)"]
  Edge -->|Logos Versionados Inmutables| R2["Cloudflare R2"]
```

---

## Cobertura Técnica y Garantías Implementadas

| Área | Implementación en `torneos-edge` |
|---|---|
| **Arquitectura Web y Caché** | Respuestas dinámicas (`/api/*`) con `Cache-Control: no-store`. Logos en R2 servidos con clave UUID versionada y `Cache-Control: public, max-age=31536000, immutable` + `ETag`. |
| **Dominios, Seguridad y Bots** | HTTPS y proxy inverso en Cloudflare, validación server-side de **Turnstile** (`action: register_team` + allowlist de hostname), y PIN de árbitro verificado en tiempo constante con límite de 5 intentos cada 10 min en D1 (`429 Too Many Requests` + `Retry-After`). |
| **Despliegue de React + GitHub** | Frontend React + Vite + Tailwind CSS servido desde Workers Static Assets (`run_worker_first: ["/api/*"]`) con CI/CD en `.github/workflows/deploy.yml`. |
| **Workers + D1 + R2** | API REST en **Hono** (`src/worker/index.ts`), motor puro de eliminación directa con *byes* (`src/worker/bracket.ts`), almacenamiento relacional en **D1** y logos en **R2**. |
| **Gestión de Ambientes** | 3 ambientes separados: desarrollo local (`wrangler dev --local`), pruebas (`--env staging`) y producción (`--env production`). Migraciones SQL solo de esquema en `migrations/0001_init.sql` y datos demo aislados en `seeds/demo.sql` (bloqueados con `403` en producción). |
| **Transacciones e Idempotencia** | Registro de marcadores y avance del ganador en una sola transacción `env.DB.batch([...])` condicionada a `status = 'PENDING'`. Reenviar el mismo marcador devuelve `200 OK (idempotent: true)` sin modificar la llave; uno distinto devuelve `409 Conflict`. |

---

## Estructura del Proyecto

```text
torneos-edge/
├── .github/workflows/deploy.yml   # CI (Vitest + tsc + Vite build) y CD opcional
├── migrations/0001_init.sql       # Esquema relacional D1 (sin datos demo)
├── seeds/demo.sql                 # Datos demo idempotentes (solo local y staging)
├── src/
│   ├── shared/
│   │   ├── types.ts               # Tipos compartidos Worker <-> React
│   │   └── standings.ts           # Cálculo puro de tabla de posiciones
│   ├── worker/
│   │   ├── index.ts               # API REST Hono + ASSETS fallback
│   │   ├── bracket.ts             # Motor de llaves, seeding, BYEs e idempotencia
│   │   ├── auth.ts                # PIN en tiempo constante + rate limit D1
│   │   ├── turnstile.ts           # Validación server-side Turnstile
│   │   └── ai.ts                  # Moderación de nombres y crónicas con Llama 3.1
│   └── web/                       # Frontend React + Framer Motion + Tailwind v4
├── tests/                         # Pruebas unitarias Vitest (bracket + standings)
└── wrangler.jsonc                 # Bindings explícitos para dev, staging y production
```

---

## Comandos Principales

```bash
# Instalar dependencias
npm install

# Pruebas unitarias, typecheck y build
npm test
npm run typecheck
npm run build

# Base de datos local + datos demo
npm run migrate:local
npm run seed:local

# Desarrollo local (Worker + React Assets + D1/R2 locales)
npm run dev

# Despliegue manual a Staging o Producción
npm run migrate:staging
npm run seed:staging
npm run deploy:staging

npm run migrate:prod
npm run deploy:prod
```

> **Nota de seguridad:** Los secretos `REFEREE_PIN` y `TURNSTILE_SECRET` se cargan mediante `wrangler secret put` (o en `.dev.vars` local, ignorado por Git) y nunca se almacenan en el repositorio.
