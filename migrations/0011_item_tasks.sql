-- משימות בכל פריט (רצועה): למשל "הקלטה" ו"עריכה". פריט הושלם כשכל המשימות שלו סומנו,
-- וההתקדמות של הפרויקט = משימות שבוצעו מתוך כל המשימות.
CREATE TABLE track_tasks (
  id          TEXT PRIMARY KEY,
  track_id    TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  done_at     TEXT,
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_track_tasks ON track_tasks(track_id, sort);

-- לפריטים שכבר קיימים: הקלטה ועריכה, מסומנות לפי המצב שהיה להם
INSERT INTO track_tasks (id, track_id, title, done_at, sort)
  SELECT lower(hex(randomblob(16))), id, 'הקלטה', CASE WHEN status != 'todo' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') END, 1 FROM tracks;
INSERT INTO track_tasks (id, track_id, title, done_at, sort)
  SELECT lower(hex(randomblob(16))), id, 'עריכה', CASE WHEN status = 'done' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') END, 2 FROM tracks;
