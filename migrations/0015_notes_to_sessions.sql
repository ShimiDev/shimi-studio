-- הערות ישנות שנכתבו בזמן שרץ סשן של אותו לקוח, אבל נשמרו בלי לסמן את הסשן
-- (למשל מכרטיס הלקוח): משייכים אותן לסשן שבו נכתבו, כדי שיוצגו איתו.
-- רק סשנים מהשעון (לא סשן שהוזן ידנית אחר כך), ורק כשזמן הכתיבה בתוך הסשן.
UPDATE notes SET time_entry_id = (
  SELECT t.id FROM time_entries t
  WHERE t.client_id = notes.client_id AND t.source = 'clock'
    AND t.started_at <= notes.created_at AND (t.ended_at IS NULL OR t.ended_at >= notes.created_at)
  ORDER BY t.started_at DESC LIMIT 1)
WHERE time_entry_id IS NULL AND client_id IS NOT NULL;

-- באיזו דקה של הסשן נכתבה (בערך: בלי השהיות שהיו לפני ההערה)
UPDATE notes SET at_seconds = (
  SELECT MAX(0, CAST(ROUND((julianday(notes.created_at) - julianday(t.started_at)) * 86400) AS INTEGER))
  FROM time_entries t WHERE t.id = notes.time_entry_id AND (t.ended_at IS NULL OR t.ended_at >= notes.created_at))
WHERE at_seconds IS NULL AND time_entry_id IS NOT NULL;
