ALTER TABLE seasons ADD COLUMN expected_kg REAL CHECK (expected_kg >= 0);
