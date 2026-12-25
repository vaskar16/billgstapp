CREATE TABLE owner_account (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  owner_name TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
