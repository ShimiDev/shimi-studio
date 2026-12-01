-- כספים וסאמיט: מסמכים (הצעות מחיר, דרישות תשלום, קבלות) מסונכרנים עם סאמיט,
-- קבצי הוצאות, משיכות שכר. תוספות בלבד: שום נתון קיים לא משתנה.

-- הלקוח בסאמיט
ALTER TABLE clients ADD COLUMN sumit_customer_id INTEGER;
CREATE UNIQUE INDEX idx_clients_sumit ON clients(sumit_customer_id) WHERE sumit_customer_id IS NOT NULL;

-- לקוחות שנמשכו מסאמיט וממתינים להתאמה (חיבור ללקוח קיים / לקוח חדש / דילוג)
CREATE TABLE sumit_customers (
  sumit_id        INTEGER PRIMARY KEY,
  name            TEXT,
  phone           TEXT,
  email           TEXT,
  company_number  TEXT,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','linked','created','skipped')),
  client_id       TEXT REFERENCES clients(id) ON DELETE SET NULL,
  fetched_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- מסמך מסאמיט. סכום באגורות, תמיד חיובי; הכיוון נקבע לפי sumit_type
CREATE TABLE documents (
  id                 TEXT PRIMARY KEY,
  sumit_id           INTEGER UNIQUE,          -- DocumentID בסאמיט
  sumit_type         INTEGER NOT NULL,        -- 2 קבלה, 1 חשבונית מס קבלה, 12 הצעת מחיר, 13 דרישת תשלום, 7/6 קבלת זיכוי...
  number             INTEGER,                 -- המספר המודפס
  sumit_customer_id  INTEGER,
  customer_name      TEXT,
  client_id          TEXT REFERENCES clients(id) ON DELETE SET NULL,
  project_id         TEXT REFERENCES projects(id) ON DELETE SET NULL,
  doc_date           TEXT NOT NULL,           -- YYYY-MM-DD
  due_date           TEXT,
  amount             INTEGER NOT NULL DEFAULT 0,
  description        TEXT,
  method             TEXT,                    -- אמצעי תשלום בקבלה שהופקה מהמערכת
  is_draft           INTEGER NOT NULL DEFAULT 0,
  is_closed          INTEGER NOT NULL DEFAULT 0, -- לפי סאמיט (דרישת תשלום שנסגרה)
  closed_at          TEXT,                    -- נסגר אצלנו (קבלה הופקה מתוכה, או סגירה ידנית)
  cancelled_at       TEXT,                    -- בוטל במסמך ביטול
  request_id         TEXT REFERENCES documents(id) ON DELETE SET NULL, -- קבלה: איזו דרישה היא סגרה
  cancel_of          TEXT REFERENCES documents(id) ON DELETE SET NULL, -- מסמך ביטול: מה הוא ביטל
  payment_id         TEXT,                    -- תשלום ישן שהקבלה הופקה עליו
  download_url       TEXT,
  payment_url        TEXT,
  source             TEXT NOT NULL DEFAULT 'sumit' CHECK (source IN ('system','sumit')),
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  synced_at          TEXT
);
CREATE INDEX idx_docs_date ON documents(doc_date);
CREATE INDEX idx_docs_client ON documents(client_id, doc_date);
CREATE INDEX idx_docs_project ON documents(project_id);
CREATE INDEX idx_docs_customer ON documents(sumit_customer_id);

CREATE TABLE document_lines (
  id           TEXT PRIMARY KEY,
  document_id  TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  description  TEXT NOT NULL,
  quantity     REAL NOT NULL DEFAULT 1,
  unit_price   INTEGER NOT NULL,
  sort         INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_doc_lines ON document_lines(document_id, sort);

-- הוצאות: שיוך לפרויקט וקובץ חשבונית
ALTER TABLE expenses ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
ALTER TABLE expenses ADD COLUMN file_name TEXT;
CREATE TABLE expense_files (
  expense_id  TEXT PRIMARY KEY REFERENCES expenses(id) ON DELETE CASCADE,
  mime        TEXT NOT NULL,
  data        BLOB NOT NULL
);

-- משיכות שכר של שימי: לא יורדות מהרווח, כן יורדות מהיתרה בחשבון העסק
CREATE TABLE owner_draws (
  id          TEXT PRIMARY KEY,
  amount      INTEGER NOT NULL CHECK (amount > 0),
  drawn_at    TEXT NOT NULL,                 -- YYYY-MM-DD
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_draws_date ON owner_draws(drawn_at);

-- תשלומים ישנים שנרשמו ידנית: הופקה עליהם קבלה, או סומנו כמטופלים
ALTER TABLE payments ADD COLUMN document_id TEXT;
ALTER TABLE payments ADD COLUMN handled_at TEXT;
