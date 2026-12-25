CREATE TABLE old_gold_exchange (
  id TEXT PRIMARY KEY,
  voucher_no TEXT NOT NULL UNIQUE,
  document_id TEXT NOT NULL UNIQUE REFERENCES document(id),
  party_id TEXT NOT NULL REFERENCES party(id),
  exchange_date TEXT NOT NULL,
  metal TEXT NOT NULL CHECK (metal IN ('gold', 'silver')),
  gross_weight_mg INTEGER NOT NULL CHECK (gross_weight_mg > 0),
  net_weight_mg INTEGER NOT NULL CHECK (net_weight_mg > 0 AND net_weight_mg <= gross_weight_mg),
  purity TEXT NOT NULL,
  huid TEXT,
  rate_per_g_paise INTEGER NOT NULL CHECK (rate_per_g_paise > 0),
  deduction_paise INTEGER NOT NULL DEFAULT 0 CHECK (deduction_paise >= 0),
  credit_paise INTEGER NOT NULL CHECK (credit_paise > 0),
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE INDEX ix_old_gold_party_date ON old_gold_exchange(party_id, exchange_date, deleted_at);

CREATE TABLE custom_order (
  id TEXT PRIMARY KEY,
  order_no TEXT NOT NULL UNIQUE,
  party_id TEXT NOT NULL REFERENCES party(id),
  created_date TEXT NOT NULL,
  promised_date TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES item(id),
  description TEXT NOT NULL,
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  rate_paise INTEGER NOT NULL CHECK (rate_paise >= 0),
  estimated_total_paise INTEGER NOT NULL CHECK (estimated_total_paise > 0),
  status TEXT NOT NULL DEFAULT 'placed' CHECK (status IN ('placed', 'fulfilled', 'cancelled')),
  fulfilled_document_id TEXT REFERENCES document(id),
  notes TEXT,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE INDEX ix_custom_order_status_date ON custom_order(status, promised_date, deleted_at);

CREATE TABLE custom_order_reservation (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES custom_order(id),
  item_id TEXT NOT NULL REFERENCES item(id),
  lot_id TEXT REFERENCES stock_lot(id),
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE INDEX ix_custom_order_reservation_lot
  ON custom_order_reservation(item_id, lot_id, deleted_at);

ALTER TABLE payment ADD COLUMN order_id TEXT REFERENCES custom_order(id);
CREATE INDEX ix_payment_order ON payment(order_id, deleted_at);

CREATE TABLE repair_job (
  id TEXT PRIMARY KEY,
  ticket_no TEXT NOT NULL UNIQUE,
  party_id TEXT NOT NULL REFERENCES party(id),
  received_date TEXT NOT NULL,
  promised_date TEXT NOT NULL,
  description TEXT NOT NULL,
  metal TEXT NOT NULL CHECK (metal IN ('gold', 'silver')),
  weight_in_mg INTEGER NOT NULL CHECK (weight_in_mg > 0),
  weight_out_mg INTEGER CHECK (weight_out_mg > 0),
  purity TEXT NOT NULL,
  karigar TEXT,
  status TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'with_karigar', 'ready', 'delivered')),
  charge_paise INTEGER NOT NULL DEFAULT 0 CHECK (charge_paise >= 0),
  notes TEXT,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE INDEX ix_repair_job_status_due ON repair_job(status, promised_date, deleted_at);

CREATE TABLE repair_payment (
  id TEXT PRIMARY KEY,
  ticket_no TEXT NOT NULL UNIQUE,
  repair_id TEXT NOT NULL REFERENCES repair_job(id),
  paid_date TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  mode TEXT NOT NULL CHECK (mode IN ('cash', 'upi', 'card', 'bank', 'cheque')),
  notes TEXT,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE INDEX ix_repair_payment_repair ON repair_payment(repair_id, deleted_at);
