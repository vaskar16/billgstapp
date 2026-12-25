CREATE TABLE business (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  gstin TEXT,
  state_code TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  is_composition INTEGER NOT NULL DEFAULT 0,
  fy_start_month INTEGER NOT NULL DEFAULT 4,
  profile_key TEXT NOT NULL,
  attrs TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE TABLE setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE custom_field_def (
  id TEXT PRIMARY KEY,
  entity TEXT NOT NULL,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  type TEXT NOT NULL,
  options TEXT,
  required INTEGER NOT NULL DEFAULT 0,
  show_in_grid INTEGER NOT NULL DEFAULT 0,
  show_in_print INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL,
  UNIQUE(entity, key)
);

CREATE TABLE party (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('customer', 'supplier', 'both')),
  name TEXT NOT NULL,
  gstin TEXT,
  state_code TEXT,
  phone TEXT,
  address TEXT,
  credit_limit_paise INTEGER NOT NULL DEFAULT 0,
  credit_days INTEGER NOT NULL DEFAULT 0,
  opening_balance_paise INTEGER NOT NULL DEFAULT 0,
  attrs TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE TABLE category (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES category(id),
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE TABLE tax_rate (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  rate_bp INTEGER NOT NULL CHECK (rate_bp >= 0),
  cess_bp INTEGER NOT NULL DEFAULT 0 CHECK (cess_bp >= 0),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE TABLE item (
  id TEXT PRIMARY KEY,
  sku TEXT,
  barcode TEXT,
  name TEXT NOT NULL,
  category_id TEXT REFERENCES category(id),
  hsn TEXT,
  tax_rate_id TEXT REFERENCES tax_rate(id),
  base_unit TEXT NOT NULL,
  tracking_mode TEXT NOT NULL DEFAULT 'none' CHECK (tracking_mode IN ('none', 'batch', 'serial', 'weight')),
  pricing_model TEXT NOT NULL DEFAULT 'standard' CHECK (pricing_model IN ('standard', 'weight_based')),
  mrp_paise INTEGER,
  sale_price_paise INTEGER,
  purchase_price_paise INTEGER,
  min_stock_milli INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  attrs TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE TABLE item_unit (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES item(id),
  unit TEXT NOT NULL,
  factor_milli INTEGER NOT NULL CHECK (factor_milli > 0),
  is_default_sale INTEGER NOT NULL DEFAULT 0,
  is_default_purchase INTEGER NOT NULL DEFAULT 0,
  barcode TEXT,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL,
  UNIQUE(item_id, unit)
);

CREATE TABLE stock_lot (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES item(id),
  lot_no TEXT,
  serial_no TEXT,
  mfg_date TEXT,
  expiry_date TEXT,
  mrp_paise INTEGER,
  purchase_price_paise INTEGER,
  net_weight_mg INTEGER,
  purity TEXT,
  attrs TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE TABLE stock_movement (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES item(id),
  lot_id TEXT REFERENCES stock_lot(id),
  qty_milli INTEGER NOT NULL,
  movement_type TEXT NOT NULL,
  doc_id TEXT,
  doc_line_id TEXT,
  moved_at TEXT NOT NULL,
  note TEXT,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);
CREATE INDEX ix_stock_item ON stock_movement(item_id, lot_id);

CREATE TABLE doc_series (
  id TEXT PRIMARY KEY,
  doc_type TEXT NOT NULL,
  prefix TEXT NOT NULL,
  fy TEXT NOT NULL,
  next_no INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL,
  UNIQUE(doc_type, prefix, fy)
);

CREATE TABLE document (
  id TEXT PRIMARY KEY,
  doc_type TEXT NOT NULL,
  series_id TEXT REFERENCES doc_series(id),
  doc_no TEXT NOT NULL,
  doc_date TEXT NOT NULL,
  party_id TEXT REFERENCES party(id),
  place_of_supply TEXT,
  is_igst INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'final', 'cancelled')),
  subtotal_paise INTEGER NOT NULL DEFAULT 0,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  taxable_paise INTEGER NOT NULL DEFAULT 0,
  cgst_paise INTEGER NOT NULL DEFAULT 0,
  sgst_paise INTEGER NOT NULL DEFAULT 0,
  igst_paise INTEGER NOT NULL DEFAULT 0,
  cess_paise INTEGER NOT NULL DEFAULT 0,
  round_off_paise INTEGER NOT NULL DEFAULT 0,
  grand_total_paise INTEGER NOT NULL,
  ref_doc_id TEXT REFERENCES document(id),
  notes TEXT,
  attrs TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL,
  UNIQUE(doc_type, doc_no)
);

CREATE TABLE document_line (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES document(id),
  line_no INTEGER NOT NULL,
  item_id TEXT REFERENCES item(id),
  lot_id TEXT REFERENCES stock_lot(id),
  description TEXT,
  hsn TEXT,
  qty_milli INTEGER NOT NULL,
  unit TEXT NOT NULL,
  unit_factor_milli INTEGER NOT NULL DEFAULT 1000,
  free_qty_milli INTEGER NOT NULL DEFAULT 0,
  rate_paise INTEGER NOT NULL DEFAULT 0,
  discount_bp INTEGER NOT NULL DEFAULT 0,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  taxable_paise INTEGER NOT NULL,
  tax_rate_bp INTEGER NOT NULL,
  cgst_paise INTEGER NOT NULL DEFAULT 0,
  sgst_paise INTEGER NOT NULL DEFAULT 0,
  igst_paise INTEGER NOT NULL DEFAULT 0,
  cess_paise INTEGER NOT NULL DEFAULT 0,
  line_total_paise INTEGER NOT NULL,
  calc TEXT NOT NULL DEFAULT '{}',
  attrs TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL,
  UNIQUE(document_id, line_no)
);

CREATE TABLE payment (
  id TEXT PRIMARY KEY,
  party_id TEXT REFERENCES party(id),
  document_id TEXT REFERENCES document(id),
  mode TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  paid_at TEXT NOT NULL,
  ref_no TEXT,
  attrs TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL
);

CREATE TABLE metal_rate (
  id TEXT PRIMARY KEY,
  rate_date TEXT NOT NULL,
  metal TEXT NOT NULL,
  purity TEXT NOT NULL,
  rate_per_g_paise INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  device_id TEXT NOT NULL,
  UNIQUE(rate_date, metal, purity)
);

CREATE TABLE change_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  op TEXT NOT NULL,
  created_at TEXT NOT NULL,
  synced_at TEXT
);
