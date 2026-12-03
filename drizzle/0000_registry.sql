CREATE TABLE farmers (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  village TEXT NOT NULL,
  district TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('aktif', 'nonaktif')),
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE plots (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL UNIQUE,
  farmer_id TEXT NOT NULL REFERENCES farmers(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  village TEXT NOT NULL,
  district TEXT NOT NULL,
  area REAL NOT NULL CHECK (area > 0 AND area <= 100000),
  status TEXT NOT NULL CHECK (status IN ('organik', 'konversi', 'belum-diverifikasi')),
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX plots_farmer_idx ON plots(farmer_id);
