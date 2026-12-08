import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Crown, Search, Swords, Trophy } from 'lucide-react';
import { bandedRoundLabel, parseTournamentRules } from '../../shared/presets';
import { computeStandings } from '../../shared/standings';
import type { Participant, TournamentDetailResponse } from '../../shared/types';
import TeamAvatar from './TeamAvatar';

interface LeaderboardViewProps {
  detail: TournamentDetailResponse | null;
}

export default function LeaderboardView({ detail }: LeaderboardViewProps) {
  const [query, setQuery] = useState('');

  const rules = useMemo(
    () => parseTournamentRules(detail?.tournament.rules_json),
    [detail?.tournament.rules_json],
  );

  const standings = useMemo(() => {
    if (!detail) return [];
    return computeStandings(detail.participants, detail.matches, detail.tournament.status, rules);
  }, [detail, rules]);

  const hasGroups = useMemo(() => standings.some((s) => Boolean(s.groupName)), [standings]);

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
      <div className="glass-panel rounded-3xl border border-slate-200 p-10 text-center text-slate-500 dark:border-slate-800/80 dark:text-slate-400">
        Selecciona o crea un torneo para ver la tabla de posiciones.
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <div className="glass-panel rounded-3xl border border-slate-200 p-6 dark:border-slate-800/80">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Trophy className="h-5 w-5 text-amber-500 dark:text-amber-400" />
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                Tabla General y Rendimiento
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Estadísticas actualizadas en tiempo real
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar equipo..."
              className="w-full rounded-xl border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-orange-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/90 dark:text-white dark:placeholder:text-slate-500"
            />
          </div>
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="py-3 pr-3">#</th>
                <th className="py-3 pr-4">Equipo</th>
                {hasGroups && <th className="px-2 py-3 text-center">Grupo</th>}
                <th className="px-2 py-3 text-center">PJ</th>
                <th className="px-2 py-3 text-center">G</th>
                {rules.allowDraws && <th className="px-2 py-3 text-center">E</th>}
                <th className="px-2 py-3 text-center">P</th>
                <th className="px-2 py-3 text-center">Dif</th>
                <th className="px-2 py-3 text-center">Pts</th>
                <th className="py-3 pl-3 text-right">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-500">
                    No hay equipos que coincidan con la búsqueda.
                  </td>
                </tr>
              ) : (
                filtered.map((row, idx) => {
                  const rank = standings.indexOf(row) + 1;
                  const stateBadge =
                    row.state === 'CHAMPION'
                      ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-400/40'
                      : row.state === 'ACTIVE'
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
                        : row.state === 'ELIMINATED'
                          ? 'bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25'
                          : 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30';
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
                      className="transition hover:bg-slate-50 dark:hover:bg-slate-900/70"
                    >
                      <td className="py-3 pr-3 font-mono font-bold">
                        {rank === 1 && row.state === 'CHAMPION' ? (
                          <Crown className="h-4 w-4 text-amber-500 dark:text-amber-400" />
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">#{rank}</span>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-2.5">
                          <TeamAvatar
                            participant={row.participant}
                            size="sm"
                            isChampion={row.state === 'CHAMPION'}
                          />
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {row.participant.name}
                          </span>
                        </div>
                      </td>
                      {hasGroups && (
                        <td className="px-2 py-3 text-center font-mono text-xs text-sky-600 dark:text-sky-300">
                          {row.groupName ?? '-'}
                        </td>
                      )}
                      <td className="px-2 py-3 text-center font-mono text-slate-700 dark:text-slate-300">
                        {row.played}
                      </td>
                      <td className="px-2 py-3 text-center font-mono font-bold text-emerald-700 dark:text-emerald-300">
                        {row.wins}
                      </td>
                      {rules.allowDraws && (
                        <td className="px-2 py-3 text-center font-mono text-slate-700 dark:text-slate-300">
                          {row.draws}
                        </td>
                      )}
                      <td className="px-2 py-3 text-center font-mono text-rose-600 dark:text-rose-300">
                        {row.losses}
                      </td>
                      <td
                        className={`px-2 py-3 text-center font-mono font-semibold ${
                          row.diff > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : row.diff < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {row.diff > 0 ? `+${row.diff}` : row.diff}
                      </td>
                      <td className="px-2 py-3 text-center font-mono font-bold text-orange-600 dark:text-orange-300">
                        {row.points}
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
      <aside className="glass-panel rounded-3xl border border-slate-200 p-5 dark:border-slate-800/80">
        <div className="flex items-center gap-2">
          <Swords className="h-4 w-4 text-orange-500 dark:text-orange-400" />
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Actividad de Partidos
          </h3>
        </div>

        {recentActivity.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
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
                  className="rounded-2xl border border-slate-200 bg-white p-3 text-xs shadow-xs dark:border-slate-800 dark:bg-slate-950/80"
                >
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>
                      {bandedRoundLabel(m.round, detail.tournament.format)} · #{m.match_number}
                    </span>
                    <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      {m.is_walkover === 1 ? 'W.O.' : m.status}
                    </span>
                  </div>
                  {m.status === 'BYE' ? (
                    <p className="mt-1 text-slate-700 dark:text-slate-300">
                      <strong className="text-sky-700 dark:text-sky-300">{winner}</strong> avanzó
                      automáticamente por BYE.
                    </p>
                  ) : (
                    <div className="mt-1.5 flex items-center justify-between gap-2 font-medium text-slate-900 dark:text-white">
                      <span className="truncate">{p1}</span>
                      <span className="shrink-0 rounded-lg bg-slate-100 px-2 py-0.5 font-mono font-bold text-orange-600 dark:bg-slate-800 dark:text-orange-300">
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
