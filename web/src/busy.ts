// כמה בקשות לשרת באמצע הדרך. הרענון האוטומטי אחרי עדכון מחכה שזה יגיע לאפס,
// כדי ששמירה שנשלחה לא תיחתך באמצע.
let pending = 0, last = 0
export const busy = {
  get count() { return pending },
  /** מתי נשלחה השמירה האחרונה (בקשה שמשנה משהו, לא קריאה) */
  get lastAt() { return last },
  async track<T>(p: Promise<T>, save = true): Promise<T> {
    pending++; if (save) last = Date.now()
    try { return await p } finally { pending-- }
  },
}
