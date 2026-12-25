CREATE TABLE document_edit_audit (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES document(id),
  actor_user_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  edited_at TEXT NOT NULL,
  device_id TEXT NOT NULL
);

CREATE INDEX ix_document_edit_audit_document
  ON document_edit_audit(document_id, edited_at);

CREATE TABLE stock_adjustment (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES item(id),
  lot_id TEXT REFERENCES stock_lot(id),
  movement_id TEXT NOT NULL REFERENCES stock_movement(id),
  adjustment_date TEXT NOT NULL,
  qty_milli INTEGER NOT NULL CHECK (qty_milli != 0),
  reason TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  device_id TEXT NOT NULL
);

CREATE INDEX ix_stock_adjustment_item_date
  ON stock_adjustment(item_id, adjustment_date);
