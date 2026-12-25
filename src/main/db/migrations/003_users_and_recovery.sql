CREATE TABLE user_account (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'staff')),
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  recovery_salt TEXT,
  recovery_hash TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL
);

INSERT INTO user_account
  (id, username, display_name, role, password_salt, password_hash, is_active, created_at)
SELECT 'legacy-owner', owner_name, owner_name, 'owner', password_salt, password_hash, 1, created_at
FROM owner_account WHERE id = 1;

DROP TABLE owner_account;
