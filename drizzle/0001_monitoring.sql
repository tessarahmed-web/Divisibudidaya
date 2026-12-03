ALTER TABLE farmers ADD COLUMN address TEXT NOT NULL DEFAULT '';
ALTER TABLE plots ADD COLUMN owner_id TEXT REFERENCES farmers(id) ON DELETE RESTRICT;
ALTER TABLE plots ADD COLUMN latitude REAL CHECK (latitude BETWEEN -90 AND 90);
ALTER TABLE plots ADD COLUMN longitude REAL CHECK (longitude BETWEEN -180 AND 180);
CREATE INDEX plots_owner_idx ON plots(owner_id);

CREATE TABLE seasons (
  id TEXT PRIMARY KEY NOT NULL,
  plot_id TEXT NOT NULL REFERENCES plots(id) ON DELETE RESTRICT,
  start_date TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('persiapan', 'semai', 'tanam', 'vegetatif', 'generatif', 'siap-panen', 'selesai', 'batal')),
  expected_harvest_date TEXT NOT NULL DEFAULT '' CHECK (expected_harvest_date = '' OR expected_harvest_date >= start_date),
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (id, plot_id)
);
CREATE INDEX seasons_plot_idx ON seasons(plot_id);

CREATE TABLE inspections (
  id TEXT PRIMARY KEY NOT NULL,
  plot_id TEXT NOT NULL REFERENCES plots(id) ON DELETE RESTRICT,
  date TEXT NOT NULL,
  condition TEXT NOT NULL CHECK (condition IN ('baik', 'perlu-perhatian', 'kritis')),
  notes TEXT NOT NULL DEFAULT '',
  photo_key TEXT UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE INDEX inspections_plot_idx ON inspections(plot_id);

CREATE TABLE inspection_photo_cleanup (
  photo_key TEXT PRIMARY KEY NOT NULL,
  available_at INTEGER NOT NULL
);
CREATE INDEX inspection_photo_cleanup_available_idx ON inspection_photo_cleanup(available_at);

CREATE TABLE loans (
  id TEXT PRIMARY KEY NOT NULL,
  plot_id TEXT NOT NULL REFERENCES plots(id) ON DELETE RESTRICT,
  farmer_id TEXT NOT NULL REFERENCES farmers(id) ON DELETE RESTRICT,
  date TEXT NOT NULL,
  item TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL,
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  payment TEXT NOT NULL CHECK (payment IN ('tunai', 'utang')),
  paid_amount REAL NOT NULL CHECK (paid_amount >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX loans_plot_idx ON loans(plot_id);
CREATE INDEX loans_farmer_idx ON loans(farmer_id);

CREATE TABLE harvests (
  id TEXT PRIMARY KEY NOT NULL,
  plot_id TEXT NOT NULL REFERENCES plots(id) ON DELETE RESTRICT,
  season_id TEXT,
  date TEXT NOT NULL,
  jam TEXT NOT NULL DEFAULT '',
  responsible TEXT NOT NULL DEFAULT '',
  pic TEXT NOT NULL DEFAULT '',
  vehicle TEXT NOT NULL DEFAULT '',
  labor_cost REAL NOT NULL CHECK (labor_cost >= 0),
  transport_cost REAL NOT NULL CHECK (transport_cost >= 0),
  other_costs TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(other_costs)),
  expected_kg REAL CHECK (expected_kg >= 0),
  actual_kg REAL CHECK (actual_kg >= 0),
  price_per_kg REAL CHECK (price_per_kg >= 0),
  hampa_pct REAL CHECK (hampa_pct BETWEEN 0 AND 100),
  water_pct REAL CHECK (water_pct BETWEEN 0 AND 100),
  sack_count INTEGER CHECK (sack_count IS NULL OR (sack_count >= 0 AND typeof(sack_count) = 'integer')),
  cvl_pct REAL CHECK (cvl_pct BETWEEN 0 AND 100),
  green_pct REAL CHECK (green_pct BETWEEN 0 AND 100),
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  FOREIGN KEY (season_id, plot_id) REFERENCES seasons(id, plot_id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE INDEX harvests_plot_idx ON harvests(plot_id);
CREATE INDEX harvests_season_idx ON harvests(season_id, plot_id);
