CREATE TABLE jewellery_item (
  item_id TEXT PRIMARY KEY REFERENCES item(id),
  metal TEXT NOT NULL CHECK (metal IN ('gold', 'silver')),
  gross_weight_mg INTEGER NOT NULL CHECK (gross_weight_mg > 0),
  net_weight_mg INTEGER NOT NULL CHECK (net_weight_mg > 0 AND net_weight_mg <= gross_weight_mg),
  purity TEXT NOT NULL,
  huid TEXT,
  making_type TEXT NOT NULL CHECK (making_type IN ('per_gram', 'percent', 'fixed')),
  making_value INTEGER NOT NULL CHECK (making_value >= 0),
  wastage_bp INTEGER NOT NULL DEFAULT 0 CHECK (wastage_bp BETWEEN 0 AND 10000),
  stone_charges_paise INTEGER NOT NULL DEFAULT 0 CHECK (stone_charges_paise >= 0),
  updated_at TEXT NOT NULL,
  device_id TEXT NOT NULL
);
