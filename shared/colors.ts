// צבעי הדמות של לקוח. משותף לשרת ולדפדפן, כדי שהתצוגה בטופס לקוח חדש תהיה בדיוק מה שיישמר

/** צבעים יציבים מתוך השם, כדי שלכל לקוח חדש תהיה דמות משלו בלי לבחור */
export function colorsFromName(name: string): [string, string] {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  const hue = h % 360
  const hsl = (H: number, s: number, l: number) => {
    s /= 100; l /= 100
    const k = (n: number) => (n + H / 30) % 12
    const a = s * Math.min(l, 1 - l)
    const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))))
    return '#' + [f(0), f(8), f(4)].map(x => x.toString(16).padStart(2, '0')).join('')
  }
  return [hsl(hue, 85, 68), hsl((hue + 70) % 360, 70, 52)]
}

/** צבעים מוכנים לבגדי הדמות: בחירה בלחיצה אחת */
export const CLOTHES_COLORS = [
  '#1f2430', '#f2efe8', '#c9a45c', '#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594',
  '#0090ff', '#3e63dd', '#8e4ec6', '#d6409f', '#ad7f58', '#8b8d98',
]
/** צבעי עזר: נעליים, חגורה, אוזניות */
export const ACCENT_COLORS = ['#1f2430', '#f2efe8', '#c9a45c', '#e5484d', '#ffc53d', '#46a758', '#0090ff', '#8e4ec6', '#d6409f', '#8b8d98']
