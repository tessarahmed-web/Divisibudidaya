ALTER TABLE harvests ADD COLUMN receipt_number TEXT NOT NULL DEFAULT '' CHECK (length(receipt_number) <= 120);
ALTER TABLE harvests ADD COLUMN receipt_photo_key TEXT;
CREATE UNIQUE INDEX harvests_receipt_photo_idx ON harvests(receipt_photo_key) WHERE receipt_photo_key IS NOT NULL;

CREATE TRIGGER harvests_require_receipt_on_insert
BEFORE INSERT ON harvests
WHEN (NEW.receipt_photo_key IS NULL AND (trim(NEW.receipt_number) <> '' OR NEW.actual_kg IS NOT NULL))
  OR (NEW.receipt_photo_key IS NOT NULL AND trim(NEW.receipt_number) = '')
BEGIN
  SELECT RAISE(ABORT, 'HARVEST_RECEIPT_REQUIRED');
END;

CREATE TRIGGER harvests_require_receipt_on_update
BEFORE UPDATE OF actual_kg, receipt_number, receipt_photo_key ON harvests
WHEN (NEW.receipt_photo_key IS NULL AND (
    trim(NEW.receipt_number) <> ''
    OR (OLD.actual_kg IS NULL AND NEW.actual_kg IS NOT NULL)
  )) OR (NEW.receipt_photo_key IS NOT NULL AND trim(NEW.receipt_number) = '')
BEGIN
  SELECT RAISE(ABORT, 'HARVEST_RECEIPT_REQUIRED');
END;
