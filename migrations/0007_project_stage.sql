-- מצב פרויקט: לא החל / בעבודה / סגור. status הישן (active/done) נשאר ומתעדכן יחד איתו,
-- כך שכל מקום שבודק status = 'active' ממשיך לעבוד (פרויקט שלא החל עדיין "פתוח").
ALTER TABLE projects ADD COLUMN stage TEXT NOT NULL DEFAULT 'not_started' CHECK (stage IN ('not_started','in_progress','closed'));
ALTER TABLE projects ADD COLUMN closed_at TEXT;
ALTER TABLE projects ADD COLUMN notes TEXT;

UPDATE projects SET stage = 'closed', closed_at = COALESCE(
  (SELECT MAX(COALESCE(ended_at, started_at)) FROM time_entries WHERE project_id = projects.id), created_at)
  WHERE status = 'done';
UPDATE projects SET stage = 'in_progress'
  WHERE status = 'active' AND EXISTS (SELECT 1 FROM time_entries WHERE project_id = projects.id);

-- הסשן הראשון בפרויקט מעביר אותו אוטומטית מ"לא החל" ל"בעבודה"
CREATE TRIGGER project_started_on_insert AFTER INSERT ON time_entries
WHEN NEW.project_id IS NOT NULL
BEGIN
  UPDATE projects SET stage = 'in_progress' WHERE id = NEW.project_id AND stage = 'not_started';
END;
CREATE TRIGGER project_started_on_move AFTER UPDATE OF project_id ON time_entries
WHEN NEW.project_id IS NOT NULL
BEGIN
  UPDATE projects SET stage = 'in_progress' WHERE id = NEW.project_id AND stage = 'not_started';
END;

CREATE INDEX IF NOT EXISTS idx_time_project ON time_entries(project_id);
CREATE INDEX IF NOT EXISTS idx_appt_project ON appointments(project_id, starts_at);
