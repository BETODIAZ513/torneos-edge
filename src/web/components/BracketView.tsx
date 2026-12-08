import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import type { Match, Participant, TournamentDetailResponse } from '../../shared/types';

interface BracketViewProps {
  detail: TournamentDetailResponse | null;
  onRefresh: () => Promise<void>;
  onGoRegister: () => void;
  onGoReferee: () => void;
}

function TeamAvatar({ participant }: { participant: Participant | undefined }) {
  if (!participant) {
    return (
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs text-slate-500">
        ?
      </div>
    );
  }
  if (participant.logo_key) {
    return (
      <img
        src={`/api/logos/${participant.logo_key}`}
        alt={participant.name}
        className="h-7 w-7 shrink-0 rounded-full border border-slate-700 object-cover"
      />
    );
  }
  const initials = participant.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-orange-500/20 text-xs font-bold text-orange-300">
      {initials || 'EQ'}
    </div>
  );
}

export default function BracketView({
  detail,
  onRefresh,
  onGoRegister,
  onGoReferee,
}: BracketViewProps) {
  const [qrUrl, setQrUrl] = useState<string>('');
  const [lastSync, setLastSync] = useState<string>('');

  const slug = detail?.tournament.slug ?? '';

  // Live refresh every 3 seconds when a tournament is selected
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
    if (!slug) {
      setQrUrl('');
      return;
    }
    const registerUrl = `${window.location.origin}/?tab=register&t=${encodeURIComponent(slug)}`;
    QRCode.toDataURL(registerUrl, { width: 180, margin: 1 })
      .then(setQrUrl)
      .catch(() => setQrUrl(''));
  }, [slug]);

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

  if (!detail) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-10 text-center">
        <h2 className="text-xl font-bold text-white">Aún no hay torneos creados</h2>
        <p className="mt-2 text-sm text-slate-400">
          Entra al Panel Árbitro para crear el primer torneo en Cloudflare D1.
        </p>
        <button
          type="button"
          onClick={onGoReferee}
          className="mt-5 rounded-xl bg-orange-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-orange-400"
        >
          Ir al Panel Árbitro
        </button>
      </div>
    );
  }

  const { tournament, participants, matches, chronicles } = detail;
  const finalMatch = rounds.length > 0 ? rounds[rounds.length - 1][1][0] : null;
  const champion = finalMatch?.winner_id ? participantMap.get(finalMatch.winner_id) : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900 p-5">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-2xl font-bold text-white">{tournament.name}</h2>
              <span className="rounded-full bg-slate-800 px-3 py-0.5 text-xs font-semibold text-orange-300">
                {tournament.status}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-400">
              Disciplina: {tournament.game} · Equipos inscritos: {participants.length}
              {lastSync ? ` · Sincronizado ${lastSync}` : ''}
            </p>
          </div>

          {tournament.status === 'OPEN' && (
            <button
              type="button"
              onClick={onGoRegister}
              className="rounded-xl bg-orange-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-orange-400"
            >
              Inscribir equipo
            </button>
          )}
        </div>

        {champion && (
          <div className="flex items-center gap-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-5">
            <TeamAvatar participant={champion} />
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                Campeón del Torneo
              </p>
              <p className="text-xl font-bold text-white">{champion.name}</p>
            </div>
          </div>
        )}

        {matches.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <h3 className="text-base font-semibold text-white">
              Equipos inscritos ({participants.length})
            </h3>
            {participants.length === 0 ? (
              <p className="mt-2 text-sm text-slate-400">
                Escanea el código QR o ve a Inscribir Equipo para registrar participantes.
              </p>
            ) : (
              <div className="mt-4 grid gap-3 sm:grid-cols-2 md:grid-cols-3">
                {participants.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3"
                  >
                    <TeamAvatar participant={p} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-white">{p.name}</p>
                      <p className="text-xs text-slate-400">Seed #{p.seed}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900 p-5">
            <div className="flex min-w-max gap-6">
              {rounds.map(([roundNum, roundMatches]) => (
                <div key={roundNum} className="w-64 space-y-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    {roundNum === rounds.length
                      ? 'Gran Final'
                      : roundNum === rounds.length - 1 && rounds.length >= 2
                        ? 'Semifinales'
                        : `Ronda ${roundNum}`}
                  </h3>
                  <div className="space-y-4">
                    {roundMatches.map((m) => {
                      const p1 = m.p1_id ? participantMap.get(m.p1_id) : undefined;
                      const p2 = m.p2_id ? participantMap.get(m.p2_id) : undefined;
                      return (
                        <div
                          key={m.id}
                          className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950"
                        >
                          <div className="flex items-center justify-between border-b border-slate-800/80 px-3 py-1.5 text-[11px] text-slate-400">
                            <span>Llave #{m.match_number}</span>
                            <span
                              className={
                                m.status === 'FINISHED'
                                  ? 'text-emerald-400'
                                  : m.status === 'BYE'
                                    ? 'text-sky-400'
                                    : 'text-amber-400'
                              }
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
                                className={`flex items-center justify-between gap-2 px-3 py-2 ${
                                  idx === 0 ? 'border-b border-slate-800/60' : ''
                                } ${isWinner ? 'bg-emerald-500/10' : ''}`}
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <TeamAvatar participant={slot.team} />
                                  <span
                                    className={`truncate text-sm ${
                                      isWinner
                                        ? 'font-bold text-emerald-300'
                                        : slot.team
                                          ? 'text-slate-200'
                                          : 'italic text-slate-500'
                                    }`}
                                  >
                                    {slot.team?.name ?? (m.status === 'BYE' ? 'BYE' : 'Por definir')}
                                  </span>
                                </div>
                                <span className="font-mono text-sm font-bold text-white">
                                  {slot.score ?? '-'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <aside className="space-y-6">
        {qrUrl && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5 text-center">
            <h3 className="text-sm font-bold text-white">Inscripción rápida vía QR</h3>
            <p className="mt-1 text-xs text-slate-400">
              Escanea desde tu celular para registrar tu equipo
            </p>
            <img
              src={qrUrl}
              alt="QR de inscripción"
              className="mx-auto mt-3 rounded-xl border border-slate-700 bg-white p-2"
            />
          </div>
        )}

        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
          <h3 className="text-sm font-bold text-white">Crónicas IA por Ronda</h3>
          {chronicles.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">
              Al completarse todos los partidos de una ronda, Workers AI publicará aquí el resumen
              automático.
            </p>
          ) : (
            <div className="mt-3 space-y-3">
              {chronicles.map((ch) => (
                <article
                  key={ch.id}
                  className="rounded-xl border border-slate-800 bg-slate-950 p-3.5"
                >
                  <span className="text-[11px] font-semibold uppercase text-orange-400">
                    Ronda {ch.round}
                  </span>
                  <h4 className="mt-0.5 text-sm font-bold text-white">{ch.headline}</h4>
                  <p className="mt-1 text-xs leading-relaxed text-slate-300">{ch.summary_text}</p>
                </article>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
