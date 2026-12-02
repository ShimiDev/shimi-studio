-- חיבור המסמכים בסאמיט ליתרה לגבייה:
-- קבלה = תשלום (נוצר לבד, from_document = 1). דרישת תשלום = חיוב (מקושר דרך document_id).
ALTER TABLE charges ADD COLUMN document_id TEXT;
ALTER TABLE charges ADD COLUMN from_document INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN from_document INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_charges_doc ON charges(document_id);
CREATE INDEX idx_payments_doc ON payments(document_id);
