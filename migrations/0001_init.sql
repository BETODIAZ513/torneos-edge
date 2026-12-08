PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS tournaments (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  game TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'FINISHED')),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  seed INTEGER NOT NULL,
  logo_key TEXT,
  moderation_status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (moderation_status IN ('APPROVED', 'FLAGGED')),
  created_at INTEGER NOT NULL,
  UNIQUE(tournament_id, name)
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  round INTEGER NOT NULL CHECK (round >= 1),
  match_number INTEGER NOT NULL CHECK (match_number >= 1),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'FINISHED', 'BYE')),
  p1_id TEXT REFERENCES participants(id),
  p2_id TEXT REFERENCES participants(id),
  score1 INTEGER CHECK (score1 IS NULL OR score1 >= 0),
  score2 INTEGER CHECK (score2 IS NULL OR score2 >= 0),
  winner_id TEXT REFERENCES participants(id),
  next_match_id TEXT REFERENCES matches(id),
  next_match_slot INTEGER CHECK (next_match_slot IS NULL OR next_match_slot IN (1, 2)),
  updated_at INTEGER NOT NULL,
  UNIQUE(tournament_id, round, match_number)
);

CREATE TABLE IF NOT EXISTS chronicles (
  id TEXT PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  round INTEGER NOT NULL CHECK (round >= 1),
  headline TEXT NOT NULL,
  summary_text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(tournament_id, round)
);

CREATE TABLE IF NOT EXISTS auth_attempts (
  ip TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_participants_tournament ON participants(tournament_id, seed);
CREATE INDEX IF NOT EXISTS idx_matches_tournament ON matches(tournament_id, round, match_number);
CREATE INDEX IF NOT EXISTS idx_chronicles_tournament ON chronicles(tournament_id, round);
