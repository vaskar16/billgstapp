ALTER TABLE payment
  ADD COLUMN direction TEXT NOT NULL DEFAULT 'receipt'
  CHECK (direction IN ('receipt', 'payment'));

UPDATE payment
SET direction = 'payment'
WHERE document_id IN (
  SELECT id FROM document WHERE doc_type = 'purchase'
);

ALTER TABLE payment ADD COLUMN voucher_no TEXT;
ALTER TABLE payment ADD COLUMN notes TEXT;
CREATE UNIQUE INDEX ux_payment_voucher_no
  ON payment(voucher_no) WHERE voucher_no IS NOT NULL;

ALTER TABLE document_line
  ADD COLUMN source_line_id TEXT REFERENCES document_line(id);

CREATE TABLE expense (
  id TEXT PRIMARY KEY,
  voucher_no TEXT NOT NULL UNIQUE,
  expense_date TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  mode TEXT NOT NULL CHECK (mode IN ('cash', 'upi', 'card', 'bank', 'cheque')),
  notes TEXT,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE INDEX ix_expense_date ON expense(expense_date, deleted_at);
