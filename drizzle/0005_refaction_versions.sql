ALTER TABLE harvests ADD COLUMN refaction_version INTEGER NOT NULL DEFAULT 1
  CHECK (refaction_version IN (1, 2));

DROP VIEW harvest_payable;
CREATE VIEW harvest_payable AS
WITH weights AS (
  SELECT id, actual_kg, price_per_kg, refaction_version,
    sack_count * 1.5 AS sack_kg,
    max(0, hampa_pct - 6) + max(0, water_pct - 26) + cvl_pct + green_pct AS quality_pct
  FROM harvests
  WHERE actual_kg IS NOT NULL
    AND hampa_pct IS NOT NULL
    AND water_pct IS NOT NULL
    AND cvl_pct IS NOT NULL
    AND green_pct IS NOT NULL
    AND sack_count IS NOT NULL
    AND price_per_kg IS NOT NULL
), priced AS (
  SELECT id, price_per_kg * max(0,
    CASE refaction_version
      WHEN 1 THEN actual_kg - actual_kg * quality_pct / 100 - sack_kg
      ELSE actual_kg - sack_kg - CAST(round(max(0, actual_kg - sack_kg) * quality_pct / 100, 9) AS INTEGER)
    END
  ) AS payable_amount
  FROM weights
)
SELECT id AS harvest_id, round(payable_amount, 2) AS payable_amount
FROM priced
WHERE payable_amount BETWEEN 0 AND 90071992547409.9;

CREATE VIEW harvest_payment_applied AS
WITH cash AS (
  SELECT harvest_id, CAST(round(round(sum(cash_amount), 2) * 100) AS INTEGER) AS cents
  FROM harvest_payments WHERE voided_at IS NULL GROUP BY harvest_id
), debt AS (
  SELECT harvest_id, CAST(round(round(sum(json_extract(line.value, '$.amount')), 2) * 100) AS INTEGER) AS cents
  FROM harvest_payments CROSS JOIN json_each(deductions) AS line
  WHERE voided_at IS NULL GROUP BY harvest_id
)
SELECT cash.harvest_id, cash.cents AS cash_cents, coalesce(debt.cents, 0) AS debt_cents,
  cash.cents + coalesce(debt.cents, 0) AS applied_cents
FROM cash LEFT JOIN debt USING (harvest_id);

CREATE TRIGGER harvests_guard_active_refaction_version
BEFORE UPDATE OF refaction_version ON harvests
WHEN NEW.refaction_version <> OLD.refaction_version
  AND EXISTS (SELECT 1 FROM harvest_payments WHERE harvest_id = OLD.id AND voided_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'HARVEST_PAYMENT_ACTIVE');
END;
