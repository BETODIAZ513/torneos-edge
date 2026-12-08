import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  Bot,
  CheckCircle2,
  Cpu,
  Database,
  Globe,
  HardDrive,
  Lock,
  Play,
  XCircle,
} from 'lucide-react';
import type { AppConfig, HealthResponse, TournamentDetailResponse } from '../../shared/types';

interface ProbeResult {
  name: string;
  endpoint: string;
  status: number;
  cacheControl: string;
  ms: number;
  pass: boolean;
  note: string;
}

interface TelemetryPanelProps {
  config: AppConfig | null;
  health: HealthResponse | null;
  detail: TournamentDetailResponse | null;
  latencyMs: number | null;
}

export default function TelemetryPanel({
  config,
  health,
  detail,
  latencyMs,
}: TelemetryPanelProps) {
  const [running, setRunning] = useState(false);
  const [probes, setProbes] = useState<ProbeResult[]>([]);

  const runDiagnostics = async () => {
    setRunning(true);
    const results: ProbeResult[] = [];

    const probe = async (
      name: string,
      endpoint: string,
      check: (res: Response) => { pass: boolean; note: string },
    ) => {
      const t0 = performance.now();
      const res = await fetch(endpoint, { cache: 'no-store' });
      const ms = Math.round(performance.now() - t0);
      const { pass, note } = check(res);
      results.push({
        name,
        endpoint,
        status: res.status,
        cacheControl: res.headers.get('cache-control') ?? '(ninguno)',
        ms,
        pass,
        note,
      });
    };

    try {
      await probe('Edge Health & PoP', '/api/health', (r) => ({
        pass: r.status === 200 && (r.headers.get('cache-control') ?? '').includes('no-store'),
        note: '200 OK con Cache-Control: no-store',
      }));

      await probe('Configuración de Ambiente', '/api/config', (r) => ({
        pass: r.status === 200,
        note: `Ambiente ${config?.environment ?? 'desconocido'}`,
      }));

      if (detail?.tournament.slug) {
        await probe(
          'Bracket en Vivo (D1)',
          `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}`,
          (r) => ({
            pass: r.status === 200 && (r.headers.get('cache-control') ?? '').includes('no-store'),
            note: 'Datos frescos sin caché CDN/navegador',
          }),
        );
      }

      await probe('Contrato 404 JSON', '/api/ruta-inexistente-check', (r) => ({
        pass: r.status === 404,
        note: 'Manejo controlado de rutas desconocidas',
      }));

      const withLogo = detail?.participants.find((p) => Boolean(p.logo_key));
      if (withLogo?.logo_key) {
        await probe('Logo Versionado R2', `/api/logos/${withLogo.logo_key}`, (r) => ({
          pass:
            r.status === 200 &&
            (r.headers.get('cache-control') ?? '').includes('immutable'),
          note: 'Caché inmutable de 1 año en R2/CDN',
        }));
      }
    } finally {
      setProbes(results);
      setRunning(false);
    }
  };

  const pillars = [
    {
      icon: Globe,
      title: 'Workers + Static Assets',
      detail: 'React SPA y Hono API en el mismo Worker con HTTPS y proxy inverso CDN.',
      color: 'text-orange-400 bg-orange-500/15',
    },
    {
      icon: Database,
      title: 'Cloudflare D1 + Migraciones',
      detail: 'Transacciones atómicas (batch) + aislamiento entre local, staging y production.',
      color: 'text-sky-400 bg-sky-500/15',
    },
    {
      icon: HardDrive,
      title: 'Cloudflare R2 Inmutable',
      detail: 'Logos con clave UUID versionada y caché larga (max-age=31536000, immutable).',
      color: 'text-emerald-400 bg-emerald-500/15',
    },
    {
      icon: Bot,
      title: 'Cloudflare Turnstile',
      detail: 'Verificación server-side siteverify por acción y hostname en inscripciones.',
      color: 'text-violet-400 bg-violet-500/15',
    },
    {
      icon: Cpu,
      title: 'Workers AI (Llama 3.1 8B)',
      detail: 'Moderación automática de nombres y crónicas deportivas con waitUntil.',
      color: 'text-amber-400 bg-amber-500/15',
    },
    {
      icon: Lock,
      title: 'Seguridad e Idempotencia',
      detail: 'PIN con rate-limit en D1 (429), comparación constante y reenvío idempotente.',
      color: 'text-rose-400 bg-rose-500/15',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-3xl border border-slate-800/80 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-white">Telemetría Edge & Diagnóstico</h2>
              <p className="text-xs text-slate-400">
                PoP actual: <strong className="font-mono text-sky-300">{health?.colo ?? 'LOCAL'}</strong> ·
                Ambiente: <strong className="uppercase text-orange-300">{config?.environment ?? 'dev'}</strong>
                {latencyMs !== null ? ` · Última lectura: ${latencyMs} ms` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={running}
            onClick={runDiagnostics}
            className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-sky-500/20 transition hover:bg-sky-400 disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            {running ? 'Ejecutando pruebas...' : 'Ejecutar Diagnóstico en Vivo'}
          </button>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {pillars.map((p, idx) => {
            const Icon = p.icon;
            return (
              <motion.div
                key={p.title}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.04 }}
                className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4"
              >
                <div className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${p.color}`}>
                  <Icon className="h-4 w-4" />
                </div>
                <h3 className="mt-3 text-sm font-bold text-white">{p.title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">{p.detail}</p>
              </motion.div>
            );
          })}
        </div>
      </div>

      {probes.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass-panel rounded-3xl border border-slate-800/80 p-6"
        >
          <h3 className="text-base font-bold text-white">
            Resultados de Diagnóstico HTTP en Vivo
          </h3>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 uppercase">
                  <th className="py-2.5 pr-3">Prueba</th>
                  <th className="py-2.5 pr-3">Endpoint</th>
                  <th className="py-2.5 pr-3">HTTP</th>
                  <th className="py-2.5 pr-3">Cache-Control</th>
                  <th className="py-2.5 pr-3">Tiempo</th>
                  <th className="py-2.5 text-right">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {probes.map((pr) => (
                  <tr key={pr.endpoint}>
                    <td className="py-3 pr-3 font-semibold text-white">{pr.name}</td>
                    <td className="py-3 pr-3 font-mono text-slate-400">{pr.endpoint}</td>
                    <td className="py-3 pr-3 font-mono font-bold text-sky-300">{pr.status}</td>
                    <td className="py-3 pr-3 font-mono text-slate-300">{pr.cacheControl}</td>
                    <td className="py-3 pr-3 font-mono text-slate-300">{pr.ms} ms</td>
                    <td className="py-3 text-right">
                      {pr.pass ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-bold text-emerald-300">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          OK
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 font-bold text-rose-300">
                          <XCircle className="h-3.5 w-3.5" />
                          Revisar
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </motion.div>
      )}
    </div>
  );
}
