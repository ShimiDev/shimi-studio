-- סוגי לקוח: רשימה שהמשתמש יכול להרחיב (אמן, מקהלה, קריינות, פודקאסט, ועוד).
-- העמודה הישנה clients.kind נשארת לתאימות; type_id היא מה שמוצג מעכשיו.
CREATE TABLE client_types (
  id           TEXT PRIMARY KEY,
  label        TEXT NOT NULL,
  is_group     INTEGER NOT NULL DEFAULT 0 CHECK (is_group IN (0,1)),  -- ברירת מחדל ל"הרכב" כשבוחרים את הסוג
  sort         INTEGER NOT NULL DEFAULT 0,
  archived_at  TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO client_types (id, label, is_group, sort) VALUES
  ('artist', 'אמן', 0, 10),
  ('choir', 'מקהלה', 1, 20),
  ('narration', 'קריינות', 0, 30),
  ('podcast', 'פודקאסט', 0, 40);
-- סוגים ישנים נשמרים רק אם יש לקוח שמשתמש בהם
INSERT INTO client_types (id, label, is_group, sort)
  SELECT 'band', 'להקה', 1, 50 WHERE EXISTS (SELECT 1 FROM clients WHERE kind = 'band');
INSERT INTO client_types (id, label, is_group, sort)
  SELECT 'other', 'אחר', 0, 60 WHERE EXISTS (SELECT 1 FROM clients WHERE kind = 'other');

ALTER TABLE clients ADD COLUMN type_id TEXT REFERENCES client_types(id) ON DELETE SET NULL;
UPDATE clients SET type_id = kind WHERE kind IN (SELECT id FROM client_types);
