import { useCallback, useEffect, useState } from 'react';
import type { AppConfig, Tournament, TournamentDetailResponse } from '../shared/types';
import BracketView from './components/BracketView';
import RefereePanel from './components/RefereePanel';
import RegisterForm from './components/RegisterForm';

type Tab = 'bracket' | 'register' | 'referee';

export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string>('');
  const [detail, setDetail] = useState<TournamentDetailResponse | null>(null);
  const [tab, setTab] = useState<Tab>('bracket');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
    const res = await fetch(`/api/tournaments/${encodeURIComponent(slug)}`, {
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error('No se pudo cargar el detalle del torneo.');
    }
    const data = (await res.json()) as TournamentDetailResponse;
    setDetail(data);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialTab = params.get('tab');
    if (initialTab === 'register' || initialTab === 'referee' || initialTab === 'bracket') {
      setTab(initialTab);
    }

    Promise.all([
      fetch('/api/config', { cache: 'no-store' }).then((r) => r.json() as Promise<AppConfig>),
      loadTournaments(),
    ])
      .then(([cfg]) => {
        setConfig(cfg);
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
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
      : config?.environment === 'staging'
        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
        : 'bg-sky-500/20 text-sky-300 border-sky-500/40';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500 font-bold text-slate-950">
              TE
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white">Torneos Edge</h1>
              <p className="text-xs text-slate-400">
                Cloudflare Workers · D1 · R2 · Turnstile · Workers AI
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {config && (
              <span
                className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase ${envBadgeColor}`}
              >
                {config.environment}
              </span>
            )}

            {tournaments.length > 0 && (
              <select
                aria-label="Seleccionar torneo"
                value={selectedSlug}
                onChange={(e) => setSelectedSlug(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm text-white focus:border-orange-500 focus:outline-none"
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

        <nav className="mx-auto flex max-w-7xl gap-2 px-4 pb-3">
          {(
            [
              ['bracket', 'Bracket en Vivo'],
              ['register', 'Inscribir Equipo'],
              ['referee', 'Panel Árbitro'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                tab === id
                  ? 'bg-orange-500 text-slate-950'
                  : 'bg-slate-800/70 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6">
        {error && (
          <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-10 text-center text-slate-400">
            Cargando plataforma desde Cloudflare Edge...
          </div>
        ) : (
          <>
            {tab === 'bracket' && (
              <BracketView
                detail={detail}
                onRefresh={() => loadDetail(selectedSlug)}
                onGoRegister={() => setTab('register')}
                onGoReferee={() => setTab('referee')}
              />
            )}

            {tab === 'register' && (
              <RegisterForm
                tournament={detail?.tournament ?? null}
                siteKey={config?.turnstileSiteKey ?? '1x00000000000000000000AA'}
                onRegistered={async () => {
                  await loadDetail(selectedSlug);
                  setTab('bracket');
                }}
              />
            )}

            {tab === 'referee' && (
              <RefereePanel
                detail={detail}
                demoSeedEnabled={config?.demoSeedEnabled ?? false}
                onTournamentCreated={async (slug) => {
                  await loadTournaments(slug);
                  await loadDetail(slug);
                }}
                onRefresh={() => loadDetail(selectedSlug)}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
