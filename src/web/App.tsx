import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { LogIn, LogOut, Moon, ShieldCheck, Sun, Swords, Trophy, User, UserPlus } from 'lucide-react';
import type {
  AppConfig,
  AuthUser,
  ManagedTournament,
  Tournament,
  TournamentAccessInfo,
  TournamentDetailResponse,
} from '../shared/types';
import AuthModal from './components/AuthModal';
import BracketView from './components/BracketView';
import LeaderboardView from './components/LeaderboardView';
import RefereePanel from './components/RefereePanel';
import RegisterForm from './components/RegisterForm';
import ToastStack, { type ToastItem } from './components/ToastStack';

type Tab = 'bracket' | 'standings' | 'register' | 'referee';

const EMPTY_ACCESS: TournamentAccessInfo = { role: 'NONE', refereePin: null, referees: [] };

export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [myTournaments, setMyTournaments] = useState<ManagedTournament[]>([]);
  const [pinUnlockedSlug, setPinUnlockedSlug] = useState<string>('');
  const [selectedSlug, setSelectedSlug] = useState<string>('');
  const [detail, setDetail] = useState<TournamentDetailResponse | null>(null);
  const [accessInfo, setAccessInfo] = useState<TournamentAccessInfo>(EMPTY_ACCESS);

  const [inviteToken, setInviteToken] = useState<string>('');
  const [refInviteToken, setRefInviteToken] = useState<string>('');

  const [tab, setTab] = useState<Tab>('bracket');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [pin, setPin] = useState(() => sessionStorage.getItem('referee_pin') ?? '');
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('torneos_edge_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    const isLight = theme === 'light';
    const root = document.documentElement;
    root.classList.toggle('dark', !isLight);
    root.classList.toggle('light', isLight);
    root.style.colorScheme = isLight ? 'light' : 'dark';
    try {
      localStorage.setItem('torneos_edge_theme', theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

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
      setAccessInfo(EMPTY_ACCESS);
    }
  }, []);

  const loadMyTournaments = useCallback(async () => {
    try {
      const res = await fetch('/api/tournaments/mine', { cache: 'no-store' });
      if (!res.ok) {
        setMyTournaments([]);
        return [] as ManagedTournament[];
      }
      const data = (await res.json()) as { tournaments: ManagedTournament[] };
      setMyTournaments(data.tournaments);
      return data.tournaments;
    } catch {
      setMyTournaments([]);
      return [] as ManagedTournament[];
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

  const loadAccess = useCallback(
    async (slug: string) => {
      if (!slug) {
        setAccessInfo(EMPTY_ACCESS);
        return EMPTY_ACCESS;
      }
      const res = await fetch(`/api/tournaments/${encodeURIComponent(slug)}/access`, {
        headers: pin ? { 'X-Referee-Pin': pin } : {},
        cache: 'no-store',
      });
      if (!res.ok) {
        setAccessInfo(EMPTY_ACCESS);
        return EMPTY_ACCESS;
      }
      const data = (await res.json()) as TournamentAccessInfo;
      setAccessInfo(data);
      return data;
    },
    [pin],
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialTab = params.get('tab');
    const urlInvite = params.get('invite') ?? '';
    const urlRefInvite = params.get('refInvite') ?? '';
    const oauthStatus = params.get('auth');
    const oauthError = params.get('authError');

    if (oauthStatus || oauthError) {
      params.delete('auth');
      params.delete('authError');
      const cleaned = params.toString();
      const nextUrl = `${window.location.pathname}${cleaned ? `?${cleaned}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    }

    if (urlInvite) setInviteToken(urlInvite);
    if (urlRefInvite) setRefInviteToken(urlRefInvite);

    if (
      initialTab === 'register' ||
      initialTab === 'referee' ||
      initialTab === 'bracket' ||
      initialTab === 'standings'
    ) {
      setTab(initialTab);
    } else if (urlInvite) {
      setTab('register');
    } else if (urlRefInvite) {
      setTab('referee');
    }

    Promise.all([
      fetch('/api/config', { cache: 'no-store' }).then((r) => r.json() as Promise<AppConfig>),
      fetch('/api/auth/me', { cache: 'no-store' }).then(
        (r) => r.json() as Promise<{ user: AuthUser | null }>,
      ),
      loadTournaments(),
      loadMyTournaments(),
    ])
      .then(([cfg, authMe]) => {
        setConfig(cfg);
        setUser(authMe.user);
        if (oauthStatus === 'google' && authMe.user) {
          pushToast({
            type: 'success',
            title: `¡Bienvenido, ${authMe.user.name}!`,
            description: 'Sesión iniciada con Google.',
          });
        } else if (oauthError) {
          const msgMap: Record<string, string> = {
            google_cancelled: 'Inicio de sesión con Google cancelado.',
            google_unverified_email: 'Tu cuenta de Google no tiene un correo verificado.',
            google_state_mismatch: 'La solicitud de acceso expiró. Intenta nuevamente.',
            google_not_configured: 'Google OAuth aún no está configurado en este entorno.',
          };
          pushToast({
            type: 'error',
            title: 'No se pudo iniciar sesión con Google',
            description: msgMap[oauthError] ?? 'Ocurrió un error al autenticar. Intenta de nuevo.',
          });
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Error inicializando la aplicación.');
      })
      .finally(() => setLoading(false));
  }, [loadTournaments, loadMyTournaments, pushToast]);

  useEffect(() => {
    if (!selectedSlug) return;
    loadDetail(selectedSlug).catch((err) => {
      setError(err instanceof Error ? err.message : 'Error cargando torneo.');
    });
  }, [selectedSlug, loadDetail]);

  useEffect(() => {
    if (!selectedSlug) return;
    loadAccess(selectedSlug);
  }, [selectedSlug, user, loadAccess]);

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
    setMyTournaments([]);
    setPinUnlockedSlug('');
    setAccessInfo(EMPTY_ACCESS);
    pushToast({ type: 'info', title: 'Sesión cerrada' });
  };

  const navItems: { id: Tab; label: string; icon: typeof Swords }[] = [
    { id: 'bracket', label: 'Bracket en Vivo', icon: Swords },
    { id: 'standings', label: 'Tabla y Stats', icon: Trophy },
    { id: 'register', label: 'Inscribir Equipo', icon: UserPlus },
    { id: 'referee', label: 'Panel de Gestión', icon: ShieldCheck },
  ];

  const canManageScores = accessInfo.role === 'ORGANIZER' || accessInfo.role === 'REFEREE';

  const isSelectedManaged = useMemo(() => {
    if (!selectedSlug) return false;
    if (myTournaments.some((t) => t.slug === selectedSlug)) return true;
    if (pinUnlockedSlug && pinUnlockedSlug === selectedSlug && canManageScores) return true;
    return false;
  }, [selectedSlug, myTournaments, pinUnlockedSlug, canManageScores]);

  useEffect(() => {
    if (tab !== 'referee' || refInviteToken) return;
    const isManaged =
      myTournaments.some((t) => t.slug === selectedSlug) ||
      (pinUnlockedSlug && pinUnlockedSlug === selectedSlug && canManageScores);
    if (!isManaged && myTournaments.length > 0) {
      setSelectedSlug(myTournaments[0].slug);
    }
  }, [tab, refInviteToken, myTournaments, selectedSlug, pinUnlockedSlug, canManageScores]);

  const headerTournaments = useMemo(() => {
    if (tab !== 'referee') return tournaments;
    const owned = [...myTournaments] as Tournament[];
    if (pinUnlockedSlug && !owned.some((t) => t.slug === pinUnlockedSlug)) {
      const unlocked = tournaments.find((t) => t.slug === pinUnlockedSlug);
      if (unlocked) owned.push(unlocked);
    }
    return owned;
  }, [tab, tournaments, myTournaments, pinUnlockedSlug]);

  const refereeDetail = isSelectedManaged || Boolean(refInviteToken) ? detail : null;
  const refereeAccess = isSelectedManaged ? accessInfo : EMPTY_ACCESS;

  const oauthReturnTo = useMemo(() => {
    const params = new URLSearchParams();
    if (tab !== 'bracket') params.set('tab', tab);
    if (selectedSlug) params.set('t', selectedSlug);
    if (inviteToken) params.set('invite', inviteToken);
    if (refInviteToken) params.set('refInvite', refInviteToken);
    const qs = params.toString();
    return qs ? `/?${qs}` : '/';
  }, [tab, selectedSlug, inviteToken, refInviteToken]);

  return (
    <div className="relative min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-[#060913] dark:text-slate-100">
      {/* Ambient Background Orbs & Grid */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="arena-grid absolute inset-0 opacity-70" />
        <div className="absolute -top-40 left-1/4 h-96 w-96 rounded-full bg-orange-400/15 blur-[120px] dark:bg-orange-500/10" />
        <div className="absolute top-1/3 -right-32 h-96 w-96 rounded-full bg-sky-400/15 blur-[130px] dark:bg-sky-500/10" />
        <div className="absolute -bottom-32 left-1/3 h-80 w-80 rounded-full bg-emerald-400/15 blur-[120px] dark:bg-emerald-500/10" />
      </div>

      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/85 backdrop-blur-xl dark:border-slate-800/80 dark:bg-[#060913]/85">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <motion.div
              whileHover={{ rotate: 6, scale: 1.05 }}
              className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-amber-500 font-display text-lg font-bold text-slate-950 shadow-lg shadow-orange-500/25"
            >
              TE
            </motion.div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                Torneos Edge
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Plataforma de torneos y llaves en vivo
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Cambiar a modo día' : 'Cambiar a modo noche'}
              title={theme === 'dark' ? 'Cambiar a modo día' : 'Cambiar a modo noche'}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-orange-400 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-orange-500/50 dark:hover:text-white"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-400" />
                  <span>Modo Día</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-slate-700" />
                  <span>Modo Noche</span>
                </>
              )}
            </button>

            {headerTournaments.length > 0 && (
              <select
                aria-label="Seleccionar torneo"
                value={selectedSlug}
                onChange={(e) => setSelectedSlug(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-sm font-medium text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900/90 dark:text-white"
              >
                {headerTournaments.map((t) => (
                  <option key={t.id} value={t.slug}>
                    {user && t.organizer_id === user.id ? '★ ' : ''}
                    {t.name} ({t.status})
                  </option>
                ))}
              </select>
            )}

            {user ? (
              <div className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs shadow-xs dark:border-slate-700/80 dark:bg-slate-900/90">
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.name}
                    referrerPolicy="no-referrer"
                    className="h-5 w-5 rounded-full object-cover"
                  />
                ) : (
                  <User className="h-3.5 w-3.5 text-orange-500 dark:text-orange-400" />
                )}
                <span className="font-semibold text-slate-900 dark:text-white">{user.name}</span>
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Cerrar sesión"
                  className="ml-1 rounded-lg p-1 text-slate-500 transition hover:bg-slate-100 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-rose-300"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAuthModalMode('login');
                  setAuthModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold text-slate-800 shadow-xs transition hover:border-orange-500/60 hover:text-slate-950 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:hover:border-orange-500/50"
              >
                <LogIn className="h-3.5 w-3.5 text-orange-500 dark:text-orange-400" />
                Iniciar Sesión
              </button>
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
                  active
                    ? 'text-slate-950'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white'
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
          <div className="mb-4 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="glass-panel rounded-3xl border border-slate-200 p-12 text-center dark:border-slate-800/80">
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-orange-500 border-t-transparent" />
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">Cargando torneos...</p>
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
                  pinVerified={canManageScores}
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
                  theme={theme}
                  initialInviteToken={inviteToken}
                  onConsumeInviteToken={() => setInviteToken('')}
                  onRegistered={async () => {
                    await loadDetail(selectedSlug);
                    setTab('bracket');
                  }}
                  onNotify={pushToast}
                />
              )}

              {tab === 'referee' && (
                <RefereePanel
                  user={user}
                  detail={refereeDetail}
                  accessInfo={refereeAccess}
                  myTournaments={myTournaments}
                  selectedSlug={isSelectedManaged ? selectedSlug : ''}
                  googleAuthEnabled={config?.googleAuthEnabled ?? false}
                  oauthReturnTo={oauthReturnTo}
                  pin={pin}
                  refInviteToken={refInviteToken}
                  onPinChange={handlePinChange}
                  onRefreshAccess={() => loadAccess(selectedSlug)}
                  onSelectTournament={(slug) => setSelectedSlug(slug)}
                  onPinUnlocked={async (slug) => {
                    setPinUnlockedSlug(slug);
                    setSelectedSlug(slug);
                    await loadDetail(slug);
                    await loadAccess(slug);
                  }}
                  onClearPinUnlock={() => setPinUnlockedSlug('')}
                  onRefreshMyTournaments={loadMyTournaments}
                  onOpenAuth={(mode = 'login') => {
                    setAuthModalMode(mode);
                    setAuthModalOpen(true);
                  }}
                  onClearRefInvite={() => setRefInviteToken('')}
                  onTournamentCreated={async (slug) => {
                    await Promise.all([loadTournaments(slug), loadMyTournaments()]);
                    await loadDetail(slug);
                    await loadAccess(slug);
                  }}
                  onTournamentDeleted={async () => {
                    await Promise.all([loadTournaments(), loadMyTournaments()]);
                    setTab('bracket');
                  }}
                  onRefresh={() => loadDetail(selectedSlug)}
                  onNotify={pushToast}
                />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      <AuthModal
        open={authModalOpen}
        initialMode={authModalMode}
        googleAuthEnabled={config?.googleAuthEnabled ?? false}
        returnTo={oauthReturnTo}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(u) => {
          setUser(u);
          loadMyTournaments();
          pushToast({ type: 'success', title: `¡Bienvenido, ${u.name}!` });
        }}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
