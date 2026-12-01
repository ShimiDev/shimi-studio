-- כותרת לכל סשן (הקלטה, עריכה, מיקס): "ווקאל לשיר 3", "עריכת פרק 12". אפשר לשנות בכל זמן
ALTER TABLE time_entries ADD COLUMN title TEXT;

-- הערה שנכתבה תוך כדי סשן: באיזו שנייה של הסשן היא נשמרה (בלי זמני השהיה), כדי לחזור בדיוק לרגע בהקלטה
ALTER TABLE notes ADD COLUMN at_seconds INTEGER;
