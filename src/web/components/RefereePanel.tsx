import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  CheckCircle2,
  Database,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Swords,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { Participant, TournamentDetailResponse } from '../../shared/types';
import TeamAvatar from './TeamAvatar';
import type { ToastItem } from './ToastStack';

interface RefereePanelProps {
  detail: TournamentDetailResponse | null;
  demoSeedEnabled: boolean;
  pin: string;
  pinVerified: boolean;
  onPinChange: (nextPin: string) => void;
  onPinVerified: (verified: boolean) => void;
  onTournamentCreated: (slug: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (toast: Omit<ToastItem, 'id'>) => void;
}

const GAME_PRESETS = ['Valorant', 'Fútbol 7', 'EA FC 25', 'Dota 2', 'Básquet 3x3', 'Smash Bros'];

export default function RefereePanel({
  detail,
  demoSeedEnabled,
  pin,
  pinVerified,
  onPinChange,
  onPinVerified,
  onTournamentCreated,
  onRefresh,
  onNotify,
}: RefereePanelProps) {
  const [newName, setNewName] = useState('');
  const [newGame, setNewGame] = useState('');
  const [scores, setScores] = useState<Record<string, { s1: number; s2: number }>>({});
  const [busy, setBusy] = useState(false);
  const [idempotentMatches, setIdempotentMatches] = useState<Record<string, boolean>>({});
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const participantMap = useMemo(() => {
    const map = new Map<string, Participant>();
    for (const p of detail?.participants ?? []) map.set(p.id, p);
    return map;
  }, [detail?.participants]);

  const callRefereeApi = async (url: string, method: 'POST' | 'DELETE' = 'POST', body?: unknown) => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Referee-Pin': pin,
        },
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
      });
      const data = (await res.json()) as {
        error?: string;
        idempotent?: boolean;
        tournament?: { slug: string };
      };
      if (!res.ok) {
        if (res.status === 401 || res.status === 429) onPinVerified(false);
        const text = data.error || `Error HTTP ${res.status}`;
        setMessage({ type: 'err', text });
        onNotify({ type: 'error', title: `HTTP ${res.status}`, description: text });
        return null;
      }
      onPinVerified(true);
      return data;
    } catch {
      setMessage({ type: 'err', text: 'Error de red contactando al Worker.' });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await callRefereeApi('/api/auth/verify');
    if (res) {
      setMessage({ type: 'ok', text: 'PIN verificado. Panel de árbitro desbloqueado.' });
      onNotify({ type: 'success', title: 'Acceso de árbitro desbloqueado' });
    }
  };

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await callRefereeApi('/api/tournaments', 'POST', {
      name: newName,
      game: newGame,
    });
    if (res?.tournament?.slug) {
      setNewName('');
      setNewGame('');
      setMessage({ type: 'ok', text: 'Torneo creado correctamente en Cloudflare D1.' });
      onNotify({ type: 'success', title: 'Torneo creado', description: res.tournament.slug });
      await onTournamentCreated(res.tournament.slug);
    }
  };

  const handleSeed = async () => {
    if (!detail) return;
    const res = await callRefereeApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/seed`,
    );
    if (res) {
      setMessage({ type: 'ok', text: 'Se cargaron los 6 equipos demo en D1.' });
      onNotify({ type: 'success', title: 'Equipos demo cargados' });
      await onRefresh();
    }
  };

  const handleShuffle = async () => {
    if (!detail) return;
    const res = await callRefereeApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/shuffle`,
    );
    if (res) {
      setMessage({ type: 'ok', text: 'Seeds mezclados aleatoriamente en una transacción D1.' });
      onNotify({ type: 'info', title: 'Seeds reordenados aleatoriamente' });
      await onRefresh();
    }
  };

  const handleRemoveParticipant = async (participantId: string, name: string) => {
    if (!detail) return;
    const res = await callRefereeApi(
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
    const res = await callRefereeApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/start`,
    );
    if (res) {
      setMessage({ type: 'ok', text: 'Bracket generado atómicamente en Cloudflare D1.' });
      onNotify({ type: 'success', title: '¡Torneo iniciado!', description: 'Llaves generadas.' });
      await onRefresh();
    }
  };

  const handleReset = async () => {
    if (!detail) return;
    const res = await callRefereeApi(
      `/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/reset`,
    );
    if (res) {
      setIdempotentMatches({});
      setMessage({ type: 'ok', text: 'Torneo reiniciado a estado OPEN (solo disponible fuera de producción).' });
      onNotify({ type: 'info', title: 'Torneo demo reiniciado' });
      await onRefresh();
    }
  };

  const handleResult = async (matchId: string, s1: number, s2: number) => {
    const res = await callRefereeApi(`/api/matches/${encodeURIComponent(matchId)}/result`, 'POST', {
      score1: s1,
      score2: s2,
    });
    if (res) {
      if (res.idempotent) {
        setIdempotentMatches((prev) => ({ ...prev, [matchId]: true }));
        setMessage({
          type: 'ok',
          text: 'Reenvío idempotente verificado (200 OK): la llave siguiente no se modificó dos veces.',
        });
        onNotify({
          type: 'info',
          title: 'Idempotencia confirmada (200 OK)',
          description: 'Mismo marcador reenviado sin duplicar el avance.',
        });
      } else {
        setMessage({
          type: 'ok',
          text: 'Marcador guardado y ganador avanzado en una única transacción D1.',
        });
        onNotify({ type: 'success', title: 'Marcador guardado en D1' });
      }
      await onRefresh();
    }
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

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        {/* PIN Gate */}
        <form
          onSubmit={handleVerifyPin}
          className="glass-panel rounded-3xl border border-slate-800/80 p-6"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              {pinVerified ? (
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
                  <Unlock className="h-5 w-5" />
                </div>
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/20 text-orange-400">
                  <Lock className="h-5 w-5" />
                </div>
              )}
              <div>
                <h2 className="text-base font-bold text-white">Credencial de Árbitro</h2>
                <p className="text-xs text-slate-400">
                  Límite de 5 intentos cada 10 min en D1 (<code className="text-slate-300">429</code>)
                </p>
              </div>
            </div>

            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                pinVerified
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-slate-800 text-slate-400'
              }`}
            >
              {pinVerified ? 'Verificado' : 'Bloqueado'}
            </span>
          </div>

          <div className="mt-4 flex gap-2.5">
            <input
              type="password"
              value={pin}
              onChange={(e) => {
                onPinChange(e.target.value);
                if (pinVerified) onPinVerified(false);
              }}
              placeholder="PIN de árbitro (ej. 2026)"
              className="flex-1 rounded-xl border border-slate-700 bg-slate-950/90 px-4 py-2.5 text-sm text-white focus:border-orange-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !pin.trim()}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-800 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:opacity-50"
            >
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Verificar
            </button>
          </div>
        </form>

        {/* Create Tournament */}
        <form
          onSubmit={handleCreateTournament}
          className="glass-panel rounded-3xl border border-slate-800/80 p-6 space-y-3"
        >
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-orange-400" />
            <h2 className="text-base font-bold text-white">Crear Nuevo Torneo</h2>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Nombre (ej. Copa Sistemas)"
              className="rounded-xl border border-slate-700 bg-slate-950/90 px-3.5 py-2.5 text-sm text-white focus:border-orange-500 focus:outline-none"
            />
            <input
              type="text"
              required
              value={newGame}
              onChange={(e) => setNewGame(e.target.value)}
              placeholder="Juego / Deporte"
              className="rounded-xl border border-slate-700 bg-slate-950/90 px-3.5 py-2.5 text-sm text-white focus:border-orange-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {GAME_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setNewGame(preset)}
                className="rounded-full border border-slate-800 bg-slate-950/80 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-orange-500/40 hover:text-orange-300"
              >
                {preset}
              </button>
            ))}
          </div>

          <button
            type="submit"
            disabled={busy}
            className="rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-5 py-2.5 text-sm font-bold text-slate-950 transition hover:brightness-110 disabled:opacity-50"
          >
            Crear Torneo en D1
          </button>
        </form>
      </div>

      {message && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className={`flex items-center gap-2.5 rounded-2xl border p-4 text-sm ${
            message.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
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

      {detail && (
        <div className="glass-panel rounded-3xl border border-slate-800/80 p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-lg font-bold text-white">
                Control de {detail.tournament.name}
              </h3>
              <p className="text-xs text-slate-400">
                Estado: <strong className="text-orange-300">{detail.tournament.status}</strong> ·
                Equipos inscritos: {detail.participants.length}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {demoSeedEnabled && detail.tournament.status === 'OPEN' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSeed}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-bold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                >
                  <Database className="h-3.5 w-3.5" />
                  Cargar 6 Equipos Demo
                </button>
              )}

              {detail.tournament.status === 'OPEN' && detail.participants.length >= 2 && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleShuffle}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-200 transition hover:border-orange-500/40 disabled:opacity-50"
                  >
                    <Shuffle className="h-3.5 w-3.5 text-orange-400" />
                    Mezclar Seeds
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleStart}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 disabled:opacity-50"
                  >
                    <Swords className="h-3.5 w-3.5" />
                    Generar Llaves e Iniciar
                  </button>
                </>
              )}

              {demoSeedEnabled && detail.tournament.status !== 'OPEN' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleReset}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs font-bold text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reiniciar Torneo Demo
                </button>
              )}
            </div>
          </div>

          {/* Participant management while OPEN */}
          {detail.tournament.status === 'OPEN' && detail.participants.length > 0 && (
            <div>
              <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
                Equipos inscritos (puedes mezclar seeds o retirar equipos antes de iniciar)
              </h4>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {detail.participants.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/80 p-3"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <TeamAvatar participant={p} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-white">{p.name}</p>
                        <p className="font-mono text-[11px] text-slate-500">Seed #{p.seed}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      title={`Retirar a ${p.name}`}
                      onClick={() => handleRemoveParticipant(p.id, p.name)}
                      className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Pending Matches */}
          {detail.tournament.status !== 'OPEN' && (
            <div className="space-y-4">
              <h4 className="text-sm font-bold text-white">
                Partidos pendientes ({pendingMatches.length})
              </h4>

              {pendingMatches.length === 0 ? (
                <p className="text-sm text-slate-400">
                  No hay partidos pendientes por ahora.
                </p>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {pendingMatches.map((m) => {
                    const p1 = m.p1_id ? participantMap.get(m.p1_id) : undefined;
                    const p2 = m.p2_id ? participantMap.get(m.p2_id) : undefined;
                    const val = getScore(m.id);

                    return (
                      <div
                        key={m.id}
                        className="rounded-2xl border border-slate-800 bg-slate-950/90 p-4 space-y-3"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-orange-400">
                            Ronda {m.round} · Llave #{m.match_number}
                          </span>
                          <div className="flex gap-1">
                            {[
                              [2, 0],
                              [2, 1],
                              [1, 2],
                              [0, 2],
                            ].map(([a, b]) => (
                              <button
                                key={`${a}-${b}`}
                                type="button"
                                onClick={() => setScore(m.id, a, b)}
                                className="rounded-md border border-slate-800 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 hover:border-orange-500/40 hover:text-white"
                              >
                                {a}-{b}
                              </button>
                            ))}
                          </div>
                        </div>

                        {[
                          { team: p1, score: val.s1, slot: 1 as const },
                          { team: p2, score: val.s2, slot: 2 as const },
                        ].map((row) => (
                          <div
                            key={row.slot}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <TeamAvatar participant={row.team} size="sm" />
                              <span className="truncate text-sm font-medium text-white">
                                {row.team?.name ?? 'TBD'}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setScore(
                                    m.id,
                                    row.slot === 1 ? val.s1 - 1 : val.s1,
                                    row.slot === 2 ? val.s2 - 1 : val.s2,
                                  )
                                }
                                className="rounded-lg border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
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
                                className="w-12 rounded-lg border border-slate-700 bg-slate-950 py-1 text-center font-mono text-sm font-bold text-white"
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
                                className="rounded-lg border border-slate-700 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}

                        <button
                          type="button"
                          disabled={busy || val.s1 === val.s2}
                          onClick={() => handleResult(m.id, val.s1, val.s2)}
                          className="w-full rounded-xl bg-orange-500 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-orange-400 disabled:opacity-50"
                        >
                          {val.s1 === val.s2
                            ? 'Define un ganador (sin empates)'
                            : 'Guardar Marcador y Avanzar Atómicamente'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Finished Matches + Idempotency Demo Button */}
          {finishedMatches.length > 0 && (
            <div className="space-y-3 border-t border-slate-800 pt-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Partidos finalizados ({finishedMatches.length}) · Prueba de Idempotencia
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
                      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <span className="font-mono text-[11px] text-slate-500">
                          R{m.round} · #{m.match_number}:{' '}
                        </span>
                        <span className="font-semibold text-white">
                          {p1} {s1} - {s2} {p2}
                        </span>
                        {idempotentMatches[m.id] && (
                          <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                            Idempotente 200 OK
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleResult(m.id, s1, s2)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-300 transition hover:border-emerald-500/40 hover:text-emerald-300"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Reenviar ({s1}-{s2})
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
