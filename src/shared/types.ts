export type TournamentStatus = 'OPEN' | 'IN_PROGRESS' | 'FINISHED';
export type ModerationStatus = 'APPROVED' | 'FLAGGED';
export type MatchStatus = 'PENDING' | 'FINISHED' | 'BYE';

export type TournamentFormat =
  | 'SINGLE_ELIM'
  | 'DOUBLE_ELIM'
  | 'ROUND_ROBIN'
  | 'GROUPS_SINGLE_ELIM'
  | 'GROUPS_DOUBLE_ELIM';

export type MatchStage = 'GROUP' | 'UPPER' | 'LOWER' | 'GRAND_FINAL';

export interface TournamentRules {
  bestOf: 1 | 3 | 5;
  finalBestOf: 1 | 3 | 5;
  allowDraws: boolean;
  winPoints: number;
  drawPoints: number;
  groupCount: 1 | 2;
}

export interface Tournament {
  id: string;
  slug: string;
  name: string;
  game: string;
  format: TournamentFormat;
  rules_json: string;
  status: TournamentStatus;
  organizer_id: string | null;
  require_invite: number;
  created_at: number;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
}

export type TournamentRole = 'ORGANIZER' | 'REFEREE' | 'NONE';

export interface ManagedTournament extends Tournament {
  my_role: 'ORGANIZER' | 'REFEREE';
}

export interface InviteTokenItem {
  token: string;
  tournament_id: string;
  kind: 'TEAM' | 'REFEREE';
  label: string | null;
  used_at: number | null;
  used_by_id: string | null;
  used_by_name?: string | null;
  created_at: number;
}

export interface TournamentAccessInfo {
  role: TournamentRole;
  refereePin: string | null;
  referees: { id: string; name: string; email: string }[];
}

export interface ParsedRosterResponse {
  teams: string[];
  suggestedTournamentName: string | null;
  suggestedGame: string | null;
  source: 'vision' | 'ai' | 'parser';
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
  stage: MatchStage;
  stage_round: number;
  group_name: string | null;
  status: MatchStatus;
  p1_id: string | null;
  p2_id: string | null;
  score1: number | null;
  score2: number | null;
  winner_id: string | null;
  next_match_id: string | null;
  next_match_slot: 1 | 2 | null;
  loser_next_match_id: string | null;
  loser_next_match_slot: 1 | 2 | null;
  is_walkover: number;
  evidence_key: string | null;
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
  googleAuthEnabled: boolean;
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
  draws: number;
  losses: number;
  byes: number;
  points: number;
  pointsFor: number;
  pointsAgainst: number;
  diff: number;
  highestRound: number;
  groupName: string | null;
  state: TeamStandingState;
}
