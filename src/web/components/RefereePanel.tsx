import { useMemo, useState } from 'react';
import type { Participant, TournamentDetailResponse } from '../../shared/types';

interface RefereePanelProps {
  detail: TournamentDetailResponse | null;
  demoSeedEnabled: boolean;
  onTournamentCreated: (slug: string) => Promise<void>;
  onRefresh: () => Promise<void>;
}

export default function RefereePanel({
  detail,
  demoSeedEnabled,
  onTournamentCreated,
  onRefresh,
}: RefereePanelProps) {
  const [pin, setPin] = useState(() => sessionStorage.getItem('referee_pin') ?? '');
  const [newName, setNewName] = useState('');
  const [newGame, setNewGame] = useState('');
  const [scores, setScores] = useState<Record<string, { s1: string; s2: string }>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const savePin = (val: string) => {
    setPin(val);
    sessionStorage.setItem('referee_pin', val);
  };

  const participantMap = useMemo(() => {
    const map = new Map<string, Participant>();
    for (const p of detail?.participants ?? []) {
      map.set(p.id, p);
    }
    return map;
  }, [detail?.participants]);

  const callRefereeApi = async (url: string, body?: unknown) => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Referee-Pin': pin,
        },
        body: body ? JSON.stringify(body) : '{}',
      });
      const data = (await res.json()) as { error?: string; slug?: string; tournament?: { slug: string } };
      if (!res.ok) {
        setMessage({ type: 'err', text: data.error || `Error HTTP ${res.status}` });
        return null;
      }
      return data;
    } catch {
      setMessage({ type: 'err', text: 'Error de red contactando al Worker.' });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await callRefereeApi('/api/tournaments', { name: newName, game: newGame });
    if (res?.tournament?.slug) {
      setNewName('');
      setNewGame('');
      setMessage({ type: 'ok', text: 'Torneo creado correctamente en D1.' });
      await onTournamentCreated(res.tournament.slug);
    }
  };

  const handleSeed = async () => {
    if (!detail) return;
    const res = await callRefereeApi(`/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/seed`);
    if (res) {
      setMessage({ type: 'ok', text: 'Equipos de prueba cargados en D1.' });
      await onRefresh();
    }
  };

  const handleStart = async () => {
    if (!detail) return;
    const res = await callRefereeApi(`/api/tournaments/${encodeURIComponent(detail.tournament.slug)}/start`);
    if (res) {
      setMessage({ type: 'ok', text: 'Bracket generado en una sola transacción D1.' });
      await onRefresh();
    }
  };

  const handleResult = async (matchId: string) => {
    const entry = scores[matchId] ?? { s1: '0', s2: '0' };
    const res = await callRefereeApi(`/api/matches/${encodeURIComponent(matchId)}/result`, {
      score1: Number(entry.s1),
      score2: Number(entry.s2),
    });
    if (res) {
      setMessage({
        type: 'ok',
        text: 'Resultado guardado y ganador avanzado atómicamente.',
      });
      await onRefresh();
    }
  };

  const pendingMatches = (detail?.matches ?? []).filter(
    (m) => m.status === 'PENDING' && m.p1_id && m.p2_id,
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-6 md:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
          <h2 className="text-base font-bold text-white">Credencial de Árbitro / Organizador</h2>
          <p className="mt-1 text-xs text-slate-400">
            Validado en el Worker contra secreto `REFEREE_PIN` con límite de 5 intentos cada 10 min.
          </p>
          <input
            type="password"
            value={pin}
            onChange={(e) => savePin(e.target.value)}
            placeholder="Ingresa el PIN de árbitro"
            className="mt-3 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-orange-500 focus:outline-none"
          />
        </div>

        <form
          onSubmit={handleCreateTournament}
          className="rounded-2xl border border-slate-800 bg-slate-900 p-5 space-y-3"
        >
          <h2 className="text-base font-bold text-white">Crear Nuevo Torneo</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Nombre (ej. Copa Sistemas)"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-orange-500 focus:outline-none"
            />
            <input
              type="text"
              required
              value={newGame}
              onChange={(e) => setNewGame(e.target.value)}
              placeholder="Juego / Deporte"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-orange-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl bg-orange-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-orange-400 disabled:opacity-50"
          >
            Crear Torneo
          </button>
        </form>
      </div>

      {message && (
        <div
          className={`rounded-xl border p-3.5 text-sm ${
            message.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          {message.text}
        </div>
      )}

      {detail && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold text-white">
                Gestión de {detail.tournament.name}
              </h3>
              <p className="text-xs text-slate-400">
                Estado: {detail.tournament.status} · Equipos: {detail.participants.length}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {demoSeedEnabled && detail.tournament.status === 'OPEN' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSeed}
                  className="rounded-xl border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-sm font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                >
                  Cargar 6 Equipos Demo
                </button>
              )}

              {detail.tournament.status === 'OPEN' && (
                <button
                  type="button"
                  disabled={busy || detail.participants.length < 2}
                  onClick={handleStart}
                  className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  Generar Llaves e Iniciar
                </button>
              )}
            </div>
          </div>

          {detail.tournament.status !== 'OPEN' && (
            <div className="space-y-3">
              <h4 className="text-sm font-semibold text-slate-200">
                Partidos listos para registrar marcador ({pendingMatches.length})
              </h4>

              {pendingMatches.length === 0 ? (
                <p className="text-sm text-slate-400">
                  No hay partidos pendientes por ahora.
                </p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {pendingMatches.map((m) => {
                    const p1 = m.p1_id ? participantMap.get(m.p1_id)?.name : 'TBD';
                    const p2 = m.p2_id ? participantMap.get(m.p2_id)?.name : 'TBD';
                    const val = scores[m.id] ?? { s1: '', s2: '' };

                    return (
                      <div
                        key={m.id}
                        className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-3"
                      >
                        <div className="text-xs font-semibold text-orange-400">
                          Ronda {m.round} · Llave #{m.match_number}
                        </div>
                        <div className="grid grid-cols-[1fr_72px] items-center gap-2">
                          <span className="truncate text-sm font-medium text-white">{p1}</span>
                          <input
                            type="number"
                            min={0}
                            value={val.s1}
                            onChange={(e) =>
                              setScores((prev) => ({
                                ...prev,
                                [m.id]: { ...val, s1: e.target.value },
                              }))
                            }
                            placeholder="0"
                            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-center text-sm text-white"
                          />
                          <span className="truncate text-sm font-medium text-white">{p2}</span>
                          <input
                            type="number"
                            min={0}
                            value={val.s2}
                            onChange={(e) =>
                              setScores((prev) => ({
                                ...prev,
                                [m.id]: { ...val, s2: e.target.value },
                              }))
                            }
                            placeholder="0"
                            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-center text-sm text-white"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={busy || val.s1 === '' || val.s2 === ''}
                          onClick={() => handleResult(m.id)}
                          className="w-full rounded-lg bg-orange-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-orange-400 disabled:opacity-50"
                        >
                          Guardar Marcador y Avanzar
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
