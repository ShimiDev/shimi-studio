// רענון אוטומטי אחרי עדכון מערכת.
// כל בנייה מקבלת מזהה (__BUILD_ID__) שנכתב גם לקובץ /version.json.
// הדף בודק מדי פעם אם המזהה בשרת השתנה, ואם כן מתרענן לבד, אבל רק ברגע בטוח:
// אין חלון או טופס פתוח, אין שדה שהוקלד בו ולא נשמר, אין שמירה באמצע הדרך, ולא נגעו במסך בחצי הדקה האחרונה.
// עד אז מופיע פס קטן עם "לרענן עכשיו". השעון והאולפן נשמרים בשרת, כך שרענון לא עוצר אותם.
import { useEffect, useState } from 'react'
import { busy } from '../busy'

const CHECK_EVERY = 2 * 60_000
const IDLE_MS = 30_000
// הקלידו בשדה ועוד לא שמרו (שום בקשה לא נשלחה מאז): מחכים, אבל לא לנצח
const DRAFT_MS = 10 * 60_000
const MARK = 'reloaded-for'

async function serverBuild(): Promise<string | null> {
  try {
    const r = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!r.ok) return null
    return ((await r.json()) as { id?: string }).id ?? null
  } catch { return null }
}

/** האם אפשר לרענן בלי לאבד משהו שהמשתמש באמצע לעשות */
function safeNow(lastTouch: number, lastInput: number): boolean {
  if (busy.count > 0) return false
  if (lastInput > busy.lastAt && Date.now() - lastInput < DRAFT_MS) return false
  if (document.querySelector('.modal-back, .qn, [role="dialog"]')) return false
  // כשהדף ברקע אף אחד לא עובד עליו כרגע. אחרת מחכים לשקט
  return document.hidden || Date.now() - lastTouch > IDLE_MS
}

// הקלדה אחרונה בשדה כלשהו בדף (נמדד מהרגע שהדף נטען)
let lastInput = 0
if (typeof window !== 'undefined') {
  const t = () => { lastInput = Date.now() }
  addEventListener('input', t, true); addEventListener('change', t, true)
}

function reload(id: string) {
  try { sessionStorage.setItem(MARK, id) } catch { /* */ }
  location.reload()
}

export function AutoUpdate() {
  const [next, setNext] = useState<string | null>(null)

  // בדיקה אם עלתה גרסה חדשה: כל שתי דקות וגם כשחוזרים לחלון
  useEffect(() => {
    if (__BUILD_ID__ === 'dev') return
    let live = true
    const check = async () => {
      const id = await serverBuild()
      if (live && id && id !== __BUILD_ID__) setNext(id)
    }
    const onShow = () => { if (!document.hidden) check() }
    const i = setInterval(check, CHECK_EVERY)
    addEventListener('focus', check)
    document.addEventListener('visibilitychange', onShow)
    check()
    return () => { live = false; clearInterval(i); removeEventListener('focus', check); document.removeEventListener('visibilitychange', onShow) }
  }, [])

  // קטע קוד שנטען מאוחר נעלם אחרי עדכון: מרעננים מיד כדי לקבל את הגרסה החדשה
  useEffect(() => {
    const on = (e: Event) => {
      const m = `chunk:${__BUILD_ID__}`
      try { if (sessionStorage.getItem(MARK) === m) return } catch { /* */ }
      e.preventDefault(); reload(m)
    }
    addEventListener('vite:preloadError', on)
    return () => removeEventListener('vite:preloadError', on)
  }, [])

  // יש גרסה חדשה: מחכים לרגע בטוח ומרעננים
  useEffect(() => {
    if (!next) return
    // אם כבר רעננו בשביל הגרסה הזאת והיא עדיין לא הגיעה (מטמון בדרך), לא נכנסים ללולאה. נשאר הפס
    try { if (sessionStorage.getItem(MARK) === next) return } catch { /* */ }
    let lastTouch = Date.now()
    const touch = () => { lastTouch = Date.now() }
    const evs = ['pointerdown', 'keydown', 'input', 'wheel'] as const
    evs.forEach(e => addEventListener(e, touch, true))
    const i = setInterval(() => { if (safeNow(lastTouch, lastInput)) reload(next) }, 3000)
    return () => { clearInterval(i); evs.forEach(e => removeEventListener(e, touch, true)) }
  }, [next])

  if (!next) return null
  return (
    <div className="update-bar no-print" role="status">
      <span>יש גרסה חדשה של המערכת. היא תיטען לבד כשתסיים את מה שאתה עושה.</span>
      <button className="btn small" type="button" onClick={() => reload(next)}>לרענן עכשיו</button>
    </div>
  )
}
