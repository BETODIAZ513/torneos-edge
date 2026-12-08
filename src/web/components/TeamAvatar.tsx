import { Crown } from 'lucide-react';
import type { Participant } from '../../shared/types';

const AVATAR_GRADIENTS = [
  'from-orange-500/20 to-amber-500/15 text-orange-700 border-orange-300 dark:from-orange-500/30 dark:to-amber-500/20 dark:text-orange-300 dark:border-orange-500/30',
  'from-sky-500/20 to-indigo-500/15 text-sky-700 border-sky-300 dark:from-sky-500/30 dark:to-indigo-500/20 dark:text-sky-300 dark:border-sky-500/30',
  'from-emerald-500/20 to-teal-500/15 text-emerald-700 border-emerald-300 dark:from-emerald-500/30 dark:to-teal-500/20 dark:text-emerald-300 dark:border-emerald-500/30',
  'from-violet-500/20 to-fuchsia-500/15 text-violet-700 border-violet-300 dark:from-violet-500/30 dark:to-fuchsia-500/20 dark:text-violet-300 dark:border-violet-500/30',
  'from-rose-500/20 to-orange-500/15 text-rose-700 border-rose-300 dark:from-rose-500/30 dark:to-orange-500/20 dark:text-rose-300 dark:border-rose-500/30',
];

function pickGradient(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_GRADIENTS[Math.abs(hash) % AVATAR_GRADIENTS.length];
}

interface TeamAvatarProps {
  participant?: Pick<Participant, 'name' | 'logo_key'> | null;
  size?: 'sm' | 'md' | 'lg';
  isChampion?: boolean;
}

export default function TeamAvatar({
  participant,
  size = 'sm',
  isChampion = false,
}: TeamAvatarProps) {
  const sizeClass =
    size === 'lg'
      ? 'h-12 w-12 text-base rounded-2xl'
      : size === 'md'
        ? 'h-9 w-9 text-xs rounded-xl'
        : 'h-7 w-7 text-[11px] rounded-lg';

  if (!participant) {
    return (
      <div
        className={`flex shrink-0 items-center justify-center border border-slate-200 bg-slate-100 font-mono text-slate-400 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-600 ${sizeClass}`}
      >
        ?
      </div>
    );
  }

  const initials = participant.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div className="relative shrink-0">
      {participant.logo_key ? (
        <img
          src={`/api/logos/${participant.logo_key}`}
          alt={participant.name}
          className={`border border-slate-200 bg-white object-cover shadow-inner dark:border-slate-700/80 dark:bg-slate-900 ${sizeClass}`}
        />
      ) : (
        <div
          className={`flex items-center justify-center border bg-gradient-to-br font-display font-bold tracking-tight ${pickGradient(participant.name)} ${sizeClass}`}
        >
          {initials || 'EQ'}
        </div>
      )}
      {isChampion && (
        <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-amber-400 text-slate-950 shadow">
          <Crown className="h-2.5 w-2.5" />
        </span>
      )}
    </div>
  );
}
