-- הוצאות שיובאו מסאמיט (חשבוניות וקבלות של ספקים). sumit_id מונע כפילות בייבוא חוזר
ALTER TABLE expenses ADD COLUMN sumit_id INTEGER;
CREATE UNIQUE INDEX idx_expenses_sumit ON expenses(sumit_id) WHERE sumit_id IS NOT NULL;
