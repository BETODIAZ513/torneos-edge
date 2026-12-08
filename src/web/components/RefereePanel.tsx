import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import QRCode from 'qrcode';
import {
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Flag,
  KeyRound,
  Link2,
  Lock,
  LogIn,
  LogOut,
  Minus,
  Pause,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Swords,
  Timer,
  Trash2,
  Unlock,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  bandedRoundLabel,
  FORMAT_DESCRIPTIONS,
  FORMAT_LABELS,
  GAME_PRESETS,
  parseTournamentRules,
} from '../../shared/presets';
import { computeStandings } from '../../shared/standings';
import type {
  AuthUser,
  InviteTokenItem,
  ManagedTournament,
  Participant,
  TournamentAccessInfo,
  TournamentDetailResponse,
  TournamentFormat,
  TournamentRules,
} from '../../shared/types';
import GoogleSignInButton from './GoogleSignInButton';
import RosterImporter from './RosterImporter';
import TeamAvatar from './TeamAvatar';
import type { ToastItem } from './ToastStack';

interface RefereePanelProps {
  user: AuthUser | null;
  detail: TournamentDetailResponse | null;
  accessInfo: TournamentAccessInfo;
  myTournaments: ManagedTournament[];
  selectedSlug: string;
  googleAuthEnabled?: boolean;
  oauthReturnTo?: string;
  pin: string;
  refInviteToken: string;
  onPinChange: (nextPin: string) => void;
  onRefreshAccess: () => Promise<TournamentAccessInfo | void>;
  onSelectTournament: (slug: string) => void;
  onPinUnlocked: (slug: string) => Promise<void>;
  onClearPinUnlock: () => void;
  onRefreshMyTournaments: () => Promise<unknown>;
  onOpenAuth: (mode?: 'login' | 'register') => void;
  onClearRefInvite: () => void;
  onTournamentCreated: (slug: string) => Promise<void>;
  onTournamentDeleted: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (toast: Omit<ToastItem, 'id'>) => void;
}

function MatchStopwatch() {
  const [running, setRunning] = useState(false);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [running]);

  const mins = String(Math.floor(seconds / 60)).padStart(2, '0');
  const secs = String(seconds % 60).padStart(2, '0');

  return (
    <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
      <Timer className={`h-3 w-3 ${running ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'}`} />
      <span>
        {mins}:{secs}
      </span>
      <button
        type="button"
        title={running ? 'Pausar reloj' : 'Iniciar reloj'}
        onClick={() => setRunning((r) => !r)}
        className="rounded p-0.5 text-slate-700 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        {running ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
      </button>
      <button
        type="button"
        title="Reiniciar reloj"
        onClick={() => {
          setRunning(false);
          setSeconds(0);
        }}
        className="rounded p-0.5 text-slate-500 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800"
      >
        <RotateCcw className="h-3 w-3" />
      </button>
    </div>
  );
}

export default function RefereePanel({
  user,
  detail,
  accessInfo,
  myTournaments,
  selectedSlug,
  googleAuthEnabled = false,
  oauthReturnTo = '/',
  pin,
  refInviteToken,
  onPinChange,
  onRefreshAccess,
  onSelectTournament,
  onPinUnlocked,
  onClearPinUnlock,
  onRefreshMyTournaments,
  onOpenAuth,
  onClearRefInvite,
  onTournamentCreated,
  onTournamentDeleted,
  onRefresh,
  onNotify,
}: RefereePanelProps) {
  const [selectedPreset, setSelectedPreset] = useState<string>('dota2');
  const [newName, setNewName] = useState('');
  const [newGame, setNewGame] = useState('Dota 2');
  const [newFormat, setNewFormat] = useState<TournamentFormat>('GROUPS_DOUBLE_ELIM');
  const [newRules, setNewRules] = useState<TournamentRules>({ ...GAME_PRESETS[0].rules });
  const [requireInvite, setRequireInvite] = useState(true);
  const [initialTeams, setInitialTeams] = useState<string[]>([]);

  const [bulkTeams, setBulkTeams] = useState<string[]>([]);
  const [invites, setInvites] = useState<InviteTokenItem[]>([]);
  const [inviteQrModal, setInviteQrModal] = useState<{
    url: string;
    dataUrl: string;
    title: string;
  } | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [copiedPin, setCopiedPin] = useState(false);

  const [refEmail, setRefEmail] = useState('');
  const [showPinGate, setShowPinGate] = useState(false);
  const [manualTeamName, setManualTeamName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [scores, setScores] = useState<Record<string, { s1: number; s2: number }>>({});
  const [busy, setBusy] = useState(false);
  const [uploadingMatchId, setUploadingMatchId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const evidenceTargetRef = useRef<string | null>(null);
  const evidenceInputRef = useRef<HTMLInputElement | null>(null);

  const participantMap = useMemo(() => {
    const map = new Map<string, Participant>();
    for (const p of detail?.participants ?? []) map.set(p.id, p);
    return map;
  }, [detail?.participants]);

  const activeRules = useMemo(
    () => parseTournamentRules(detail?.tournament.rules_json),
    [detail?.tournament.rules_json],
  );

  const isOrganizer = accessInfo.role === 'ORGANIZER';
  const canReferee = accessInfo.role === 'ORGANIZER' || accessInfo.role === 'REFEREE';

  const loadInvites = async () => {
    if (!detail || !isOrganizer) {
      setInvites([]);
      return;
    }
    try {
      const res = await fetch(
        `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/invites`,
        {
          headers: pin ? { 'X-Referee-Pin': pin } : {},
          cache: 'no-store',
        },
      );
      if (res.ok) {
        const data = (await res.json()) as { invites: InviteTokenItem[] };
        setInvites(data.invites);
      }
    } catch {
      // Ignore background fetch error
    }
  };

  useEffect(() => {
    loadInvites();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.tournament.slug, isOrganizer]);

  const callApi = async (url: string, method: 'POST' | 'DELETE' = 'POST', body?: unknown) => {
    setBusy(true);
    setMessage(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (pin) headers['X-Referee-Pin'] = pin;

      const res = await fetch(url, {
        method,
        headers,
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
      });
      const data = (await res.json()) as {
        error?: string;
        idempotent?: boolean;
        refereePin?: string;
        teamsImported?: number;
        inserted?: number;
        slug?: string;
        role?: string;
        tournament?: { slug: string };
      };
      if (!res.ok) {
        const text = data.error || `Error HTTP ${res.status}`;
        setMessage({ type: 'err', text });
        onNotify({ type: 'error', title: 'No se pudo completar', description: text });
        return null;
      }
      return data;
    } catch {
      setMessage({ type: 'err', text: 'Error de red. Intenta de nuevo.' });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await callApi('/api/auth/verify', 'POST', {});
    if (res) {
      if (res.slug) {
        await onPinUnlocked(res.slug);
      } else {
        await onRefreshAccess();
      }
      setShowPinGate(false);
      setMessage({ type: 'ok', text: 'Acceso verificado correctamente.' });
      onNotify({ type: 'success', title: 'Acceso de árbitro desbloqueado' });
    }
  };

  const handleClearPin = async () => {
    onPinChange('');
    onClearPinUnlock();
    await onRefreshAccess();
    setMessage(null);
  };

  const handleAcceptRefInvite = async () => {
    if (!detail || !refInviteToken) return;
    if (!user) {
      onOpenAuth('register');
      return;
    }
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/referees/accept`,
      'POST',
      { token: refInviteToken },
    );
    if (res) {
      await onRefreshMyTournaments();
      onClearRefInvite();
      await onRefreshAccess();
      onNotify({
        type: 'success',
        title: '¡Ahora eres árbitro del torneo!',
        description: detail.tournament.name,
      });
    }
  };

  const applyPreset = (presetId: string) => {
    setSelectedPreset(presetId);
    const preset = GAME_PRESETS.find((g) => g.id === presetId);
    if (!preset) return;
    if (preset.gameName) setNewGame(preset.gameName);
    setNewFormat(preset.format);
    setNewRules({ ...preset.rules });
  };

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await callApi('/api/tournaments', 'POST', {
      name: newName,
      game: newGame,
      format: newFormat,
      rules: newRules,
      requireInvite,
      initialTeams,
    });
    if (res?.tournament?.slug) {
      setNewName('');
      setInitialTeams([]);
      const importedMsg =
        res.teamsImported && res.teamsImported > 0
          ? ` con ${res.teamsImported} equipos importados.`
          : '.';
      setMessage({ type: 'ok', text: `Torneo creado correctamente${importedMsg}` });
      onNotify({ type: 'success', title: 'Torneo creado' });
      await onTournamentCreated(res.tournament.slug);
    }
  };

  const handleBulkImport = async () => {
    if (!detail || bulkTeams.length === 0) return;
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/participants/bulk`,
      'POST',
      { names: bulkTeams },
    );
    if (res) {
      setBulkTeams([]);
      setMessage({
        type: 'ok',
        text: `Se importaron ${res.inserted ?? 0} equipos nuevos al torneo.`,
      });
      onNotify({ type: 'success', title: 'Equipos importados' });
      await onRefresh();
    }
  };

  const handleGenerateInvites = async (kind: 'TEAM' | 'REFEREE', count: number) => {
    if (!detail) return;
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/invites`,
      'POST',
      { kind, count },
    );
    if (res) {
      await loadInvites();
      onNotify({
        type: 'success',
        title: `Se ${count === 1 ? 'creó' : 'crearon'} ${count} enlace(s) de un solo uso`,
      });
    }
  };

  const handleRevokeInvite = async (token: string) => {
    if (!detail) return;
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/invites/${encodeURIComponent(token)}`,
      'DELETE',
    );
    if (res) {
      await loadInvites();
      onNotify({ type: 'info', title: 'Invitación revocada' });
    }
  };

  const inviteUrlFor = (inv: InviteTokenItem) => {
    if (!detail) return '';
    if (inv.kind === 'REFEREE') {
      return `${window.location.origin}/?tab=referee&t=${encodeURIComponent(detail.tournament.slug)}&refInvite=${encodeURIComponent(inv.token)}`;
    }
    return `${window.location.origin}/?tab=register&t=${encodeURIComponent(detail.tournament.slug)}&invite=${encodeURIComponent(inv.token)}`;
  };

  const handleCopyInviteUrl = async (inv: InviteTokenItem) => {
    const url = inviteUrlFor(inv);
    await navigator.clipboard.writeText(url);
    setCopiedToken(inv.token);
    onNotify({ type: 'success', title: 'Enlace de un solo uso copiado' });
    window.setTimeout(() => setCopiedToken(null), 1800);
  };

  const handleShowInviteQr = async (inv: InviteTokenItem) => {
    const url = inviteUrlFor(inv);
    const dataUrl = await QRCode.toDataURL(url, {
      width: 240,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    });
    setInviteQrModal({
      url,
      dataUrl,
      title:
        inv.kind === 'REFEREE'
          ? 'QR Único de Árbitro'
          : 'QR Único de Inscripción de Equipo',
    });
  };

  const handleRotatePin = async () => {
    if (!detail) return;
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/referee-pin/rotate`,
    );
    if (res?.refereePin) {
      await onRefreshAccess();
      onNotify({ type: 'success', title: 'Nuevo PIN de árbitro generado' });
    }
  };

  const handleAssignReferee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !refEmail.trim()) return;
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/referees`,
      'POST',
      { email: refEmail.trim() },
    );
    if (res) {
      setRefEmail('');
      await onRefreshAccess();
      onNotify({ type: 'success', title: 'Árbitro asignado al torneo' });
    }
  };

  const handleRemoveReferee = async (userId: string) => {
    if (!detail) return;
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/referees/${encodeURIComponent(userId)}`,
      'DELETE',
    );
    if (res) {
      await onRefreshAccess();
      onNotify({ type: 'info', title: 'Árbitro retirado' });
    }
  };

  const handleAddManualParticipant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !manualTeamName.trim()) return;
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/participants/manual`,
      'POST',
      { name: manualTeamName.trim() },
    );
    if (res) {
      setManualTeamName('');
      onNotify({ type: 'success', title: 'Equipo agregado' });
      await onRefresh();
    }
  };

  const handleShuffle = async () => {
    if (!detail) return;
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/shuffle`,
    );
    if (res) {
      setMessage({ type: 'ok', text: 'Orden de cruces mezclado aleatoriamente.' });
      onNotify({ type: 'info', title: 'Orden mezclado' });
      await onRefresh();
    }
  };

  const handleRemoveParticipant = async (participantId: string, name: string) => {
    if (!detail) return;
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/participants/${encodeURIComponent(participantId)}`,
      'DELETE',
    );
    if (res) {
      onNotify({ type: 'info', title: 'Equipo retirado', description: name });
      await onRefresh();
    }
  };

  const handleStart = async () => {
    if (!detail) return;
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/start`,
    );
    if (res) {
      setMessage({ type: 'ok', text: 'Torneo iniciado correctamente.' });
      onNotify({ type: 'success', title: '¡Torneo iniciado!' });
      await onRefresh();
    }
  };

  const handleAdvancePlayoffs = async () => {
    if (!detail) return;
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/advance-playoffs`,
    );
    if (res) {
      setMessage({ type: 'ok', text: 'Playoffs generados desde la tabla de grupos.' });
      onNotify({ type: 'success', title: '¡Playoffs generados!' });
      await onRefresh();
    }
  };

  const handleDeleteTournament = async () => {
    if (!detail) return;
    const res = await callApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}`,
      'DELETE',
    );
    if (res) {
      setConfirmDelete(false);
      onNotify({ type: 'info', title: 'Torneo eliminado' });
      await onTournamentDeleted();
    }
  };

  const handleResult = async (matchId: string, s1: number, s2: number, walkover?: 1 | 2) => {
    const res = await callApi(`/api/matches/${encodeURIComponent(matchId)}/result`, 'POST', {
      score1: s1,
      score2: s2,
      walkover,
    });
    if (res) {
      setMessage({
        type: 'ok',
        text: walkover
          ? 'Victoria por Walkover (W.O.) registrada.'
          : res.idempotent
            ? 'El resultado ya estaba registrado.'
            : 'Marcador guardado y cuadro actualizado.',
      });
      onNotify({ type: 'success', title: 'Marcador actualizado' });
      await onRefresh();
    }
  };

  const handleEvidenceSelected = async (file: File | undefined) => {
    const matchId = evidenceTargetRef.current;
    if (!file || !matchId) return;
    setUploadingMatchId(matchId);
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/evidence`, {
        method: 'POST',
        headers: pin ? { 'X-Referee-Pin': pin } : {},
        body: fd,
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        onNotify({ type: 'error', title: 'Error subiendo evidencia', description: data.error });
      } else {
        onNotify({ type: 'success', title: 'Evidencia adjuntada al partido' });
        await onRefresh();
      }
    } catch {
      onNotify({ type: 'error', title: 'Error de red subiendo imagen' });
    } finally {
      setUploadingMatchId(null);
      evidenceTargetRef.current = null;
      if (evidenceInputRef.current) evidenceInputRef.current.value = '';
    }
  };

  const handleExportCsv = () => {
    if (!detail) return;
    const rows = computeStandings(
      detail.participants,
      detail.matches,
      detail.tournament.status,
      activeRules,
    );
    const lines = [
      ['Pos', 'Equipo', 'Grupo', 'PJ', 'G', 'E', 'P', 'PF', 'PC', 'Dif', 'Pts', 'Estado'].join(','),
      ...rows.map((r, i) =>
        [
          i + 1,
          `"${r.participant.name.replace(/"/g, '""')}"`,
          r.groupName ?? '-',
          r.played,
          r.wins,
          r.draws,
          r.losses,
          r.pointsFor,
          r.pointsAgainst,
          r.diff,
          r.points,
          r.state,
        ].join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${detail.tournament.slug}-resultados.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify({ type: 'success', title: 'Archivo CSV descargado' });
  };

  const getScore = (matchId: string) => scores[matchId] ?? { s1: 0, s2: 0 };
  const setScore = (matchId: string, s1: number, s2: number) => {
    setScores((prev) => ({
      ...prev,
      [matchId]: { s1: Math.max(0, s1), s2: Math.max(0, s2) },
    }));
  };

  const pendingMatches = (detail?.matches ?? []).filter(
    (m) => m.status === 'PENDING' && m.p1_id && m.p2_id,
  );
  const finishedMatches = (detail?.matches ?? []).filter((m) => m.status === 'FINISHED');
  const groupMatches = (detail?.matches ?? []).filter((m) => m.stage === 'GROUP');
  const playoffMatches = (detail?.matches ?? []).filter((m) => m.stage !== 'GROUP');
  const readyForPlayoffs =
    detail &&
    (detail.tournament.format === 'GROUPS_SINGLE_ELIM' ||
      detail.tournament.format === 'GROUPS_DOUBLE_ELIM') &&
    detail.tournament.status === 'IN_PROGRESS' &&
    groupMatches.length > 0 &&
    groupMatches.every((m) => m.status === 'FINISHED') &&
    playoffMatches.length === 0;

  const seriesPresets =
    activeRules.bestOf === 5
      ? [
          [3, 0],
          [3, 1],
          [3, 2],
          [0, 3],
        ]
      : activeRules.bestOf === 3
        ? [
            [2, 0],
            [2, 1],
            [1, 2],
            [0, 2],
          ]
        : [
            [1, 0],
            [2, 1],
            [0, 1],
          ];

  return (
    <div className="space-y-6">
      <input
        ref={evidenceInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => handleEvidenceSelected(e.target.files?.[0])}
      />

      {/* Single-Use Referee Invitation Banner */}
      {refInviteToken && detail && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-sky-300 bg-sky-50 p-5 dark:border-sky-500/40 dark:bg-sky-500/10"
        >
          <div className="flex items-center gap-3">
            <UserCheck className="h-6 w-6 text-sky-600 dark:text-sky-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Invitación de un solo uso para ser Árbitro en {detail.tournament.name}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {user
                  ? `Conectado como ${user.name}. Pulsa aceptar para vincular este torneo a tu cuenta.`
                  : 'Inicia sesión o crea tu cuenta para aceptar el rol de árbitro.'}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleAcceptRefInvite}
              className="rounded-xl bg-sky-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-sky-400 dark:bg-sky-400 dark:hover:bg-sky-300"
            >
              {user ? 'Aceptar rol de Árbitro' : 'Iniciar sesión y aceptar'}
            </button>
            <button
              type="button"
              onClick={onClearRefInvite}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-transparent dark:text-slate-300"
            >
              Ignorar
            </button>
          </div>
        </motion.div>
      )}

      {/* ACCESS GATE WHEN NOT LOGGED IN AND NO ACTIVE ROLE */}
      {!user && !canReferee && (
        <div className="mx-auto max-w-xl py-4 space-y-4">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-panel rounded-3xl border border-slate-200 p-7 text-center dark:border-slate-800/80"
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-100 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400">
              <Sparkles className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">
              Panel de Gestión de Torneos
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Inicia sesión o crea tu cuenta para organizar tus torneos, importar listas desde
              Excel o foto, generar enlaces de un solo uso y designar a tus árbitros.
            </p>

            <div className="mt-6 space-y-4">
              {googleAuthEnabled && (
                <div className="mx-auto max-w-xs space-y-3">
                  <GoogleSignInButton returnTo={oauthReturnTo} />
                  <div className="relative flex items-center">
                    <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                    <span className="mx-3 shrink text-[11px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      o con correo
                    </span>
                    <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-6 py-3 text-sm font-bold text-slate-950 transition hover:brightness-110"
                >
                  <LogIn className="h-4 w-4" />
                  Iniciar Sesión
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('register')}
                  className="rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-800 shadow-xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800"
                >
                  Crear Cuenta
                </button>
              </div>
            </div>
          </motion.div>

          <div className="text-center">
            <button
              type="button"
              onClick={() => setShowPinGate((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 transition hover:text-sky-600 dark:text-slate-400 dark:hover:text-sky-300"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {showPinGate
                ? 'Ocultar acceso por PIN'
                : '¿El organizador te dio un PIN de árbitro?'}
            </button>
          </div>

          {showPinGate && (
            <motion.form
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              onSubmit={handleVerifyPin}
              className="glass-panel rounded-3xl border border-slate-200 p-6 dark:border-slate-800/80"
            >
              <div className="flex items-center gap-2.5">
                <Lock className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Acceso directo con PIN del torneo
                </h3>
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Ingresa el PIN generado por el organizador para habilitar la carga de marcadores en
                ese torneo.
              </p>
              <div className="mt-3 flex gap-2.5">
                <input
                  type="password"
                  required
                  value={pin}
                  onChange={(e) => onPinChange(e.target.value)}
                  placeholder="PIN del torneo"
                  className="flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-center font-mono text-sm tracking-widest text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/90 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={busy || !pin.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4" />
                  {busy ? 'Verificando...' : 'Validar PIN'}
                </button>
              </div>
              {message && (
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>{message.text}</span>
                </div>
              )}
            </motion.form>
          )}
        </div>
      )}

      {/* ACTIVE ROLE STATUS BAR */}
      {(user || canReferee) && (
        <div className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-300 px-5 py-3 dark:border-emerald-500/30">
          <div className="flex flex-wrap items-center gap-2.5 text-sm">
            <Unlock className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            {user && (
              <span className="font-semibold text-slate-900 dark:text-white">
                {user.name}{' '}
                <span className="text-xs text-slate-500 dark:text-slate-400">({user.email})</span>
              </span>
            )}
            {detail && canReferee && (
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                  isOrganizer
                    ? 'bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-300'
                    : 'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300'
                }`}
              >
                {isOrganizer ? 'Organizador (y Árbitro)' : 'Árbitro asignado'}
              </span>
            )}
          </div>

          {pin && !user && (
            <button
              type="button"
              onClick={handleClearPin}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-rose-200"
            >
              <LogOut className="h-3.5 w-3.5" />
              Salir del PIN
            </button>
          )}
        </div>
      )}

      {/* MY TOURNAMENTS SELECTOR (Strictly scoped to the signed-in account) */}
      {user && (
        <div className="glass-panel rounded-3xl border border-slate-200 p-5 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-orange-500 dark:text-orange-400" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Mis Torneos ({myTournaments.length})
              </h3>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Solo aparecen torneos creados por tu cuenta o donde eres árbitro
            </span>
          </div>

          {myTournaments.length === 0 ? (
            <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
              Aún no tienes torneos asociados a tu cuenta. Crea uno nuevo abajo.
            </p>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {myTournaments.map((mt) => {
                const active = selectedSlug === mt.slug;
                return (
                  <button
                    key={mt.id}
                    type="button"
                    onClick={() => onSelectTournament(mt.slug)}
                    className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                      active
                        ? 'border-orange-500 bg-orange-50 text-slate-950 shadow-xs dark:border-orange-400 dark:bg-orange-500/15 dark:text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <span className="font-bold">{mt.name}</span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        mt.my_role === 'ORGANIZER'
                          ? 'bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-300'
                          : 'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300'
                      }`}
                    >
                      {mt.my_role === 'ORGANIZER' ? 'Organizador' : 'Árbitro'}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                      {mt.status}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* CREATE TOURNAMENT + AI ROSTER IMPORTER */}
      {(user || isOrganizer) && (
        <form
          onSubmit={handleCreateTournament}
          className="glass-panel rounded-3xl border border-slate-200 p-6 space-y-5 dark:border-slate-800/80"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-orange-500 dark:text-orange-400" />
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Crear Nuevo Torneo
              </h2>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Serás el organizador y también podrás arbitrar los partidos
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {GAME_PRESETS.map((preset) => {
              const active = selectedPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id)}
                  className={`rounded-xl border px-3.5 py-2 text-left transition ${
                    active
                      ? 'border-orange-500 bg-orange-50 text-slate-900 dark:border-orange-400 dark:bg-orange-500/15 dark:text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-bold">{preset.label}</div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">{preset.hint}</div>
                </button>
              );
            })}
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Nombre del torneo
              </label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ej. Copa Ingeniería 2026"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/90 dark:text-white dark:placeholder:text-slate-600"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Juego / Deporte
              </label>
              <input
                type="text"
                required
                value={newGame}
                onChange={(e) => setNewGame(e.target.value)}
                placeholder="Ej. Dota 2, Valorant, Fútbol 7"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/90 dark:text-white dark:placeholder:text-slate-600"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Formato de competencia
              </label>
              <select
                value={newFormat}
                onChange={(e) => setNewFormat(e.target.value as TournamentFormat)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/90 dark:text-white"
              >
                {(Object.keys(FORMAT_LABELS) as TournamentFormat[]).map((fmt) => (
                  <option key={fmt} value={fmt}>
                    {FORMAT_LABELS[fmt]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-center gap-2">
              <span className="text-slate-500 dark:text-slate-400">Serie:</span>
              {([1, 3, 5] as const).map((bo) => (
                <button
                  key={bo}
                  type="button"
                  onClick={() => setNewRules((r) => ({ ...r, bestOf: bo }))}
                  className={`rounded-lg px-2.5 py-1 font-mono font-bold ${
                    newRules.bestOf === bo
                      ? 'bg-orange-500 text-slate-950'
                      : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  Bo{bo}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <span className="text-slate-500 dark:text-slate-400">Gran Final:</span>
              {([1, 3, 5] as const).map((bo) => (
                <button
                  key={bo}
                  type="button"
                  onClick={() => setNewRules((r) => ({ ...r, finalBestOf: bo }))}
                  className={`rounded-lg px-2.5 py-1 font-mono font-bold ${
                    newRules.finalBestOf === bo
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  Bo{bo}
                </button>
              ))}
            </div>

            {(newFormat === 'ROUND_ROBIN' || newFormat.startsWith('GROUPS_')) && (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Grupos:</span>
                  {([1, 2] as const).map((gc) => (
                    <button
                      key={gc}
                      type="button"
                      onClick={() => setNewRules((r) => ({ ...r, groupCount: gc }))}
                      className={`rounded-lg px-2.5 py-1 font-mono font-bold ${
                        newRules.groupCount === gc
                          ? 'bg-sky-400 text-slate-950'
                          : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {gc} {gc === 1 ? 'Grupo' : 'Grupos'}
                    </button>
                  ))}
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={newRules.allowDraws}
                    onChange={(e) => setNewRules((r) => ({ ...r, allowDraws: e.target.checked }))}
                    className="h-4 w-4 rounded accent-orange-500"
                  />
                  Permitir empates en grupos
                </label>
              </>
            )}

            <label className="inline-flex cursor-pointer items-center gap-2 text-slate-800 dark:text-slate-200">
              <input
                type="checkbox"
                checked={requireInvite}
                onChange={(e) => setRequireInvite(e.target.checked)}
                className="h-4 w-4 rounded accent-emerald-500"
              />
              Exigir enlace de un solo uso para inscripciones
            </label>
          </div>

          <RosterImporter
            teams={initialTeams}
            pinHeader={pin}
            onChangeTeams={setInitialTeams}
            onSuggestions={(sName, sGame) => {
              if (!newName.trim() && sName) setNewName(sName);
              if (sGame) setNewGame(sGame);
            }}
            compact
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {FORMAT_DESCRIPTIONS[newFormat]}
            </p>
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-6 py-2.5 text-sm font-bold text-slate-950 transition hover:brightness-110 disabled:opacity-50"
            >
              {initialTeams.length > 0
                ? `Crear Torneo e Importar ${initialTeams.length} Equipos`
                : 'Crear Torneo'}
            </button>
          </div>
        </form>
      )}

      {/* Logged-in user: optional collapsed PIN access for another organizer's tournament */}
      {user && !canReferee && (
        <div className="space-y-3">
          <div className="text-center">
            <button
              type="button"
              onClick={() => setShowPinGate((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 transition hover:text-sky-600 dark:text-slate-400 dark:hover:text-sky-300"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {showPinGate
                ? 'Ocultar acceso por PIN'
                : '¿Tienes un PIN de árbitro para acceder a otro torneo?'}
            </button>
          </div>

          {showPinGate && (
            <motion.form
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              onSubmit={handleVerifyPin}
              className="glass-panel mx-auto max-w-xl rounded-3xl border border-slate-200 p-5 dark:border-slate-800/80"
            >
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Entrar con PIN de árbitro
                </h3>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Ingresa el PIN de torneo que te compartió el organizador para arbitrarlo.
              </p>
              <div className="mt-3 flex gap-2">
                <input
                  type="password"
                  required
                  value={pin}
                  onChange={(e) => onPinChange(e.target.value)}
                  placeholder="PIN del torneo"
                  className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-center font-mono text-sm text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={busy || !pin.trim()}
                  className="rounded-xl bg-sky-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                >
                  {busy ? 'Verificando...' : 'Entrar como Árbitro'}
                </button>
              </div>
            </motion.form>
          )}
        </div>
      )}

      {message && (user || canReferee) && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className={`flex items-center gap-2.5 rounded-2xl border p-4 text-sm ${
            message.type === 'ok'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200'
              : 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200'
          }`}
        >
          {message.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0" />
          )}
          <span>{message.text}</span>
        </motion.div>
      )}

      {/* ORGANIZER: SINGLE-USE INVITES + REFEREE TEAM MANAGEMENT */}
      {detail && isOrganizer && (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Single-Use Invite Links */}
          <div className="glass-panel rounded-3xl border border-slate-200 p-6 space-y-4 dark:border-slate-800/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-orange-500 dark:text-orange-400" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Enlaces de Invitación (Un Solo Uso)
                </h3>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleGenerateInvites('TEAM', 1)}
                  className="rounded-lg border border-orange-300 bg-orange-50 px-2.5 py-1 text-[11px] font-bold text-orange-700 hover:bg-orange-100 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300 dark:hover:bg-orange-500/25"
                >
                  +1 Equipo
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleGenerateInvites('TEAM', 4)}
                  className="rounded-lg border border-orange-300 bg-orange-50 px-2.5 py-1 text-[11px] font-bold text-orange-700 hover:bg-orange-100 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300 dark:hover:bg-orange-500/25"
                >
                  +4 Equipos
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleGenerateInvites('REFEREE', 1)}
                  className="rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1 text-[11px] font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300 dark:hover:bg-sky-500/25"
                >
                  +1 Árbitro
                </button>
              </div>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cada enlace funciona una sola vez y queda anulado automáticamente en cuanto se usa.
            </p>

            {invites.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 p-5 text-center text-xs text-slate-500 dark:border-slate-800">
                Aún no generaste enlaces únicos para este torneo.
              </div>
            ) : (
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {invites.map((inv) => {
                  const used = inv.used_at !== null;
                  return (
                    <div
                      key={inv.token}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs ${
                        used
                          ? 'border-slate-200 bg-slate-100/70 opacity-65 dark:border-slate-800/70 dark:bg-slate-950/40'
                          : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/85'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              inv.kind === 'REFEREE'
                                ? 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300'
                                : 'bg-orange-100 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300'
                            }`}
                          >
                            {inv.kind === 'REFEREE' ? 'ÁRBITRO' : 'EQUIPO'}
                          </span>
                          <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                            {inv.token.slice(0, 10)}…
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {used
                            ? `Usado por: ${inv.used_by_name ?? 'Registrado'}`
                            : 'Disponible (1 uso)'}
                        </p>
                      </div>

                      {!used ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleCopyInviteUrl(inv)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-orange-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-orange-500/40"
                          >
                            {copiedToken === inv.token ? (
                              <Check className="h-3 w-3 text-emerald-500 dark:text-emerald-400" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            Copiar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleShowInviteQr(inv)}
                            title="Ver QR individual"
                            className="rounded-lg border border-slate-300 bg-slate-50 p-1.5 text-slate-600 hover:border-sky-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-sky-500/40"
                          >
                            <QrCode className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRevokeInvite(inv.token)}
                            title="Revocar enlace"
                            className="rounded-lg p-1.5 text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                          Consumido
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Assigned Referees & Tournament PIN */}
          <div className="glass-panel rounded-3xl border border-slate-200 p-6 space-y-4 dark:border-slate-800/80">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Árbitros del Torneo
              </h3>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/80">
              <div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  PIN de árbitro exclusivo de este torneo
                </span>
                {accessInfo.refereePin ? (
                  <div className="mt-0.5 flex items-center gap-2 font-mono text-lg font-bold tracking-widest text-sky-700 dark:text-sky-300">
                    <KeyRound className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                    {accessInfo.refereePin}
                  </div>
                ) : (
                  <p className="mt-0.5 text-xs text-slate-500">
                    Aún no tiene PIN asignado
                  </p>
                )}
              </div>
              <div className="flex gap-1.5">
                {accessInfo.refereePin && (
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(accessInfo.refereePin!);
                      setCopiedPin(true);
                      onNotify({ type: 'success', title: 'PIN copiado' });
                      window.setTimeout(() => setCopiedPin(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {copiedPin ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copiar
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRotatePin}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 hover:border-orange-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-orange-500/40"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {accessInfo.refereePin ? 'Generar nuevo PIN' : 'Generar PIN'}
                </button>
              </div>
            </div>

            <form onSubmit={handleAssignReferee} className="flex gap-2">
              <input
                type="email"
                required
                value={refEmail}
                onChange={(e) => setRefEmail(e.target.value)}
                placeholder="Asignar árbitro por correo registrado"
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/90 dark:text-white dark:placeholder:text-slate-500"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-sky-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-sky-400"
              >
                Asignar
              </button>
            </form>

            {accessInfo.referees.length === 0 ? (
              <p className="text-xs text-slate-500">
                No hay otros árbitros vinculados por cuenta. Tú puedes arbitrar o compartir el PIN
                / enlace de árbitro.
              </p>
            ) : (
              <div className="space-y-2">
                {accessInfo.referees.map((ref) => (
                  <div
                    key={ref.id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/70"
                  >
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">{ref.name}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{ref.email}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveReferee(ref.id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TOURNAMENT CONTROL & REFEREE MATCH SCORING */}
      {detail && canReferee && (
        <div className="glass-panel rounded-3xl border border-slate-200 p-6 space-y-6 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
            <div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Control de {detail.tournament.name}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Formato:{' '}
                <strong className="text-sky-700 dark:text-sky-300">
                  {FORMAT_LABELS[detail.tournament.format || 'SINGLE_ELIM']}
                </strong>{' '}
                · Estado:{' '}
                <strong className="text-orange-600 dark:text-orange-300">
                  {detail.tournament.status}
                </strong>{' '}
                · Equipos: {detail.participants.length}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {detail.matches.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:border-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-slate-600"
                >
                  <Download className="h-3.5 w-3.5" />
                  Exportar CSV
                </button>
              )}

              {isOrganizer &&
                detail.tournament.status === 'OPEN' &&
                detail.participants.length >= 2 && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleShuffle}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:border-orange-400 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-orange-500/40"
                    >
                      <Shuffle className="h-3.5 w-3.5 text-orange-500 dark:text-orange-400" />
                      Mezclar Seeds
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleStart}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 disabled:opacity-50"
                    >
                      <Swords className="h-3.5 w-3.5" />
                      Iniciar Torneo
                    </button>
                  </>
                )}

              {isOrganizer && readyForPlayoffs && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleAdvancePlayoffs}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-lg shadow-amber-500/25 transition hover:brightness-110 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Clasificar a Playoffs
                </button>
              )}

              {isOrganizer &&
                (!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Eliminar
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleDeleteTournament}
                      className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-500"
                    >
                      Confirmar borrado
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-xl bg-slate-200 px-3 py-2 text-xs text-slate-700 hover:bg-slate-300 dark:bg-slate-800 dark:text-slate-300"
                    >
                      Cancelar
                    </button>
                  </div>
                ))}
            </div>
          </div>

          {/* Organizer: Add teams manually or via Excel/Photo while OPEN */}
          {isOrganizer && detail.tournament.status === 'OPEN' && (
            <div className="space-y-4">
              <form onSubmit={handleAddManualParticipant} className="flex flex-wrap gap-2.5">
                <input
                  type="text"
                  minLength={2}
                  maxLength={40}
                  value={manualTeamName}
                  onChange={(e) => setManualTeamName(e.target.value)}
                  placeholder="Agregar equipo directamente (nombre)"
                  className="min-w-[220px] flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/90 dark:text-white dark:placeholder:text-slate-600"
                />
                <button
                  type="submit"
                  disabled={busy || manualTeamName.trim().length < 2}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white transition hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-800 dark:hover:bg-slate-700"
                >
                  <UserPlus className="h-3.5 w-3.5 text-orange-400" />
                  Agregar equipo
                </button>
              </form>

              <RosterImporter
                teams={bulkTeams}
                pinHeader={pin}
                onChangeTeams={setBulkTeams}
                compact
              />
              {bulkTeams.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleBulkImport}
                  className="rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                >
                  Confirmar e Importar {bulkTeams.length} Equipos
                </button>
              )}

              {detail.participants.length > 0 && (
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {detail.participants.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-xs dark:border-slate-800 dark:bg-slate-950/80 dark:shadow-none"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <TeamAvatar participant={p} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-900 dark:text-white">
                            {p.name}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500">Seed #{p.seed}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        title={`Retirar a ${p.name}`}
                        onClick={() => handleRemoveParticipant(p.id, p.name)}
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Pending Matches */}
          {detail.tournament.status !== 'OPEN' && (
            <div className="space-y-4">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Partidos pendientes ({pendingMatches.length})
              </h4>

              {pendingMatches.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {readyForPlayoffs
                    ? 'Todos los partidos de grupos terminaron. El organizador debe pulsar "Clasificar a Playoffs".'
                    : 'No hay partidos pendientes por ahora.'}
                </p>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {pendingMatches.map((m) => {
                    const p1 = m.p1_id ? participantMap.get(m.p1_id) : undefined;
                    const p2 = m.p2_id ? participantMap.get(m.p2_id) : undefined;
                    const val = getScore(m.id);
                    const canDrawHere = activeRules.allowDraws && m.stage === 'GROUP';

                    return (
                      <div
                        key={m.id}
                        className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-950/90 dark:shadow-none"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-orange-600 dark:text-orange-400">
                            {bandedRoundLabel(m.round, detail.tournament.format)}
                            {m.group_name ? ` · Grupo ${m.group_name}` : ''} · #{m.match_number}
                          </span>
                          <MatchStopwatch />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex gap-1">
                            {seriesPresets.map(([a, b]) => (
                              <button
                                key={`${a}-${b}`}
                                type="button"
                                onClick={() => setScore(m.id, a, b)}
                                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] text-slate-700 hover:border-orange-400 hover:text-slate-950 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-orange-500/40 dark:hover:text-white"
                              >
                                {a}-{b}
                              </button>
                            ))}
                            {canDrawHere && (
                              <button
                                type="button"
                                onClick={() => setScore(m.id, 1, 1)}
                                className="rounded-md border border-sky-300 bg-sky-50 px-2 py-0.5 font-mono text-[10px] text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300"
                              >
                                1-1
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={uploadingMatchId === m.id}
                            onClick={() => {
                              evidenceTargetRef.current = m.id;
                              evidenceInputRef.current?.click();
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-semibold text-slate-700 hover:border-sky-400 hover:text-sky-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-sky-500/40 dark:hover:text-sky-300"
                          >
                            <Camera className="h-3 w-3" />
                            {m.evidence_key ? 'Cambiar foto' : 'Subir evidencia'}
                          </button>
                        </div>

                        {[
                          { team: p1, score: val.s1, slot: 1 as const },
                          { team: p2, score: val.s2, slot: 2 as const },
                        ].map((row) => (
                          <div
                            key={row.slot}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800/80 dark:bg-slate-900/60"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <TeamAvatar participant={row.team} size="sm" />
                              <span className="truncate text-sm font-medium text-slate-900 dark:text-white">
                                {row.team?.name ?? 'TBD'}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                title={`Victoria W.O. para ${row.team?.name ?? 'Equipo'}`}
                                disabled={busy}
                                onClick={() => handleResult(m.id, 0, 0, row.slot)}
                                className="inline-flex items-center gap-0.5 rounded-lg border border-amber-300 bg-amber-50 px-1.5 py-1 text-[10px] font-bold text-amber-800 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20"
                              >
                                <Flag className="h-2.5 w-2.5" />
                                W.O.
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setScore(
                                    m.id,
                                    row.slot === 1 ? val.s1 - 1 : val.s1,
                                    row.slot === 2 ? val.s2 - 1 : val.s2,
                                  )
                                }
                                className="rounded-lg border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <input
                                type="number"
                                min={0}
                                value={row.score}
                                onChange={(e) =>
                                  setScore(
                                    m.id,
                                    row.slot === 1 ? Number(e.target.value) : val.s1,
                                    row.slot === 2 ? Number(e.target.value) : val.s2,
                                  )
                                }
                                className="w-12 rounded-lg border border-slate-300 bg-white py-1 text-center font-mono text-sm font-bold text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setScore(
                                    m.id,
                                    row.slot === 1 ? val.s1 + 1 : val.s1,
                                    row.slot === 2 ? val.s2 + 1 : val.s2,
                                  )
                                }
                                className="rounded-lg border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}

                        <button
                          type="button"
                          disabled={busy || (val.s1 === val.s2 && !canDrawHere)}
                          onClick={() => handleResult(m.id, val.s1, val.s2)}
                          className="w-full rounded-xl bg-orange-500 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-orange-400 disabled:opacity-50"
                        >
                          {val.s1 === val.s2 && !canDrawHere
                            ? 'Define un ganador (sin empates)'
                            : 'Guardar Marcador'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Finished Matches */}
          {finishedMatches.length > 0 && (
            <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Partidos finalizados ({finishedMatches.length})
              </h4>
              <div className="grid gap-2.5 md:grid-cols-2">
                {finishedMatches.map((m) => {
                  const p1 = m.p1_id ? participantMap.get(m.p1_id)?.name : 'TBD';
                  const p2 = m.p2_id ? participantMap.get(m.p2_id)?.name : 'TBD';
                  const s1 = m.score1 ?? 0;
                  const s2 = m.score2 ?? 0;

                  return (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/70"
                    >
                      <div>
                        <span className="font-mono text-[11px] text-slate-500">
                          {bandedRoundLabel(m.round, detail.tournament.format)} · #{m.match_number}:{' '}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {p1} {s1} - {s2} {p2}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            evidenceTargetRef.current = m.id;
                            evidenceInputRef.current?.click();
                          }}
                          className="rounded-lg border border-slate-200 bg-slate-50 p-1 text-slate-500 hover:text-sky-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:text-sky-300"
                          title="Adjuntar foto de evidencia"
                        >
                          <Camera className="h-3.5 w-3.5" />
                        </button>
                        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                          {m.is_walkover === 1 ? 'W.O.' : 'FINALIZADO'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* QR Modal for Single-Use Invite */}
      <AnimatePresence>
        {inviteQrModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setInviteQrModal(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm dark:bg-black/75"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-panel w-full max-w-sm rounded-3xl border border-slate-200 p-6 text-center shadow-2xl dark:border-slate-700"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {inviteQrModal.title}
                </h3>
                <button
                  type="button"
                  onClick={() => setInviteQrModal(null)}
                  className="rounded-lg p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Válido para 1 único registro; después caduca automáticamente.
              </p>
              <div className="mx-auto mt-4 inline-block rounded-2xl border border-slate-200 bg-white p-3 dark:border-transparent">
                <img src={inviteQrModal.dataUrl} alt="QR Único" className="h-48 w-48" />
              </div>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(inviteQrModal.url);
                  onNotify({ type: 'success', title: 'Enlace copiado' });
                }}
                className="mt-4 w-full rounded-xl bg-orange-500 py-2.5 text-xs font-bold text-slate-950"
              >
                Copiar enlace
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
