import { useEffect, useMemo, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { AnimatePresence, motion } from 'framer-motion';
import QRCode from 'qrcode';
import {
  ArrowDownRight,
  Camera,
  Check,
  Copy,
  Crown,
  Flame,
  GitBranch,
  QrCode,
  Radio,
  Sparkles,
  Swords,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { bandedRoundLabel, FORMAT_LABELS, parseTournamentRules } from '../../shared/presets';
import { computeGroupStandings } from '../../shared/standings';
import type { Match, Participant, TournamentDetailResponse } from '../../shared/types';
import TeamAvatar from './TeamAvatar';
import type { ToastItem } from './ToastStack';

interface BracketViewProps {
  detail: TournamentDetailResponse | null;
  refereePin: string;
  pinVerified: boolean;
  onRefresh: () => Promise<void>;
  onGoRegister: () => void;
  onGoReferee: () => void;
  onNotify: (toast: Omit<ToastItem, 'id'>) => void;
}

function nextPowerOf2(n: number): number {
  let size = 2;
  while (size < n) size *= 2;
  return size;
}

function groupRounds(matches: Match[]): [number, Match[]][] {
  const map = new Map<number, Match[]>();
  for (const m of matches) {
    const list = map.get(m.stage_round) ?? [];
    list.push(m);
    map.set(m.stage_round, list);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]);
}

export default function BracketView({
  detail,
  refereePin,
  pinVerified,
  onRefresh,
  onGoRegister,
  onGoReferee,
  onNotify,
}: BracketViewProps) {
  const [qrUrl, setQrUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [lastSync, setLastSync] = useState<string>('');
  const [flashedIds, setFlashedIds] = useState<Set<string>>(new Set());
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [modalScore1, setModalScore1] = useState('');
  const [modalScore2, setModalScore2] = useState('');
  const [savingScore, setSavingScore] = useState(false);

  const prevSnapshotRef = useRef<Map<string, string>>(new Map());
  const celebratedRef = useRef<string | null>(null);

  const slug = detail?.tournament.slug ?? '';

  useEffect(() => {
    if (!slug) return;
    const timer = window.setInterval(() => {
      onRefresh()
        .then(() => setLastSync(new Date().toLocaleTimeString('es-PE')))
        .catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [slug, onRefresh]);

  useEffect(() => {
    if (!detail) return;
    const nextSnap = new Map<string, string>();
    const changed: string[] = [];

    for (const m of detail.matches) {
      const sig = `${m.status}|${m.p1_id}|${m.p2_id}|${m.score1}|${m.score2}|${m.winner_id}|${m.evidence_key}`;
      nextSnap.set(m.id, sig);
      const prev = prevSnapshotRef.current.get(m.id);
      if (prev && prev !== sig) {
        changed.push(m.id);
      }
    }
    prevSnapshotRef.current = nextSnap;

    if (changed.length > 0) {
      setFlashedIds(new Set(changed));
      const t = window.setTimeout(() => setFlashedIds(new Set()), 2000);
      return () => window.clearTimeout(t);
    }
  }, [detail]);

  const shareUrl = useMemo(() => {
    if (!slug || !detail) return '';
    if (detail.tournament.require_invite === 1) {
      return `${window.location.origin}/?t=${encodeURIComponent(slug)}`;
    }
    return `${window.location.origin}/?tab=register&t=${encodeURIComponent(slug)}`;
  }, [slug, detail]);

  useEffect(() => {
    if (!shareUrl) {
      setQrUrl('');
      return;
    }
    QRCode.toDataURL(shareUrl, {
      width: 210,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then(setQrUrl)
      .catch(() => setQrUrl(''));
  }, [shareUrl]);

  const participantMap = useMemo(() => {
    const map = new Map<string, Participant>();
    for (const p of detail?.participants ?? []) map.set(p.id, p);
    return map;
  }, [detail?.participants]);

  const rules = useMemo(
    () => parseTournamentRules(detail?.tournament.rules_json),
    [detail?.tournament.rules_json],
  );

  const groupMatches = useMemo(
    () => (detail?.matches ?? []).filter((m) => m.stage === 'GROUP'),
    [detail?.matches],
  );
  const upperMatches = useMemo(
    () => (detail?.matches ?? []).filter((m) => m.stage === 'UPPER'),
    [detail?.matches],
  );
  const lowerMatches = useMemo(
    () => (detail?.matches ?? []).filter((m) => m.stage === 'LOWER'),
    [detail?.matches],
  );
  const grandFinalMatch = useMemo(
    () => (detail?.matches ?? []).find((m) => m.stage === 'GRAND_FINAL') ?? null,
    [detail?.matches],
  );

  const groupStandingsMap = useMemo(() => {
    if (!detail || groupMatches.length === 0) return new Map();
    return computeGroupStandings(detail.participants, detail.matches, rules);
  }, [detail, groupMatches.length, rules]);

  const upperRounds = useMemo(() => groupRounds(upperMatches), [upperMatches]);
  const lowerRounds = useMemo(() => groupRounds(lowerMatches), [lowerMatches]);
  const groupRoundsList = useMemo(() => groupRounds(groupMatches), [groupMatches]);

  const champion = useMemo(() => {
    if (!detail || detail.tournament.status !== 'FINISHED') return null;
    if (grandFinalMatch?.winner_id) return participantMap.get(grandFinalMatch.winner_id) ?? null;
    if (upperRounds.length > 0) {
      const last = upperRounds[upperRounds.length - 1][1][0];
      if (last?.winner_id) return participantMap.get(last.winner_id) ?? null;
    }
    if (groupStandingsMap.size > 0) {
      const firstGroup = [...groupStandingsMap.values()][0];
      return firstGroup?.[0]?.participant ?? null;
    }
    return null;
  }, [detail, grandFinalMatch, upperRounds, groupStandingsMap, participantMap]);

  useEffect(() => {
    if (
      detail?.tournament.status === 'FINISHED' &&
      champion &&
      celebratedRef.current !== detail.tournament.id
    ) {
      celebratedRef.current = detail.tournament.id;
      confetti({ particleCount: 85, spread: 70, origin: { y: 0.6 } });
    }
  }, [detail?.tournament.id, detail?.tournament.status, champion]);

  const selectedMatch = useMemo(() => {
    if (!selectedMatchId || !detail) return null;
    return detail.matches.find((m) => m.id === selectedMatchId) ?? null;
  }, [detail, selectedMatchId]);

  const handleCopyInvite = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      onNotify({ type: 'success', title: 'Enlace copiado', description: 'Compártelo con el público.' });
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify({ type: 'error', title: 'No se pudo copiar el enlace' });
    }
  };

  const handleModalSaveScore = async () => {
    if (!selectedMatch) return;
    setSavingScore(true);
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(selectedMatch.id)}/result`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Referee-Pin': refereePin,
        },
        body: JSON.stringify({ score1: Number(modalScore1), score2: Number(modalScore2) }),
      });
      const body = (await res.json()) as { error?: string; idempotent?: boolean };
      if (!res.ok) {
        onNotify({ type: 'error', title: 'Error al guardar marcador', description: body.error });
        return;
      }
      onNotify({
        type: 'success',
        title: body.idempotent ? 'Marcador ya registrado' : '¡Marcador actualizado!',
        description: body.idempotent
          ? 'El resultado ya estaba guardado en este partido.'
          : 'El cuadro se actualizó automáticamente.',
      });
      setSelectedMatchId(null);
      await onRefresh();
    } catch {
      onNotify({ type: 'error', title: 'Error de red' });
    } finally {
      setSavingScore(false);
    }
  };

  if (!detail) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-panel rounded-3xl border border-slate-200 p-12 text-center shadow-2xl dark:border-slate-800/80"
      >
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-orange-100 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400">
          <Trophy className="h-8 w-8" />
        </div>
        <h2 className="mt-4 text-2xl font-bold text-slate-900 dark:text-white">
          Aún no hay torneos creados
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-600 dark:text-slate-400">
          Todavía no hay torneos activos. Entra al Panel de Gestión para crear el primer torneo.
        </p>
        <button
          type="button"
          onClick={onGoReferee}
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-orange-500 px-6 py-3 text-sm font-bold text-slate-950 shadow-lg shadow-orange-500/20 transition hover:scale-[1.02] hover:bg-orange-400"
        >
          <Swords className="h-4 w-4" />
          Ir al Panel de Gestión
        </button>
      </motion.div>
    );
  }

  const { tournament, participants, matches, chronicles } = detail;
  const format = tournament.format || 'SINGLE_ELIM';
  const playableMatches = matches.filter((m) => m.status !== 'BYE');
  const completedPlayable = playableMatches.filter((m) => m.status === 'FINISHED').length;
  const progressPct =
    playableMatches.length > 0 ? Math.round((completedPlayable / playableMatches.length) * 100) : 0;

  const nextPow = participants.length >= 2 ? nextPowerOf2(participants.length) : 4;
  const pendingMatch = matches.find((m) => m.status === 'PENDING');
  const activeStageLabel =
    matches.length === 0
      ? 'Inscripciones'
      : pendingMatch
        ? bandedRoundLabel(pendingMatch.round, format)
        : 'Finalizado';

  const renderMatchCard = (m: Match, showRightConnector: boolean, isFinalShowcase = false) => {
    const p1 = m.p1_id ? participantMap.get(m.p1_id) : undefined;
    const p2 = m.p2_id ? participantMap.get(m.p2_id) : undefined;
    const isFlashed = flashedIds.has(m.id);
    const hasWinner = Boolean(m.winner_id);

    return (
      <motion.div
        key={m.id}
        layout
        whileHover={{ y: -2, scale: 1.01 }}
        onClick={() => {
          setSelectedMatchId(m.id);
          setModalScore1(m.score1 !== null ? String(m.score1) : '');
          setModalScore2(m.score2 !== null ? String(m.score2) : '');
        }}
        className={`group relative cursor-pointer rounded-2xl border bg-white transition shadow-xs dark:bg-slate-950/90 dark:shadow-none ${
          isFlashed ? 'match-flash' : ''
        } ${
          isFinalShowcase
            ? 'border-amber-400 shadow-xl shadow-amber-500/15 dark:border-amber-400/50 dark:shadow-amber-500/10'
            : m.status === 'FINISHED'
              ? 'border-emerald-300 hover:border-emerald-400 dark:border-emerald-500/30 dark:hover:border-emerald-400/60'
              : m.status === 'BYE'
                ? 'border-sky-300 opacity-85 hover:border-sky-400 dark:border-sky-500/25 dark:opacity-80 dark:hover:border-sky-400/50'
                : 'border-slate-200 hover:border-orange-400 dark:border-slate-800 dark:hover:border-orange-500/50'
        }`}
      >
        {showRightConnector && (
          <div
            className={`pointer-events-none absolute top-1/2 -right-8 h-0.5 w-8 -translate-y-1/2 transition-colors ${
              hasWinner
                ? 'bg-gradient-to-r from-emerald-500/80 to-emerald-400/40'
                : 'bg-slate-300 group-hover:bg-slate-400 dark:bg-slate-800 dark:group-hover:bg-slate-700'
            }`}
          />
        )}

        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-1.5 text-[11px] dark:border-slate-800/80">
          <span className="font-mono text-slate-500 dark:text-slate-400">
            {m.group_name ? `Grupo ${m.group_name} · ` : ''}Llave #{m.match_number}
          </span>
          <div className="flex items-center gap-1.5">
            {m.evidence_key && (
              <Camera className="h-3 w-3 text-sky-600 dark:text-sky-400" aria-label="Tiene evidencia" />
            )}
            {m.is_walkover === 1 && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                W.O.
              </span>
            )}
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                m.status === 'FINISHED'
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : m.status === 'BYE'
                    ? 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
              }`}
            >
              {m.status}
            </span>
          </div>
        </div>

        {[
          { team: p1, score: m.score1, id: m.p1_id },
          { team: p2, score: m.score2, id: m.p2_id },
        ].map((slot, idx) => {
          const isWinner = Boolean(slot.id && m.winner_id === slot.id);
          return (
            <div
              key={idx}
              className={`flex items-center justify-between gap-2.5 px-3.5 py-2.5 transition-colors ${
                idx === 0 ? 'border-b border-slate-100 dark:border-slate-800/60' : ''
              } ${isWinner ? 'bg-emerald-50 dark:bg-emerald-500/10' : ''}`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <TeamAvatar
                  participant={slot.team}
                  size="sm"
                  isChampion={Boolean(
                    isFinalShowcase && isWinner && tournament.status === 'FINISHED',
                  )}
                />
                <span
                  className={`truncate text-sm ${
                    isWinner
                      ? 'font-bold text-emerald-700 dark:text-emerald-300'
                      : slot.team
                        ? 'font-medium text-slate-800 dark:text-slate-200'
                        : 'italic text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {slot.team?.name ?? (m.status === 'BYE' ? 'BYE' : 'Por definir')}
                </span>
              </div>
              <span
                className={`min-w-[24px] rounded-lg px-1.5 py-0.5 text-center font-mono text-sm font-bold ${
                  isWinner
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                    : 'text-slate-700 dark:text-slate-300'
                }`}
              >
                {slot.score ?? '-'}
              </span>
            </div>
          );
        })}

        {m.loser_next_match_id && m.status === 'PENDING' && (
          <div className="flex items-center gap-1 border-t border-slate-100 px-3.5 py-1 text-[10px] text-slate-500 dark:border-slate-800/60">
            <ArrowDownRight className="h-3 w-3 text-amber-500 dark:text-amber-400" />
            El perdedor pasa al Lower Bracket
          </div>
        )}
      </motion.div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-panel relative overflow-hidden rounded-3xl border border-slate-200 p-6 shadow-xl dark:border-slate-800/80 dark:shadow-2xl"
      >
        <div className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-orange-400/15 blur-3xl dark:bg-orange-500/10" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                </span>
                En vivo
              </span>
              <span className="rounded-full border border-orange-300 bg-orange-50 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-orange-700 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-300">
                {tournament.status}
              </span>
              <span className="rounded-full border border-slate-200 bg-slate-100 px-3 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200">
                {tournament.game}
              </span>
              <span className="rounded-full border border-sky-300 bg-sky-50 px-3 py-1 text-[11px] font-semibold text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300">
                {FORMAT_LABELS[format]} · Bo{rules.bestOf}
                {rules.finalBestOf !== rules.bestOf ? ` (Final Bo${rules.finalBestOf})` : ''}
              </span>
            </div>
            <h2 className="mt-3 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
              {tournament.name}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Disciplina: {tournament.game}
              {lastSync ? ` · Actualizado ${lastSync}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            {tournament.status === 'OPEN' && (
              <button
                type="button"
                onClick={onGoRegister}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-orange-500/20 transition hover:scale-[1.02] hover:brightness-110"
              >
                <Users className="h-4 w-4" />
                Inscribir Equipo
              </button>
            )}
            <button
              type="button"
              onClick={onGoReferee}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 shadow-xs transition hover:border-slate-400 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-800"
            >
              <Swords className="h-4 w-4 text-orange-500 dark:text-orange-400" />
              Gestionar / Árbitro
            </button>
          </div>
        </div>

        {/* 4 KPI Stat Cards */}
        <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-4 dark:border-slate-800/90 dark:bg-slate-950/60">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Equipos inscritos</span>
              <Users className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                {participants.length}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {format.includes('GROUPS') || format === 'ROUND_ROBIN'
                  ? `en ${rules.groupCount === 2 && participants.length >= 6 ? 2 : 1} grupo(s)`
                  : `/ cuadro de ${nextPow}`}
              </span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <motion.div
                initial={{ width: 0 }}
                animate={{
                  width: `${Math.min(100, Math.round((participants.length / Math.max(4, nextPow)) * 100))}%`,
                }}
                transition={{ duration: 0.6 }}
                className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-400"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-4 dark:border-slate-800/90 dark:bg-slate-950/60">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Progreso del torneo</span>
              <GitBranch className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                {progressPct}%
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {completedPlayable} de {playableMatches.length} partidos
              </span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${progressPct}%` }}
                transition={{ duration: 0.6 }}
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-4 dark:border-slate-800/90 dark:bg-slate-950/60">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Etapa actual</span>
              <Flame className="h-4 w-4 text-orange-500 dark:text-orange-400" />
            </div>
            <div className="mt-1.5">
              <span className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {activeStageLabel}
              </span>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">{FORMAT_LABELS[format]}</p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-4 dark:border-slate-800/90 dark:bg-slate-950/60">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Crónicas de la jornada</span>
              <Sparkles className="h-4 w-4 text-amber-500 dark:text-amber-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                {chronicles.length}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">publicadas</span>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">Resúmenes automáticos por ronda</p>
          </div>
        </div>
      </motion.section>

      {/* Champion Celebration Banner */}
      <AnimatePresence>
        {champion && (
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="relative overflow-hidden rounded-3xl border border-amber-300 bg-gradient-to-r from-amber-100 via-orange-50 to-yellow-50 p-6 shadow-xl shadow-amber-500/10 dark:border-amber-400/50 dark:from-amber-500/20 dark:via-orange-500/15 dark:to-yellow-500/10 dark:shadow-2xl"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <TeamAvatar participant={champion} size="lg" isChampion />
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-amber-700 dark:text-amber-300">
                    <Crown className="h-4 w-4" />
                    Campeón Oficial del Torneo
                  </div>
                  <h3 className="mt-0.5 text-2xl font-bold text-slate-900 sm:text-3xl dark:text-white">
                    {champion.name}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => confetti({ particleCount: 75, spread: 65, origin: { y: 0.65 } })}
                className="rounded-xl border border-amber-400 bg-amber-200/60 px-4 py-2 text-xs font-bold text-amber-900 transition hover:bg-amber-200 dark:border-amber-400/40 dark:bg-amber-400/15 dark:text-amber-200 dark:hover:bg-amber-400/25"
              >
                Celebrar de nuevo
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        {/* Main Competition Area */}
        <div className="space-y-6 min-w-0">
          {matches.length === 0 ? (
            <div className="glass-panel rounded-3xl border border-slate-200 p-6 dark:border-slate-800/80">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  Equipos en Sala de Espera ({participants.length})
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Ordenados por Seed
                </span>
              </div>

              {participants.length === 0 ? (
                <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-transparent dark:text-slate-400">
                  Escanea el código QR lateral o usa la pestaña <strong>Inscribir Equipo</strong>{' '}
                  para sumar participantes.
                </div>
              ) : (
                <motion.div layout className="mt-4 grid gap-3 sm:grid-cols-2 md:grid-cols-3">
                  {participants.map((p, idx) => (
                    <motion.div
                      key={p.id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: idx * 0.04 }}
                      whileHover={{ y: -2 }}
                      className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs transition hover:border-orange-400 dark:border-slate-800 dark:bg-slate-950/80 dark:shadow-none dark:hover:border-orange-500/40"
                    >
                      <TeamAvatar participant={p} size="md" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                          {p.name}
                        </p>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-mono font-semibold text-orange-600 dark:text-orange-300">
                            Seed #{p.seed}
                          </span>
                          <span>·</span>
                          <span className="font-medium text-emerald-600 dark:text-emerald-400">
                            Inscrito
                          </span>
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </motion.div>
              )}
            </div>
          ) : (
            <>
              {/* UPPER BRACKET + GRAND FINAL */}
              {(upperRounds.length > 0 || grandFinalMatch) && (
                <div className="glass-panel overflow-x-auto rounded-3xl border border-slate-200 p-6 dark:border-slate-800/80">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="rounded-lg bg-sky-100 px-2.5 py-1 font-bold uppercase tracking-wider text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                        {lowerRounds.length > 0 ? 'Upper Bracket' : 'Cuadro de Eliminación'}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        Haz clic en cualquier partido para ver detalle o evidencia
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                      <Radio className="h-3.5 w-3.5" />
                      Actualización automática
                    </span>
                  </div>

                  <div className="flex min-w-max items-stretch gap-8 pb-2">
                    {upperRounds.map(([roundNum, roundMatches], roundIdx) => {
                      const isLastUpper = roundIdx === upperRounds.length - 1;
                      const roundTitle = isLastUpper && !grandFinalMatch
                        ? 'Gran Final'
                        : isLastUpper && upperRounds.length > 1
                          ? 'Final Upper'
                          : roundIdx === upperRounds.length - 2 && !grandFinalMatch && upperRounds.length >= 2
                            ? 'Semifinales'
                            : `Ronda ${roundNum}`;

                      return (
                        <motion.div
                          key={`ub-${roundNum}`}
                          initial={{ opacity: 0, x: 16 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: roundIdx * 0.06 }}
                          className="flex w-72 flex-col"
                        >
                          <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-2 dark:border-slate-800">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">
                              {roundTitle}
                            </h3>
                            <span className="font-mono text-[11px] text-slate-500">
                              {roundMatches.length} {roundMatches.length === 1 ? 'llave' : 'llaves'}
                            </span>
                          </div>
                          <div className="flex flex-1 flex-col justify-around gap-5">
                            {roundMatches.map((m) =>
                              renderMatchCard(m, !isLastUpper || Boolean(grandFinalMatch)),
                            )}
                          </div>
                        </motion.div>
                      );
                    })}

                    {grandFinalMatch && (
                      <motion.div
                        initial={{ opacity: 0, x: 16 }}
                        animate={{ opacity: 1, x: 0 }}
                        className="flex w-76 flex-col"
                      >
                        <div className="mb-4 flex items-center justify-between border-b border-amber-300 pb-2 dark:border-amber-500/40">
                          <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                            <Crown className="h-3.5 w-3.5" />
                            Gran Final (Bo{rules.finalBestOf})
                          </h3>
                          <span className="font-mono text-[11px] text-amber-600 dark:text-amber-400/80">
                            Título
                          </span>
                        </div>
                        <div className="flex flex-1 flex-col justify-center">
                          {renderMatchCard(grandFinalMatch, false, true)}
                        </div>
                      </motion.div>
                    )}
                  </div>
                </div>
              )}

              {/* LOWER BRACKET */}
              {lowerRounds.length > 0 && (
                <div className="glass-panel overflow-x-auto rounded-3xl border border-amber-300/80 p-6 dark:border-amber-500/20">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="rounded-lg bg-amber-100 px-2.5 py-1 font-bold uppercase tracking-wider text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                        Lower Bracket
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        Segunda oportunidad · Quien pierde aquí queda eliminado
                      </span>
                    </div>
                  </div>

                  <div className="flex min-w-max items-stretch gap-8 pb-2">
                    {lowerRounds.map(([roundNum, roundMatches], roundIdx) => {
                      const isLastLower = roundIdx === lowerRounds.length - 1;
                      const roundTitle = isLastLower ? 'Final Lower' : `Lower Ronda ${roundNum}`;

                      return (
                        <motion.div
                          key={`lb-${roundNum}`}
                          initial={{ opacity: 0, x: 16 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: roundIdx * 0.06 }}
                          className="flex w-72 flex-col"
                        >
                          <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-2 dark:border-slate-800">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                              {roundTitle}
                            </h3>
                            <span className="font-mono text-[11px] text-slate-500">
                              {roundMatches.length} {roundMatches.length === 1 ? 'llave' : 'llaves'}
                            </span>
                          </div>
                          <div className="flex flex-1 flex-col justify-around gap-5">
                            {roundMatches.map((m) => renderMatchCard(m, !isLastLower))}
                          </div>
                        </motion.div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* GROUP STAGE STANDINGS + MATCHES */}
              {groupMatches.length > 0 && (
                <div className="space-y-6">
                  <div className="grid gap-4 md:grid-cols-2">
                    {[...groupStandingsMap.entries()].map(([gName, rows]) => (
                      <div
                        key={gName}
                        className="glass-panel rounded-3xl border border-slate-200 p-5 dark:border-slate-800/80"
                      >
                        <div className="mb-3 flex items-center justify-between">
                          <h3 className="text-base font-bold text-slate-900 dark:text-white">
                            Grupo {gName}
                          </h3>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {format === 'GROUPS_DOUBLE_ELIM'
                              ? 'Top 2 Upper · 3.º Lower'
                              : format === 'GROUPS_SINGLE_ELIM'
                                ? 'Top 2 clasifican'
                                : 'Tabla de posiciones'}
                          </span>
                        </div>
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500 dark:border-slate-800 dark:text-slate-400">
                              <th className="py-2 pr-2">#</th>
                              <th className="py-2 pr-2">Equipo</th>
                              <th className="px-1.5 py-2 text-center">PJ</th>
                              <th className="px-1.5 py-2 text-center">G</th>
                              {rules.allowDraws && <th className="px-1.5 py-2 text-center">E</th>}
                              <th className="px-1.5 py-2 text-center">P</th>
                              <th className="px-1.5 py-2 text-center">Dif</th>
                              <th className="py-2 pl-2 text-right">Pts</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                            {rows.map((row: import('../../shared/types').TeamStanding, idx: number) => {
                              const pos = idx + 1;
                              const zoneClass =
                                format === 'GROUPS_DOUBLE_ELIM' && pos <= 2
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : format === 'GROUPS_DOUBLE_ELIM' && pos === 3
                                    ? 'text-amber-700 dark:text-amber-300'
                                    : format === 'GROUPS_SINGLE_ELIM' && pos <= 2
                                      ? 'text-emerald-700 dark:text-emerald-300'
                                      : 'text-slate-500 dark:text-slate-400';

                              return (
                                <tr key={row.participant.id}>
                                  <td className={`py-2.5 pr-2 font-mono font-bold ${zoneClass}`}>
                                    {pos}
                                  </td>
                                  <td className="py-2.5 pr-2">
                                    <div className="flex items-center gap-2">
                                      <TeamAvatar participant={row.participant} size="sm" />
                                      <span className="truncate font-semibold text-slate-900 dark:text-white">
                                        {row.participant.name}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-1.5 py-2.5 text-center font-mono text-slate-700 dark:text-slate-300">
                                    {row.played}
                                  </td>
                                  <td className="px-1.5 py-2.5 text-center font-mono text-emerald-700 dark:text-emerald-300">
                                    {row.wins}
                                  </td>
                                  {rules.allowDraws && (
                                    <td className="px-1.5 py-2.5 text-center font-mono text-slate-700 dark:text-slate-300">
                                      {row.draws}
                                    </td>
                                  )}
                                  <td className="px-1.5 py-2.5 text-center font-mono text-rose-600 dark:text-rose-300">
                                    {row.losses}
                                  </td>
                                  <td className="px-1.5 py-2.5 text-center font-mono text-slate-700 dark:text-slate-300">
                                    {row.diff > 0 ? `+${row.diff}` : row.diff}
                                  </td>
                                  <td className="py-2.5 pl-2 text-right font-mono font-bold text-orange-600 dark:text-orange-300">
                                    {row.points}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>

                  <div className="glass-panel rounded-3xl border border-slate-200 p-6 space-y-5 dark:border-slate-800/80">
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">
                        Partidos de Fase de Grupos
                      </h3>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {groupMatches.filter((m) => m.status === 'FINISHED').length} /{' '}
                        {groupMatches.length} completados
                      </span>
                    </div>

                    {groupRoundsList.map(([jornada, jMatches]) => (
                      <div key={`j-${jornada}`} className="space-y-2.5">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-orange-600 dark:text-orange-300">
                          Jornada {jornada}
                        </h4>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {jMatches.map((m) => renderMatchCard(m, false))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Sidebar: QR Invite + Chronicles */}
        <aside className="space-y-6">
          {qrUrl && (
            <div className="glass-panel rounded-3xl border border-slate-200 p-5 text-center dark:border-slate-800/80">
              <div className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-orange-100 px-3 py-1 text-[11px] font-semibold text-orange-700 dark:bg-orange-500/10 dark:text-orange-300">
                <QrCode className="h-3.5 w-3.5" />
                {tournament.require_invite === 1 ? 'Seguir en Vivo' : 'Inscripción Móvil'}
              </div>
              <h3 className="mt-2 text-base font-bold text-slate-900 dark:text-white">
                {tournament.require_invite === 1 ? 'Ver Llaves desde el Celular' : 'Escanea para unirte'}
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {tournament.require_invite === 1
                  ? 'Las inscripciones usan enlaces únicos enviados por el organizador'
                  : 'Escanea desde tu celular para registrar tu equipo'}
              </p>
              <div className="mx-auto mt-4 inline-block rounded-2xl border border-slate-200 bg-white p-2.5 shadow-md dark:border-transparent dark:shadow-xl">
                <img src={qrUrl} alt="Código QR del torneo" className="h-40 w-40 rounded-lg" />
              </div>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:border-orange-400 hover:text-slate-950 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-orange-500/50 dark:hover:text-white"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
                    ¡Enlace copiado!
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    {tournament.require_invite === 1
                      ? 'Copiar enlace del torneo'
                      : 'Copiar enlace de inscripción'}
                  </>
                )}
              </button>
            </div>
          )}

          <div className="glass-panel rounded-3xl border border-slate-200 p-5 dark:border-slate-800/80">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-500 dark:text-amber-400" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Crónicas por Ronda
              </h3>
            </div>

            {chronicles.length === 0 ? (
              <div className="mt-3 rounded-2xl border border-dashed border-slate-300 p-4 text-xs leading-relaxed text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Al completarse todos los partidos de una ronda, se publicará aquí el resumen
                automático de la jornada.
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {chronicles.map((ch, idx) => (
                  <motion.article
                    key={ch.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.06 }}
                    className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-950/80 dark:shadow-none"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="rounded-full bg-orange-100 px-2.5 py-0.5 font-bold uppercase text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                        {bandedRoundLabel(ch.round, format)}
                      </span>
                      <span className="font-mono text-slate-500">
                        {new Date(ch.created_at).toLocaleTimeString('es-PE', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <h4 className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
                      {ch.headline}
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {ch.summary_text}
                    </p>
                  </motion.article>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Interactive Match Detail / Quick Score Modal */}
      <AnimatePresence>
        {selectedMatch && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelectedMatchId(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm dark:bg-black/75"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-panel max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl border border-slate-200 p-6 shadow-2xl dark:border-slate-700/80"
            >
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-orange-600 dark:text-orange-400">
                    {bandedRoundLabel(selectedMatch.round, format)} · Llave #{selectedMatch.match_number}
                  </span>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                    Detalle del Enfrentamiento
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedMatchId(null)}
                  className="rounded-xl p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="mt-5 space-y-3">
                {[
                  {
                    team: selectedMatch.p1_id ? participantMap.get(selectedMatch.p1_id) : undefined,
                    score: selectedMatch.score1,
                    id: selectedMatch.p1_id,
                  },
                  {
                    team: selectedMatch.p2_id ? participantMap.get(selectedMatch.p2_id) : undefined,
                    score: selectedMatch.score2,
                    id: selectedMatch.p2_id,
                  },
                ].map((slot, idx) => {
                  const isWinner = Boolean(slot.id && selectedMatch.winner_id === slot.id);
                  return (
                    <div
                      key={idx}
                      className={`flex items-center justify-between rounded-2xl border p-3.5 ${
                        isWinner
                          ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-500/10'
                          : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950/70'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <TeamAvatar participant={slot.team} size="md" />
                        <div>
                          <p className="text-sm font-bold text-slate-900 dark:text-white">
                            {slot.team?.name ?? (selectedMatch.status === 'BYE' ? 'BYE' : 'Por definir')}
                          </p>
                          {slot.team && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Seed #{slot.team.seed}
                            </p>
                          )}
                        </div>
                      </div>
                      <span className="font-mono text-xl font-bold text-slate-900 dark:text-white">
                        {slot.score ?? '-'}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                Estado:{' '}
                <strong className="text-slate-900 dark:text-slate-200">
                  {selectedMatch.status}
                </strong>
                {selectedMatch.is_walkover === 1 ? ' (Victoria por W.O.)' : ''}
                {selectedMatch.loser_next_match_id ? ' · El perdedor pasa al Lower Bracket' : ''}
              </div>

              {selectedMatch.evidence_key && (
                <div className="mt-4">
                  <p className="mb-2 text-xs font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">
                    Evidencia del resultado
                  </p>
                  <img
                    src={`/api/evidence/${selectedMatch.evidence_key}`}
                    alt="Evidencia del partido"
                    className="max-h-56 w-full rounded-2xl border border-slate-200 object-cover dark:border-slate-800"
                  />
                </div>
              )}

              {pinVerified &&
                selectedMatch.status === 'PENDING' &&
                selectedMatch.p1_id &&
                selectedMatch.p2_id && (
                  <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
                    <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                      Carga rápida de árbitro
                    </p>
                    <div className="mt-2.5 grid grid-cols-2 gap-3">
                      <input
                        type="number"
                        min={0}
                        value={modalScore1}
                        onChange={(e) => setModalScore1(e.target.value)}
                        placeholder="Marcador 1"
                        className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-center font-mono text-sm text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                      <input
                        type="number"
                        min={0}
                        value={modalScore2}
                        onChange={(e) => setModalScore2(e.target.value)}
                        placeholder="Marcador 2"
                        className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-center font-mono text-sm text-slate-900 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={savingScore || modalScore1 === '' || modalScore2 === ''}
                      onClick={handleModalSaveScore}
                      className="mt-3 w-full rounded-xl bg-orange-500 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-orange-400 disabled:opacity-50"
                    >
                      {savingScore ? 'Guardando...' : 'Confirmar Resultado'}
                    </button>
                  </div>
                )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
