-- רצועות ואנשי קשר: פרויקט מרובה רצועות, לכל רצועה אמן (או כמה) שמקליט אותה.
-- אנשי קשר הם רשימה אחת לכל המערכת, כך שזמרת שחוזרת בפרויקט אחר נבחרת בהקלדה.
CREATE TABLE contacts (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  phone       TEXT,
  email       TEXT,
  role        TEXT,                -- תפקיד ברירת מחדל: זמרת, נגן, מפיק...
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  archived_at TEXT
);
CREATE INDEX idx_contacts_name ON contacts(archived_at, name);

-- אנשי קשר של פרויקט (גם מי שאין לו רצועה: מפיק, מנהל)
CREATE TABLE project_contacts (
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  contact_id  TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  role        TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (project_id, contact_id)
);
CREATE INDEX idx_pc_contact ON project_contacts(contact_id);

-- רצועות הפרויקט
CREATE TABLE tracks (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  sort        INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','recorded','editing','done')),
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_tracks_project ON tracks(project_id, sort);

-- האמנים של כל רצועה
CREATE TABLE track_contacts (
  track_id    TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  contact_id  TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  role        TEXT,
  PRIMARY KEY (track_id, contact_id)
);
CREATE INDEX idx_tc_contact ON track_contacts(contact_id);

-- תור על רצועה, ומי מוזמן אליו (מקבל זימון ליומן)
ALTER TABLE appointments ADD COLUMN track_id TEXT REFERENCES tracks(id) ON DELETE SET NULL;
CREATE TABLE appointment_contacts (
  appointment_id  TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  contact_id      TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  invite_sent_at  TEXT,
  invite_email    TEXT,
  PRIMARY KEY (appointment_id, contact_id)
);
CREATE INDEX idx_ac_contact ON appointment_contacts(contact_id);

-- סשן על רצועה: שעות לכל רצועה
ALTER TABLE time_entries ADD COLUMN track_id TEXT REFERENCES tracks(id) ON DELETE SET NULL;
