-- לוגו ללקוח: מוצג מאחורי הדמות. נשמר בטבלה נפרדת כדי שרשימת הלקוחות לא תמשוך את התמונות עצמן.
-- logo_at בטבלת הלקוחות = מתי הלוגו עודכן (גם מפתח למטמון בדפדפן). ריק = אין לוגו.
ALTER TABLE clients ADD COLUMN logo_at TEXT;

CREATE TABLE client_logos (
  client_id  TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
  mime       TEXT NOT NULL CHECK (mime IN ('image/png','image/webp','image/jpeg')),
  data       TEXT NOT NULL             -- base64, אחרי הקטנה בדפדפן (עד 256 פיקסלים)
);
