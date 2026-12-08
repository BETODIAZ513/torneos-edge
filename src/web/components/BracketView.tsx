import { useEffect, useMemo, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { AnimatePresence, motion } from 'framer-motion';
import QRCode from 'qrcode';
import {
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
import type { Match, Participant, TournamentDetailResponse } from '../../shared/types';
import TeamAvatar from './TeamAvatar';
import type { ToastItem } from './ToastStack';

interface BracketViewProps {
  detail: TournamentDetailResponse | null;
  refereePin: string;
  pinVerified: boolean;
  latencyMs: number | null;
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

export default function BracketView({
  detail,
  refereePin,
  pinVerified,
  latencyMs,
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

  // Live refresh every 3 seconds
  useEffect(() => {
    if (!slug) return;
    const timer = window.setInterval(() => {
      onRefresh()
        .then(() => setLastSync(new Date().toLocaleTimeString('es-PE')))
        .catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [slug, onRefresh]);

  // Detect live changes across polls and flash updated matches
  useEffect(() => {
    if (!detail) return;
    const nextSnap = new Map<string, string>();
    const changed: string[] = [];

    for (const m of detail.matches) {
      const sig = `${m.status}|${m.p1_id}|${m.p2_id}|${m.score1}|${m.score2}|${m.winner_id}`;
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

  // QR Invite URL
  const inviteUrl = useMemo(() => {
    if (!slug) return '';
    return `${window.location.origin}/?tab=register&t=${encodeURIComponent(slug)}`;
  }, [slug]);

  useEffect(() => {
    if (!inviteUrl) {
      setQrUrl('');
      return;
    }
    QRCode.toDataURL(inviteUrl, {
      width: 210,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then(setQrUrl)
      .catch(() => setQrUrl(''));
  }, [inviteUrl]);

  const participantMap = useMemo(() => {
    const map = new Map<string, Participant>();
    for (const p of detail?.participants ?? []) {
      map.set(p.id, p);
    }
    return map;
  }, [detail?.participants]);

  const rounds = useMemo(() => {
    const grouped = new Map<number, Match[]>();
    for (const m of detail?.matches ?? []) {
      const list = grouped.get(m.round) ?? [];
      list.push(m);
      grouped.set(m.round, list);
    }
    return [...grouped.entries()].sort((a, b) => a[0] - b[0]);
  }, [detail?.matches]);

  const finalMatch = rounds.length > 0 ? rounds[rounds.length - 1][1][0] : null;
  const champion = finalMatch?.winner_id ? participantMap.get(finalMatch.winner_id) : null;

  // Trigger confetti celebration once when tournament finishes
  useEffect(() => {
    if (
      detail?.tournament.status === 'FINISHED' &&
      champion &&
      celebratedRef.current !== detail.tournament.id
    ) {
      celebratedRef.current = detail.tournament.id;
      confetti({
        particleCount: 85,
        spread: 70,
        origin: { y: 0.6 },
      });
    }
  }, [detail?.tournament.id, detail?.tournament.status, champion]);

  const selectedMatch = useMemo(() => {
    if (!selectedMatchId || !detail) return null;
    return detail.matches.find((m) => m.id === selectedMatchId) ?? null;
  }, [detail, selectedMatchId]);

  const handleCopyInvite = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      onNotify({ type: 'success', title: 'Enlace copiado', description: 'Compártelo para que se inscriban.' });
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
        title: body.idempotent ? 'Marcador ya registrado (Idempotente)' : '¡Marcador actualizado!',
        description: body.idempotent
          ? 'Se reenvió el mismo resultado sin duplicar el avance.'
          : 'El ganador avanzó atómicamente en D1.',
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
        className="glass-panel rounded-3xl border border-slate-800/80 p-12 text-center shadow-2xl"
      >
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-orange-500/15 text-orange-400">
          <Trophy className="h-8 w-8" />
        </div>
        <h2 className="mt-4 text-2xl font-bold text-white">Aún no hay torneos creados</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">
          Esta instancia está lista y limpia en Cloudflare D1. Entra al Panel Árbitro para lanzar
          el primer torneo en segundos.
        </p>
        <button
          type="button"
          onClick={onGoReferee}
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-orange-500 px-6 py-3 text-sm font-bold text-slate-950 shadow-lg shadow-orange-500/20 transition hover:scale-[1.02] hover:bg-orange-400"
        >
          <Swords className="h-4 w-4" />
          Ir al Panel Árbitro
        </button>
      </motion.div>
    );
  }

  const { tournament, participants, matches, chronicles } = detail;
  const playableMatches = matches.filter((m) => m.status !== 'BYE');
  const completedPlayable = playableMatches.filter((m) => m.status === 'FINISHED').length;
  const progressPct =
    playableMatches.length > 0 ? Math.round((completedPlayable / playableMatches.length) * 100) : 0;

  const nextPow = participants.length >= 2 ? nextPowerOf2(participants.length) : 4;
  const expectedByes = participants.length >= 2 ? nextPow - participants.length : 0;
  const activeRound =
    matches.find((m) => m.status === 'PENDING')?.round ??
    (rounds.length > 0 ? rounds[rounds.length - 1][0] : 0);

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-panel relative overflow-hidden rounded-3xl border border-slate-800/80 p-6 shadow-2xl"
      >
        <div className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-orange-500/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
                En vivo · Sync 3s
              </span>
              <span className="rounded-full border border-orange-500/30 bg-orange-500/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-orange-300">
                {tournament.status}
              </span>
              <span className="rounded-full border border-slate-700 bg-slate-800/70 px-3 py-1 text-[11px] font-medium text-slate-300">
                {tournament.game}
              </span>
            </div>
            <h2 className="mt-3 text-2xl font-bold tracking-tight text-white sm:text-3xl">
              {tournament.name}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Slug: <span className="font-mono text-slate-300">{tournament.slug}</span>
              {lastSync ? ` · Última actualización ${lastSync}` : ''}
              {latencyMs !== null ? ` · Edge RTT ${latencyMs} ms` : ''}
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
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
            >
              <Swords className="h-4 w-4 text-orange-400" />
              Gestionar / Árbitro
            </button>
          </div>
        </div>

        {/* 4 KPI Stat Cards */}
        <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-slate-800/90 bg-slate-950/60 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Equipos inscritos</span>
              <Users className="h-4 w-4 text-sky-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold text-white">
                {participants.length}
              </span>
              <span className="text-xs text-slate-400">
                / llave de {nextPow} ({expectedByes} BYE{expectedByes === 1 ? '' : 's'})
              </span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <motion.div
                initial={{ width: 0 }}
                animate={{
                  width: `${Math.min(100, Math.round((participants.length / nextPow) * 100))}%`,
                }}
                transition={{ duration: 0.6 }}
                className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-400"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800/90 bg-slate-950/60 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Progreso de llaves</span>
              <GitBranch className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold text-white">{progressPct}%</span>
              <span className="text-xs text-slate-400">
                {completedPlayable} de {playableMatches.length} partidos
              </span>
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${progressPct}%` }}
                transition={{ duration: 0.6 }}
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800/90 bg-slate-950/60 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Ronda actual</span>
              <Flame className="h-4 w-4 text-orange-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold text-white">
                {rounds.length === 0
                  ? 'Inscripción'
                  : activeRound === rounds.length
                    ? 'Gran Final'
                    : `Ronda ${activeRound}`}
              </span>
              {rounds.length > 0 && (
                <span className="text-xs text-slate-400">de {rounds.length}</span>
              )}
            </div>
            <p className="mt-2 text-[11px] text-slate-500">
              Eliminación directa con avance atómico
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800/90 bg-slate-950/60 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Crónicas Workers AI</span>
              <Sparkles className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold text-white">
                {chronicles.length}
              </span>
              <span className="text-xs text-slate-400">publicadas</span>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">Llama 3.1 8B · Generación asíncrona</p>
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
            className="relative overflow-hidden rounded-3xl border border-amber-400/50 bg-gradient-to-r from-amber-500/20 via-orange-500/15 to-yellow-500/10 p-6 shadow-2xl shadow-amber-500/10"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <TeamAvatar participant={champion} size="lg" isChampion />
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-amber-300">
                    <Crown className="h-4 w-4" />
                    Campeón Oficial del Torneo
                  </div>
                  <h3 className="mt-0.5 text-2xl font-bold text-white sm:text-3xl">
                    {champion.name}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => confetti({ particleCount: 75, spread: 65, origin: { y: 0.65 } })}
                className="rounded-xl border border-amber-400/40 bg-amber-400/15 px-4 py-2 text-xs font-bold text-amber-200 transition hover:bg-amber-400/25"
              >
                Celebrar de nuevo
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        {/* Main Bracket Area */}
        <div className="space-y-6 min-w-0">
          {matches.length === 0 ? (
            <div className="glass-panel rounded-3xl border border-slate-800/80 p-6">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-white">
                  Equipos en Sala de Espera ({participants.length})
                </h3>
                <span className="text-xs text-slate-400">Ordenados por Seed</span>
              </div>

              {participants.length === 0 ? (
                <div className="mt-6 rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-400">
                  Escanea el código QR lateral o usa la pestaña <strong>Inscribir Equipo</strong>{' '}
                  para sumar participantes.
                </div>
              ) : (
                <motion.div
                  layout
                  className="mt-4 grid gap-3 sm:grid-cols-2 md:grid-cols-3"
                >
                  {participants.map((p, idx) => (
                    <motion.div
                      key={p.id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: idx * 0.04 }}
                      whileHover={{ y: -2 }}
                      className="flex items-center gap-3 rounded-2xl border border-slate-800 bg-slate-950/80 p-3.5 transition hover:border-orange-500/40"
                    >
                      <TeamAvatar participant={p} size="md" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-white">{p.name}</p>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400">
                          <span className="font-mono text-orange-300">Seed #{p.seed}</span>
                          <span>·</span>
                          <span className="text-emerald-400">Aprobado IA</span>
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </motion.div>
              )}
            </div>
          ) : (
            <div className="glass-panel overflow-x-auto rounded-3xl border border-slate-800/80 p-6">
              <div className="mb-4 flex items-center justify-between text-xs text-slate-400">
                <span>Haz clic en cualquier llave para ver detalles o cargar marcador rápido</span>
                <span className="inline-flex items-center gap-1.5 text-emerald-400">
                  <Radio className="h-3.5 w-3.5" />
                  Actualización automática
                </span>
              </div>

              <div className="flex min-w-max items-stretch gap-8 pb-2">
                {rounds.map(([roundNum, roundMatches], roundIdx) => {
                  const isLastRound = roundIdx === rounds.length - 1;
                  const roundTitle = isLastRound
                    ? 'Gran Final'
                    : roundIdx === rounds.length - 2 && rounds.length >= 2
                      ? 'Semifinales'
                      : `Ronda ${roundNum}`;

                  return (
                    <motion.div
                      key={roundNum}
                      initial={{ opacity: 0, x: 16 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: roundIdx * 0.08 }}
                      className="flex w-72 flex-col"
                    >
                      <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-orange-300">
                          {roundTitle}
                        </h3>
                        <span className="font-mono text-[11px] text-slate-500">
                          {roundMatches.length} {roundMatches.length === 1 ? 'llave' : 'llaves'}
                        </span>
                      </div>

                      <div className="flex flex-1 flex-col justify-around gap-5">
                        {roundMatches.map((m) => {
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
                              className={`group relative cursor-pointer rounded-2xl border bg-slate-950/90 transition ${
                                isFlashed ? 'match-flash' : ''
                              } ${
                                m.status === 'FINISHED'
                                  ? 'border-emerald-500/30 hover:border-emerald-400/60'
                                  : m.status === 'BYE'
                                    ? 'border-sky-500/25 hover:border-sky-400/50'
                                    : 'border-slate-800 hover:border-orange-500/50'
                              }`}
                            >
                              {/* Connector stub to next round */}
                              {!isLastRound && (
                                <div
                                  className={`pointer-events-none absolute top-1/2 -right-8 h-0.5 w-8 -translate-y-1/2 transition-colors ${
                                    hasWinner
                                      ? 'bg-gradient-to-r from-emerald-500/80 to-emerald-400/40'
                                      : 'bg-slate-800 group-hover:bg-slate-700'
                                  }`}
                                />
                              )}

                              <div className="flex items-center justify-between border-b border-slate-800/80 px-3.5 py-1.5 text-[11px]">
                                <span className="font-mono text-slate-400">
                                  Llave #{m.match_number}
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                    m.status === 'FINISHED'
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : m.status === 'BYE'
                                        ? 'bg-sky-500/15 text-sky-300'
                                        : 'bg-amber-500/15 text-amber-300'
                                  }`}
                                >
                                  {m.status}
                                </span>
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
                                      idx === 0 ? 'border-b border-slate-800/60' : ''
                                    } ${isWinner ? 'bg-emerald-500/10' : ''}`}
                                  >
                                    <div className="flex min-w-0 items-center gap-2.5">
                                      <TeamAvatar
                                        participant={slot.team}
                                        size="sm"
                                        isChampion={Boolean(
                                          isLastRound && isWinner && tournament.status === 'FINISHED',
                                        )}
                                      />
                                      <span
                                        className={`truncate text-sm ${
                                          isWinner
                                            ? 'font-bold text-emerald-300'
                                            : slot.team
                                              ? 'font-medium text-slate-200'
                                              : 'italic text-slate-500'
                                        }`}
                                      >
                                        {slot.team?.name ??
                                          (m.status === 'BYE' ? 'BYE' : 'Por definir')}
                                      </span>
                                    </div>
                                    <span
                                      className={`min-w-[24px] rounded-lg px-1.5 py-0.5 text-center font-mono text-sm font-bold ${
                                        isWinner
                                          ? 'bg-emerald-500/20 text-emerald-300'
                                          : 'text-slate-300'
                                      }`}
                                    >
                                      {slot.score ?? '-'}
                                    </span>
                                  </div>
                                );
                              })}
                            </motion.div>
                          );
                        })}
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Sidebar: QR Invite + AI Chronicles */}
        <aside className="space-y-6">
          {qrUrl && (
            <div className="glass-panel rounded-3xl border border-slate-800/80 p-5 text-center">
              <div className="mx-auto inline-flex items-center gap-1.5 rounded-full bg-orange-500/10 px-3 py-1 text-[11px] font-semibold text-orange-300">
                <QrCode className="h-3.5 w-3.5" />
                Inscripción Móvil
              </div>
              <h3 className="mt-2 text-base font-bold text-white">Escanea para unirte</h3>
              <p className="mt-1 text-xs text-slate-400">
                Abre directo el formulario con Turnstile y subida de logo R2
              </p>
              <div className="mx-auto mt-4 inline-block rounded-2xl bg-white p-2.5 shadow-xl">
                <img src={qrUrl} alt="QR de inscripción" className="h-40 w-40 rounded-lg" />
              </div>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:border-orange-500/50 hover:text-white"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ¡Enlace copiado!
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copiar enlace de inscripción
                  </>
                )}
              </button>
            </div>
          )}

          <div className="glass-panel rounded-3xl border border-slate-800/80 p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-amber-400" />
                <h3 className="text-base font-bold text-white">Crónicas IA por Ronda</h3>
              </div>
              <span className="font-mono text-[11px] text-slate-500">Llama 3.1</span>
            </div>

            {chronicles.length === 0 ? (
              <div className="mt-3 rounded-2xl border border-dashed border-slate-800 p-4 text-xs leading-relaxed text-slate-400">
                Cuando termine el último partido de una ronda, Workers AI redactará aquí la crónica
                deportiva en segundo plano (<code className="text-orange-300">waitUntil</code>).
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {chronicles.map((ch, idx) => (
                  <motion.article
                    key={ch.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.06 }}
                    className="rounded-2xl border border-slate-800 bg-slate-950/80 p-4"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="rounded-full bg-orange-500/15 px-2.5 py-0.5 font-bold uppercase text-orange-300">
                        Ronda {ch.round}
                      </span>
                      <span className="font-mono text-slate-500">
                        {new Date(ch.created_at).toLocaleTimeString('es-PE', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <h4 className="mt-2 text-sm font-bold text-white">{ch.headline}</h4>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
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
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="glass-panel w-full max-w-md rounded-3xl border border-slate-700/80 p-6 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-orange-400">
                    Ronda {selectedMatch.round} · Llave #{selectedMatch.match_number}
                  </span>
                  <h3 className="text-lg font-bold text-white">Detalle del Enfrentamiento</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedMatchId(null)}
                  className="rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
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
                          ? 'border-emerald-500/40 bg-emerald-500/10'
                          : 'border-slate-800 bg-slate-950/70'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <TeamAvatar participant={slot.team} size="md" />
                        <div>
                          <p className="text-sm font-bold text-white">
                            {slot.team?.name ?? (selectedMatch.status === 'BYE' ? 'BYE' : 'Por definir')}
                          </p>
                          {slot.team && (
                            <p className="text-[11px] text-slate-400">Seed #{slot.team.seed}</p>
                          )}
                        </div>
                      </div>
                      <span className="font-mono text-xl font-bold text-white">
                        {slot.score ?? '-'}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-400">
                Estado: <strong className="text-slate-200">{selectedMatch.status}</strong> ·{' '}
                {selectedMatch.next_match_id
                  ? `Avanza a slot ${selectedMatch.next_match_slot} de siguiente ronda`
                  : 'Partido Final del torneo'}
              </div>

              {pinVerified &&
                selectedMatch.status === 'PENDING' &&
                selectedMatch.p1_id &&
                selectedMatch.p2_id && (
                  <div className="mt-5 border-t border-slate-800 pt-4">
                    <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                      Carga rápida de árbitro (PIN verificado)
                    </p>
                    <div className="mt-2.5 grid grid-cols-2 gap-3">
                      <input
                        type="number"
                        min={0}
                        value={modalScore1}
                        onChange={(e) => setModalScore1(e.target.value)}
                        placeholder="Marcador 1"
                        className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-center font-mono text-sm text-white"
                      />
                      <input
                        type="number"
                        min={0}
                        value={modalScore2}
                        onChange={(e) => setModalScore2(e.target.value)}
                        placeholder="Marcador 2"
                        className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-center font-mono text-sm text-white"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={savingScore || modalScore1 === '' || modalScore2 === ''}
                      onClick={handleModalSaveScore}
                      className="mt-3 w-full rounded-xl bg-orange-500 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-orange-400 disabled:opacity-50"
                    >
                      {savingScore ? 'Guardando en D1...' : 'Confirmar Resultado'}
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
