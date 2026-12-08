import type { MatchStage, TournamentFormat, TournamentRules } from './types';

export const DEFAULT_RULES: TournamentRules = {
  bestOf: 1,
  finalBestOf: 1,
  allowDraws: false,
  winPoints: 3,
  drawPoints: 1,
  groupCount: 2,
};

export function parseTournamentRules(raw: string | null | undefined): TournamentRules {
  if (!raw) return { ...DEFAULT_RULES };
  try {
    const parsed = JSON.parse(raw) as Partial<TournamentRules>;
    return {
      bestOf: parsed.bestOf === 3 || parsed.bestOf === 5 ? parsed.bestOf : 1,
      finalBestOf:
        parsed.finalBestOf === 3 || parsed.finalBestOf === 5
          ? parsed.finalBestOf
          : parsed.bestOf === 3 || parsed.bestOf === 5
            ? parsed.bestOf
            : 1,
      allowDraws: Boolean(parsed.allowDraws),
      winPoints: typeof parsed.winPoints === 'number' && parsed.winPoints > 0 ? parsed.winPoints : 3,
      drawPoints:
        typeof parsed.drawPoints === 'number' && parsed.drawPoints >= 0 ? parsed.drawPoints : 1,
      groupCount: parsed.groupCount === 1 ? 1 : 2,
    };
  } catch {
    return { ...DEFAULT_RULES };
  }
}

export const FORMAT_LABELS: Record<TournamentFormat, string> = {
  SINGLE_ELIM: 'Eliminación Directa',
  DOUBLE_ELIM: 'Doble Eliminación (Upper / Lower)',
  ROUND_ROBIN: 'Liga (Todos contra Todos)',
  GROUPS_SINGLE_ELIM: 'Fase de Grupos → Eliminación Directa',
  GROUPS_DOUBLE_ELIM: 'Fase de Grupos → Upper & Lower Bracket',
};

export const FORMAT_DESCRIPTIONS: Record<TournamentFormat, string> = {
  SINGLE_ELIM: 'Llave clásica a partido o serie única; quien pierde queda eliminado.',
  DOUBLE_ELIM: 'Quien pierde en Upper cae al Lower Bracket; la Gran Final reúne a ambos campeones.',
  ROUND_ROBIN: 'Todos juegan contra todos en tabla general por puntos y diferencia.',
  GROUPS_SINGLE_ELIM: 'Fase de grupos seguida de llaves eliminatorias directas.',
  GROUPS_DOUBLE_ELIM: 'Formato clásico de Dota 2: grupos clasifican a Upper y Lower Bracket.',
};

export interface GamePreset {
  id: string;
  label: string;
  gameName: string;
  format: TournamentFormat;
  rules: TournamentRules;
  hint: string;
}

export const GAME_PRESETS: GamePreset[] = [
  {
    id: 'dota2',
    label: 'Dota 2',
    gameName: 'Dota 2',
    format: 'GROUPS_DOUBLE_ELIM',
    rules: {
      bestOf: 3,
      finalBestOf: 5,
      allowDraws: false,
      winPoints: 3,
      drawPoints: 1,
      groupCount: 2,
    },
    hint: 'Grupos Bo3 → Upper & Lower · Gran Final Bo5',
  },
  {
    id: 'valorant',
    label: 'Valorant',
    gameName: 'Valorant',
    format: 'DOUBLE_ELIM',
    rules: {
      bestOf: 3,
      finalBestOf: 5,
      allowDraws: false,
      winPoints: 3,
      drawPoints: 0,
      groupCount: 2,
    },
    hint: 'Upper & Lower Bracket Bo3 · Final Bo5',
  },
  {
    id: 'futbol7',
    label: 'Fútbol 7',
    gameName: 'Fútbol 7',
    format: 'GROUPS_SINGLE_ELIM',
    rules: {
      bestOf: 1,
      finalBestOf: 1,
      allowDraws: true,
      winPoints: 3,
      drawPoints: 1,
      groupCount: 2,
    },
    hint: 'Grupos (empates 1 pt) → Llave directa',
  },
  {
    id: 'eafc',
    label: 'EA FC 25',
    gameName: 'EA FC 25',
    format: 'GROUPS_SINGLE_ELIM',
    rules: {
      bestOf: 1,
      finalBestOf: 1,
      allowDraws: true,
      winPoints: 3,
      drawPoints: 1,
      groupCount: 2,
    },
    hint: 'Grupos con empate → Playoffs directos',
  },
  {
    id: 'smash',
    label: 'Smash Bros',
    gameName: 'Super Smash Bros',
    format: 'DOUBLE_ELIM',
    rules: {
      bestOf: 3,
      finalBestOf: 5,
      allowDraws: false,
      winPoints: 3,
      drawPoints: 0,
      groupCount: 1,
    },
    hint: 'Doble Eliminación · Upper & Lower',
  },
  {
    id: 'basket',
    label: 'Básquet 3x3',
    gameName: 'Básquet 3x3',
    format: 'SINGLE_ELIM',
    rules: {
      bestOf: 1,
      finalBestOf: 1,
      allowDraws: false,
      winPoints: 2,
      drawPoints: 0,
      groupCount: 1,
    },
    hint: 'Eliminación directa a partido único',
  },
  {
    id: 'custom',
    label: 'Personalizado',
    gameName: '',
    format: 'SINGLE_ELIM',
    rules: { ...DEFAULT_RULES },
    hint: 'Configura formato, grupos y serie manualmente',
  },
];

export function stageLabel(
  stage: MatchStage,
  stageRound: number,
  totalStageRounds?: number,
): string {
  if (stage === 'GROUP') return `Fase de Grupos · Jornada ${stageRound}`;
  if (stage === 'GRAND_FINAL') return 'Gran Final';
  if (stage === 'LOWER') {
    if (totalStageRounds && stageRound === totalStageRounds) return 'Lower Bracket · Final';
    return `Lower Bracket · Ronda ${stageRound}`;
  }
  if (totalStageRounds && stageRound === totalStageRounds && totalStageRounds > 1) {
    return 'Upper Bracket · Final';
  }
  return `Upper Bracket · Ronda ${stageRound}`;
}

/**
 * Maps a banded numeric `round` stored in D1/chronicles back to a clean display label.
 */
export function bandedRoundLabel(round: number, format?: TournamentFormat): string {
  if (round >= 300) return 'Gran Final';
  if (round >= 200) return `Lower Bracket · Ronda ${round - 200}`;
  if (round >= 100) {
    const r = round - 100;
    if (format === 'SINGLE_ELIM' || format === 'GROUPS_SINGLE_ELIM') {
      return `Playoffs · Ronda ${r}`;
    }
    return `Upper Bracket · Ronda ${r}`;
  }
  return `Fase de Grupos · Jornada ${round}`;
}
