-- כניסה עם שם משתמש וסיסמה (במקום Cloudflare Access)
-- הסיסמה לא נשמרת אף פעם. נשמר רק גיבוב PBKDF2 עם מלח אקראי
CREATE TABLE auth_users (
  username    TEXT PRIMARY KEY COLLATE NOCASE,
  pass_hash   TEXT NOT NULL,          -- pbkdf2-sha256$<iterations>$<salt b64>$<hash b64>
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- חיבורים פעילים. נשמר רק גיבוב SHA-256 של העוגייה, כך שגם מי שקורא את המסד לא יכול להתחזות
CREATE TABLE auth_sessions (
  token_hash  TEXT PRIMARY KEY,
  username    TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);
CREATE INDEX idx_auth_sessions_exp ON auth_sessions(expires_at);

-- ניסיונות כניסה שנכשלו, להגבלת קצב
CREATE TABLE auth_failures (
  ip  TEXT NOT NULL,
  at  INTEGER NOT NULL                -- מילישניות
);
CREATE INDEX idx_auth_failures ON auth_failures(ip, at);
