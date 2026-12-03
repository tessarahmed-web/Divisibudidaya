CREATE TABLE harvest_payments (
  id TEXT PRIMARY KEY NOT NULL,
  harvest_id TEXT NOT NULL REFERENCES harvests(id) ON DELETE RESTRICT,
  farmer_id TEXT NOT NULL REFERENCES farmers(id) ON DELETE RESTRICT,
  date TEXT NOT NULL CHECK (date(date, '+0 days') IS date AND date >= '0001-01-01'),
  cash_amount REAL NOT NULL,
  deductions TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL CHECK (typeof(created_at) = 'integer' AND created_at >= 0),
  voided_at INTEGER,
  void_reason TEXT NOT NULL DEFAULT '',
  CHECK (
    (voided_at IS NULL AND void_reason = '')
    OR (typeof(voided_at) = 'integer' AND voided_at >= created_at AND length(trim(void_reason)) > 0)
  )
);
CREATE INDEX harvest_payments_harvest_idx ON harvest_payments(harvest_id, voided_at);
CREATE INDEX harvest_payments_farmer_idx ON harvest_payments(farmer_id);

CREATE VIEW harvest_payable AS
WITH priced_harvests AS (
  SELECT id,
    max(
      0,
      actual_kg
        - actual_kg * (max(0, hampa_pct - 6) + max(0, water_pct - 26) + cvl_pct + green_pct) / 100
        - sack_count * 1.5
    ) * price_per_kg AS payable_amount
  FROM harvests
  WHERE actual_kg IS NOT NULL
    AND hampa_pct IS NOT NULL
    AND water_pct IS NOT NULL
    AND cvl_pct IS NOT NULL
    AND green_pct IS NOT NULL
    AND sack_count IS NOT NULL
    AND price_per_kg IS NOT NULL
)
SELECT id AS harvest_id, round(payable_amount, 2) AS payable_amount
FROM priced_harvests
WHERE payable_amount BETWEEN 0 AND 90071992547409.9;

CREATE VIEW harvest_loan_deductions AS
SELECT json_extract(line.value, '$.loanId') AS loan_id,
  round(sum(json_extract(line.value, '$.amount')), 2) AS settled_amount
FROM harvest_payments AS payment
CROSS JOIN json_each(payment.deductions) AS line
WHERE payment.voided_at IS NULL
GROUP BY loan_id;

-- SQLite validates and inserts each payment within a single write statement.
CREATE TRIGGER harvest_payments_validate_insert
BEFORE INSERT ON harvest_payments
BEGIN
  SELECT RAISE(ABORT, 'PAYMENT_ID_EXISTS')
  WHERE EXISTS (SELECT 1 FROM harvest_payments WHERE id = NEW.id);

  SELECT RAISE(ABORT, 'PAYMENT_INVALID_VOID')
  WHERE NEW.voided_at IS NOT NULL OR NEW.void_reason <> '';

  SELECT RAISE(ABORT, 'PAYMENT_INVALID_AMOUNT')
  WHERE NEW.cash_amount IS NULL
    OR typeof(NEW.cash_amount) NOT IN ('real', 'integer')
    OR NEW.cash_amount NOT BETWEEN 0 AND 90071992547409.9
    OR NEW.cash_amount <> round(NEW.cash_amount, 2);

  SELECT RAISE(ABORT, 'PAYMENT_INVALID_DEDUCTIONS')
  WHERE CASE WHEN json_valid(NEW.deductions) THEN json_type(NEW.deductions) <> 'array' ELSE 1 END;

  SELECT RAISE(ABORT, 'PAYMENT_INVALID_DEDUCTIONS')
  WHERE EXISTS (
    SELECT 1
    FROM json_each(NEW.deductions) AS line
    WHERE CASE WHEN line.type <> 'object' THEN 1 ELSE
      coalesce(json_type(line.value, '$.loanId'), '') <> 'text'
      OR length(trim(json_extract(line.value, '$.loanId'))) = 0
      OR coalesce(json_type(line.value, '$.item'), '') <> 'text'
      OR length(trim(json_extract(line.value, '$.item'))) NOT BETWEEN 1 AND 120
      OR coalesce(json_type(line.value, '$.amount'), '') NOT IN ('integer', 'real')
      OR json_extract(line.value, '$.amount') <= 0
      OR json_extract(line.value, '$.amount') > 90071992547409.9
      OR json_extract(line.value, '$.amount') <> round(json_extract(line.value, '$.amount'), 2)
    END
  );

  SELECT RAISE(ABORT, 'PAYMENT_DUPLICATE_LOAN')
  WHERE EXISTS (
    SELECT 1
    FROM json_each(NEW.deductions) AS line
    GROUP BY json_extract(line.value, '$.loanId')
    HAVING count(*) > 1
  );

  SELECT RAISE(ABORT, 'PAYMENT_EMPTY')
  WHERE NEW.cash_amount = 0 AND json_array_length(NEW.deductions) = 0;

  SELECT RAISE(ABORT, 'PAYMENT_HARVEST_INCOMPLETE')
  WHERE NOT EXISTS (SELECT 1 FROM harvest_payable WHERE harvest_id = NEW.harvest_id);

  SELECT RAISE(ABORT, 'PAYMENT_FARMER_MISMATCH')
  WHERE EXISTS (
    SELECT 1 FROM harvest_payments
    WHERE harvest_id = NEW.harvest_id AND voided_at IS NULL AND farmer_id <> NEW.farmer_id
  );

  SELECT RAISE(ABORT, 'PAYMENT_HARVEST_BALANCE')
  WHERE round(
    NEW.cash_amount + coalesce((
      SELECT sum(json_extract(line.value, '$.amount')) FROM json_each(NEW.deductions) AS line
    ), 0), 2
  ) > (
    SELECT round(harvest_payable.payable_amount - coalesce((
      SELECT sum(payment.cash_amount + coalesce((
        SELECT sum(json_extract(line.value, '$.amount')) FROM json_each(payment.deductions) AS line
      ), 0))
      FROM harvest_payments AS payment
      WHERE payment.harvest_id = NEW.harvest_id AND payment.voided_at IS NULL
    ), 0), 2)
    FROM harvest_payable WHERE harvest_id = NEW.harvest_id
  );

  SELECT RAISE(ABORT, 'PAYMENT_LOAN_INELIGIBLE')
  WHERE EXISTS (
    SELECT 1
    FROM json_each(NEW.deductions) AS line
    WHERE NOT EXISTS (
      SELECT 1 FROM loans
      JOIN harvests ON harvests.id = NEW.harvest_id AND loans.plot_id = harvests.plot_id
      WHERE loans.id = json_extract(line.value, '$.loanId')
        AND loans.farmer_id = NEW.farmer_id
        AND loans.payment = 'utang'
    )
  );

  SELECT RAISE(ABORT, 'PAYMENT_LOAN_BALANCE')
  WHERE EXISTS (
    SELECT 1
    FROM json_each(NEW.deductions) AS line
    JOIN loans ON loans.id = json_extract(line.value, '$.loanId')
    LEFT JOIN harvest_loan_deductions AS settled ON settled.loan_id = loans.id
    WHERE json_extract(line.value, '$.amount') > round(
      loans.quantity * loans.unit_price - loans.paid_amount - coalesce(settled.settled_amount, 0), 2
    )
  );
END;

CREATE TRIGGER harvest_payments_void_only
BEFORE UPDATE ON harvest_payments
BEGIN
  SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE')
  WHERE NEW.id IS NOT OLD.id OR NEW.harvest_id IS NOT OLD.harvest_id OR NEW.farmer_id IS NOT OLD.farmer_id
    OR NEW.date IS NOT OLD.date OR NEW.cash_amount IS NOT OLD.cash_amount
    OR NEW.deductions IS NOT OLD.deductions OR NEW.note IS NOT OLD.note OR NEW.created_at IS NOT OLD.created_at;

  SELECT RAISE(ABORT, 'PAYMENT_ALREADY_VOIDED') WHERE OLD.voided_at IS NOT NULL;

  SELECT RAISE(ABORT, 'PAYMENT_INVALID_VOID')
  WHERE NEW.voided_at IS NULL OR typeof(NEW.voided_at) <> 'integer' OR NEW.voided_at < OLD.created_at
    OR NEW.void_reason IS NULL OR length(trim(NEW.void_reason)) = 0;
END;

CREATE TRIGGER harvest_payments_keep_history
BEFORE DELETE ON harvest_payments
BEGIN
  SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE');
END;

CREATE TRIGGER loans_guard_payment_history
BEFORE UPDATE OF id, plot_id, farmer_id, payment, quantity, unit_price, paid_amount ON loans
BEGIN
  SELECT RAISE(ABORT, 'LOAN_PAYMENT_HISTORY')
  WHERE (NEW.id IS NOT OLD.id OR NEW.plot_id IS NOT OLD.plot_id
    OR NEW.farmer_id IS NOT OLD.farmer_id OR NEW.payment IS NOT OLD.payment)
    AND EXISTS (
      SELECT 1 FROM harvest_payments AS payment
      CROSS JOIN json_each(payment.deductions) AS line
      WHERE json_extract(line.value, '$.loanId') = OLD.id
    );

  SELECT RAISE(ABORT, 'LOAN_BALANCE_AFTER_UPDATE')
  WHERE EXISTS (
    SELECT 1 FROM harvest_loan_deductions
    WHERE loan_id = OLD.id
      AND round(NEW.quantity * NEW.unit_price - NEW.paid_amount - settled_amount, 2) < 0
  );
END;

CREATE TRIGGER loans_keep_payment_history
BEFORE DELETE ON loans
WHEN EXISTS (
  SELECT 1 FROM harvest_payments AS payment
  CROSS JOIN json_each(payment.deductions) AS line
  WHERE json_extract(line.value, '$.loanId') = OLD.id
)
BEGIN
  SELECT RAISE(ABORT, 'LOAN_PAYMENT_HISTORY');
END;

CREATE TRIGGER harvests_guard_active_payments
BEFORE UPDATE OF plot_id, actual_kg, price_per_kg, hampa_pct, water_pct, cvl_pct, green_pct, sack_count ON harvests
WHEN (
  NEW.plot_id IS NOT OLD.plot_id OR NEW.actual_kg IS NOT OLD.actual_kg OR NEW.price_per_kg IS NOT OLD.price_per_kg
  OR NEW.hampa_pct IS NOT OLD.hampa_pct OR NEW.water_pct IS NOT OLD.water_pct
  OR NEW.cvl_pct IS NOT OLD.cvl_pct OR NEW.green_pct IS NOT OLD.green_pct OR NEW.sack_count IS NOT OLD.sack_count
) AND EXISTS (
  SELECT 1 FROM harvest_payments WHERE harvest_id = OLD.id AND voided_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'HARVEST_PAYMENT_ACTIVE');
END;

CREATE TRIGGER harvests_keep_payment_history
BEFORE DELETE ON harvests
WHEN EXISTS (SELECT 1 FROM harvest_payments WHERE harvest_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'HARVEST_PAYMENT_HISTORY');
END;
