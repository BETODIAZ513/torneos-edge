export type TournamentStatus = 'OPEN' | 'IN_PROGRESS' | 'FINISHED';
export type ModerationStatus = 'APPROVED' | 'FLAGGED';
export type MatchStatus = 'PENDING' | 'FINISHED' | 'BYE';

export interface Tournament {
  id: string;
  slug: string;
  name: string;
  game: string;
  status: TournamentStatus;
  created_at: number;
}

export interface Participant {
  id: string;
  tournament_id: string;
  name: string;
  seed: number;
  logo_key: string | null;
  moderation_status: ModerationStatus;
  created_at: number;
}

export interface Match {
  id: string;
  tournament_id: string;
  round: number;
  match_number: number;
  status: MatchStatus;
  p1_id: string | null;
  p2_id: string | null;
  score1: number | null;
  score2: number | null;
  winner_id: string | null;
  next_match_id: string | null;
  next_match_slot: 1 | 2 | null;
  updated_at: number;
}

export interface Chronicle {
  id: string;
  tournament_id: string;
  round: number;
  headline: string;
  summary_text: string;
  created_at: number;
}

export interface TournamentDetailResponse {
  tournament: Tournament;
  participants: Participant[];
  matches: Match[];
  chronicles: Chronicle[];
}

export interface AppConfig {
  environment: 'development' | 'staging' | 'production';
  turnstileSiteKey: string;
  demoSeedEnabled: boolean;
}

export interface HealthResponse {
  ok: boolean;
  environment: string;
  colo: string;
  timestamp: number;
}

export type TeamStandingState = 'CHAMPION' | 'ACTIVE' | 'ELIMINATED' | 'WAITING';

export interface TeamStanding {
  participant: Participant;
  played: number;
  wins: number;
  losses: number;
  byes: number;
  pointsFor: number;
  pointsAgainst: number;
  diff: number;
  highestRound: number;
  state: TeamStandingState;
}
