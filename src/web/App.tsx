import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Activity, Globe, ShieldCheck, Swords, Trophy, UserPlus, Zap } from 'lucide-react';
import type {
  AppConfig,
  HealthResponse,
  Tournament,
  TournamentDetailResponse,
} from '../shared/types';
import BracketView from './components/BracketView';
import LeaderboardView from './components/LeaderboardView';
import RefereePanel from './components/RefereePanel';
import RegisterForm from './components/RegisterForm';
import TelemetryPanel from './components/TelemetryPanel';
import ToastStack, { type ToastItem } from './components/ToastStack';

type Tab = 'bracket' | 'standings' | 'register' | 'referee' | 'telemetry';

export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string>('');
  const [detail, setDetail] = useState<TournamentDetailResponse | null>(null);
  const [tab, setTab] = useState<Tab>('bracket');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  const [pin, setPin] = useState(() => sessionStorage.getItem('referee_pin') ?? '');
  const [pinVerified, setPinVerified] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const handlePinChange = (next: string) => {
    setPin(next);
    sessionStorage.setItem('referee_pin', next);
  };

  const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const loadTournaments = useCallback(async (preferSlug?: string) => {
    const res = await fetch('/api/tournaments', { cache: 'no-store' });
    if (!res.ok) throw new Error('No se pudieron cargar los torneos.');
    const data = (await res.json()) as { tournaments: Tournament[] };
    setTournaments(data.tournaments);

    const urlSlug = new URLSearchParams(window.location.search).get('t');
    const targetSlug =
      preferSlug ||
      (urlSlug && data.tournaments.some((t) => t.slug === urlSlug) ? urlSlug : '') ||
      data.tournaments[0]?.slug ||
      '';

    if (targetSlug) {
      setSelectedSlug(targetSlug);
    } else {
      setDetail(null);
    }
  }, []);

  const loadDetail = useCallback(async (slug: string) => {
    if (!slug) {
      setDetail(null);
      return;
    }
    const t0 = performance.now();
    const res = await fetch(`/api/tournaments/${encodeURIComponent(slug)}`, {
      cache: 'no-store',
    });
    setLatencyMs(Math.round(performance.now() - t0));
    if (!res.ok) {
      throw new Error('No se pudo cargar el detalle del torneo.');
    }
    const data = (await res.json()) as TournamentDetailResponse;
    setDetail(data);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialTab = params.get('tab');
    if (
      initialTab === 'register' ||
      initialTab === 'referee' ||
      initialTab === 'bracket' ||
      initialTab === 'standings' ||
      initialTab === 'telemetry'
    ) {
      setTab(initialTab);
    }

    Promise.all([
      fetch('/api/config', { cache: 'no-store' }).then((r) => r.json() as Promise<AppConfig>),
      fetch('/api/health', { cache: 'no-store' }).then((r) => r.json() as Promise<HealthResponse>),
      loadTournaments(),
    ])
      .then(([cfg, hlth]) => {
        setConfig(cfg);
        setHealth(hlth);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Error inicializando la aplicación.');
      })
      .finally(() => setLoading(false));
  }, [loadTournaments]);

  useEffect(() => {
    if (!selectedSlug) return;
    loadDetail(selectedSlug).catch((err) => {
      setError(err instanceof Error ? err.message : 'Error cargando torneo.');
    });
  }, [selectedSlug, loadDetail]);

  const envBadgeColor =
    config?.environment === 'production'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
      : config?.environment === 'staging'
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
        : 'bg-sky-500/15 text-sky-300 border-sky-500/40';

  const navItems: { id: Tab; label: string; icon: typeof Swords }[] = [
    { id: 'bracket', label: 'Bracket en Vivo', icon: Swords },
    { id: 'standings', label: 'Tabla y Stats', icon: Trophy },
    { id: 'register', label: 'Inscribir Equipo', icon: UserPlus },
    { id: 'referee', label: 'Panel Árbitro', icon: ShieldCheck },
    { id: 'telemetry', label: 'Edge & Diagnóstico', icon: Activity },
  ];

  return (
    <div className="relative min-h-screen bg-[#060913] text-slate-100">
      {/* Ambient Background Orbs & Grid */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="arena-grid absolute inset-0 opacity-70" />
        <div className="absolute -top-40 left-1/4 h-96 w-96 rounded-full bg-orange-500/10 blur-[120px]" />
        <div className="absolute top-1/3 -right-32 h-96 w-96 rounded-full bg-sky-500/10 blur-[130px]" />
        <div className="absolute -bottom-32 left-1/3 h-80 w-80 rounded-full bg-emerald-500/10 blur-[120px]" />
      </div>

      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#060913]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <motion.div
              whileHover={{ rotate: 6, scale: 1.05 }}
              className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-amber-500 font-display text-lg font-bold text-slate-950 shadow-lg shadow-orange-500/25"
            >
              TE
            </motion.div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white">Torneos Edge</h1>
                <span className="hidden items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-300 sm:inline-flex">
                  <Globe className="h-3 w-3 text-sky-400" />
                  EDGE · {health?.colo ?? 'LOCAL'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Workers · D1 · R2 Inmutable · Turnstile · Workers AI
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {latencyMs !== null && (
              <span className="hidden items-center gap-1 rounded-full border border-slate-800 bg-slate-900/90 px-2.5 py-1 font-mono text-[11px] text-emerald-300 md:inline-flex">
                <Zap className="h-3 w-3" />
                {latencyMs} ms
              </span>
            )}

            {config && (
              <span
                className={`rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-wider ${envBadgeColor}`}
              >
                {config.environment}
              </span>
            )}

            {tournaments.length > 0 && (
              <select
                aria-label="Seleccionar torneo"
                value={selectedSlug}
                onChange={(e) => setSelectedSlug(e.target.value)}
                className="rounded-xl border border-slate-700 bg-slate-900/90 px-3.5 py-1.5 text-sm font-medium text-white focus:border-orange-500 focus:outline-none"
              >
                {tournaments.map((t) => (
                  <option key={t.id} value={t.slug}>
                    {t.name} ({t.status})
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Animated Navigation Tabs */}
        <nav className="mx-auto flex max-w-7xl gap-1.5 overflow-x-auto px-4 pb-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative flex shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                  active ? 'text-slate-950' : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="activeTabPill"
                    transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                    className="absolute inset-0 rounded-xl bg-gradient-to-r from-orange-500 to-amber-400 shadow-lg shadow-orange-500/20"
                  />
                )}
                <Icon className="relative z-10 h-4 w-4" />
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      <main className="relative z-10 mx-auto max-w-7xl px-4 py-6">
        {error && (
          <div className="mb-4 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="glass-panel rounded-3xl border border-slate-800/80 p-12 text-center">
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-orange-500 border-t-transparent" />
            <p className="mt-3 text-sm text-slate-400">Conectando con Cloudflare Edge...</p>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
            >
              {tab === 'bracket' && (
                <BracketView
                  detail={detail}
                  refereePin={pin}
                  pinVerified={pinVerified}
                  latencyMs={latencyMs}
                  onRefresh={() => loadDetail(selectedSlug)}
                  onGoRegister={() => setTab('register')}
                  onGoReferee={() => setTab('referee')}
                  onNotify={pushToast}
                />
              )}

              {tab === 'standings' && <LeaderboardView detail={detail} />}

              {tab === 'register' && (
                <RegisterForm
                  tournament={detail?.tournament ?? null}
                  siteKey={config?.turnstileSiteKey ?? '1x00000000000000000000AA'}
                  onRegistered={async () => {
                    await loadDetail(selectedSlug);
                    setTab('bracket');
                  }}
                  onNotify={pushToast}
                />
              )}

              {tab === 'referee' && (
                <RefereePanel
                  detail={detail}
                  demoSeedEnabled={config?.demoSeedEnabled ?? false}
                  pin={pin}
                  pinVerified={pinVerified}
                  onPinChange={handlePinChange}
                  onPinVerified={setPinVerified}
                  onTournamentCreated={async (slug) => {
                    await loadTournaments(slug);
                    await loadDetail(slug);
                  }}
                  onRefresh={() => loadDetail(selectedSlug)}
                  onNotify={pushToast}
                />
              )}

              {tab === 'telemetry' && (
                <TelemetryPanel
                  config={config}
                  health={health}
                  detail={detail}
                  latencyMs={latencyMs}
                />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
