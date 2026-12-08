import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Crown, Search, Swords, Trophy } from 'lucide-react';
import { computeStandings } from '../../shared/standings';
import type { Participant, TournamentDetailResponse } from '../../shared/types';
import TeamAvatar from './TeamAvatar';

interface LeaderboardViewProps {
  detail: TournamentDetailResponse | null;
}

export default function LeaderboardView({ detail }: LeaderboardViewProps) {
  const [query, setQuery] = useState('');

  const standings = useMemo(() => {
    if (!detail) return [];
    return computeStandings(detail.participants, detail.matches, detail.tournament.status);
  }, [detail]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return standings;
    return standings.filter((row) => row.participant.name.toLowerCase().includes(q));
  }, [standings, query]);

  const participantMap = useMemo(() => {
    const map = new Map<string, Participant>();
    for (const p of detail?.participants ?? []) map.set(p.id, p);
    return map;
  }, [detail?.participants]);

  const recentActivity = useMemo(() => {
    if (!detail) return [];
    return detail.matches
      .filter((m) => m.status === 'FINISHED' || m.status === 'BYE')
      .sort((a, b) => b.updated_at - a.updated_at);
  }, [detail]);

  if (!detail) {
    return (
      <div className="glass-panel rounded-3xl border border-slate-800/80 p-10 text-center text-slate-400">
        Selecciona o crea un torneo para ver la tabla de posiciones.
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <div className="glass-panel rounded-3xl border border-slate-800/80 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Trophy className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="text-xl font-bold text-white">Tabla General y Rendimiento</h2>
              <p className="text-xs text-slate-400">
                Calculada en vivo desde las llaves registradas en D1
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar equipo..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950/90 py-2 pr-3 pl-9 text-sm text-white focus:border-orange-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <th className="py-3 pr-3">#</th>
                <th className="py-3 pr-4">Equipo</th>
                <th className="px-2 py-3 text-center">Seed</th>
                <th className="px-2 py-3 text-center">PJ</th>
                <th className="px-2 py-3 text-center">G</th>
                <th className="px-2 py-3 text-center">P</th>
                <th className="px-2 py-3 text-center">Dif</th>
                <th className="py-3 pl-3 text-right">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    No hay equipos que coincidan con la búsqueda.
                  </td>
                </tr>
              ) : (
                filtered.map((row, idx) => {
                  const rank = standings.indexOf(row) + 1;
                  const stateBadge =
                    row.state === 'CHAMPION'
                      ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                      : row.state === 'ACTIVE'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : row.state === 'ELIMINATED'
                          ? 'bg-rose-500/10 text-rose-300 border-rose-500/25'
                          : 'bg-sky-500/15 text-sky-300 border-sky-500/30';
                  const stateLabel =
                    row.state === 'CHAMPION'
                      ? 'Campeón'
                      : row.state === 'ACTIVE'
                        ? 'En carrera'
                        : row.state === 'ELIMINATED'
                          ? 'Eliminado'
                          : 'Inscrito';

                  return (
                    <motion.tr
                      key={row.participant.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: idx * 0.03 }}
                      className="transition hover:bg-slate-900/70"
                    >
                      <td className="py-3 pr-3 font-mono font-bold">
                        {rank === 1 && row.state === 'CHAMPION' ? (
                          <Crown className="h-4 w-4 text-amber-400" />
                        ) : (
                          <span className="text-slate-400">#{rank}</span>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-2.5">
                          <TeamAvatar
                            participant={row.participant}
                            size="sm"
                            isChampion={row.state === 'CHAMPION'}
                          />
                          <span className="font-semibold text-white">{row.participant.name}</span>
                        </div>
                      </td>
                      <td className="px-2 py-3 text-center font-mono text-xs text-slate-400">
                        #{row.participant.seed}
                      </td>
                      <td className="px-2 py-3 text-center font-mono text-slate-300">{row.played}</td>
                      <td className="px-2 py-3 text-center font-mono font-bold text-emerald-300">
                        {row.wins}
                      </td>
                      <td className="px-2 py-3 text-center font-mono text-rose-300">
                        {row.losses}
                      </td>
                      <td
                        className={`px-2 py-3 text-center font-mono font-semibold ${
                          row.diff > 0
                            ? 'text-emerald-400'
                            : row.diff < 0
                              ? 'text-rose-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {row.diff > 0 ? `+${row.diff}` : row.diff}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <span
                          className={`inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${stateBadge}`}
                        >
                          {stateLabel}
                        </span>
                      </td>
                    </motion.tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Match Feed */}
      <aside className="glass-panel rounded-3xl border border-slate-800/80 p-5">
        <div className="flex items-center gap-2">
          <Swords className="h-4 w-4 text-orange-400" />
          <h3 className="text-base font-bold text-white">Actividad de Partidos</h3>
        </div>

        {recentActivity.length === 0 ? (
          <p className="mt-3 text-xs text-slate-400">
            Aún no hay resultados registrados en este torneo.
          </p>
        ) : (
          <div className="mt-4 space-y-2.5">
            {recentActivity.map((m) => {
              const p1 = m.p1_id ? participantMap.get(m.p1_id)?.name : 'TBD';
              const p2 = m.p2_id ? participantMap.get(m.p2_id)?.name : 'BYE';
              const winner = m.winner_id ? participantMap.get(m.winner_id)?.name : '';

              return (
                <div
                  key={m.id}
                  className="rounded-2xl border border-slate-800 bg-slate-950/80 p-3 text-xs"
                >
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>
                      Ronda {m.round} · Llave #{m.match_number}
                    </span>
                    <span className="font-mono text-emerald-400">{m.status}</span>
                  </div>
                  {m.status === 'BYE' ? (
                    <p className="mt-1 text-slate-300">
                      <strong className="text-sky-300">{winner}</strong> avanzó automáticamente por
                      BYE.
                    </p>
                  ) : (
                    <div className="mt-1.5 flex items-center justify-between gap-2 font-medium text-white">
                      <span className="truncate">{p1}</span>
                      <span className="shrink-0 rounded-lg bg-slate-800 px-2 py-0.5 font-mono text-orange-300">
                        {m.score1} - {m.score2}
                      </span>
                      <span className="truncate text-right">{p2}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </aside>
    </div>
  );
}
