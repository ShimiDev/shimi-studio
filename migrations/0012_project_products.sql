-- מוצרים בפרויקט: מה נכלל בפרויקט מעבר לשעות (מאסטרינג, חבילת מיקס, ימי הקלטה...).
-- מחיר וכמות נשמרים בפרויקט עצמו (אפשר לשנות בלי לגעת במחירון). charge_id = כבר חויב
CREATE TABLE project_products (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  product_id  TEXT REFERENCES products(id) ON DELETE SET NULL,
  name        TEXT NOT NULL,
  unit        TEXT NOT NULL DEFAULT 'unit' CHECK (unit IN ('hour','song','project','day','unit')),
  quantity    REAL NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price  INTEGER NOT NULL CHECK (unit_price >= 0),   -- באגורות
  notes       TEXT,
  sort        INTEGER NOT NULL DEFAULT 0,
  charge_id   TEXT REFERENCES charges(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_pp_project ON project_products(project_id, sort);

-- איך שימי תמחר את הפרויקט בסגירה (שעות אמיתיות מול מה שחויב), כדי לראות את זה גם אחר כך
ALTER TABLE charges ADD COLUMN billed_seconds INTEGER;   -- שעות אחרי עיגול, כפי שהוצגו ללקוח
ALTER TABLE charges ADD COLUMN real_seconds INTEGER;     -- השעות האמיתיות מאחורי החיוב (פנימי)
