ALTER TABLE inspections ADD COLUMN finding TEXT NOT NULL DEFAULT 'umum'
  CHECK (finding IN ('umum', 'air', 'gulma', 'opt', 'nutrisi', 'siap-panen'));
