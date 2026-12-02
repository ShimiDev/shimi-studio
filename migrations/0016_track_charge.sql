-- שירים שחויבו (בפרויקט לפי שיר), כדי שחיוב שני לא יספור אותם שוב
ALTER TABLE tracks ADD COLUMN charge_id TEXT;
