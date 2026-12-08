-- Datos de demostración aislados de producción (solo local y staging)
INSERT OR IGNORE INTO tournaments (id, slug, name, game, status, created_at)
VALUES (
  't-demo-unsch-2026',
  'copa-unsch-2026',
  'Copa Edge UNSCH 2026',
  'Valorant / Fútbol 7',
  'OPEN',
  1765180800000
);

INSERT OR IGNORE INTO participants (id, tournament_id, name, seed, logo_key, moderation_status, created_at)
VALUES
  ('p-demo-1', 't-demo-unsch-2026', 'Ayacucho Esports', 1, NULL, 'APPROVED', 1765180801000),
  ('p-demo-2', 't-demo-unsch-2026', 'Los Wari', 2, NULL, 'APPROVED', 1765180802000),
  ('p-demo-3', 't-demo-unsch-2026', 'Halcones Edge', 3, NULL, 'APPROVED', 1765180803000),
  ('p-demo-4', 't-demo-unsch-2026', 'Titán Cloud', 4, NULL, 'APPROVED', 1765180804000),
  ('p-demo-5', 't-demo-unsch-2026', 'Rayo Andino', 5, NULL, 'APPROVED', 1765180805000),
  ('p-demo-6', 't-demo-unsch-2026', 'Fénix Digital', 6, NULL, 'APPROVED', 1765180806000);
