// מצב משותף לכל האפליקציה: ניווט, השעון שרץ, הודעות קופצות, ומצב הפרטיות של REC.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, ApiError } from './api'
import { spoken } from './format'
import { entrySeconds } from '../../shared/time'
import { workKind, type RunningClock, type TimeEntry, type WorkKind } from '../../shared/types'

export type Route = { page: 'clients' } | { page: 'client'; clientId: string } | { page: 'project'; projectId: string } | { page: 'control'; clientId?: string } | { page: 'calendar' } | { page: 'money' } | { page: 'settings' }

function parseHash(): Route {
  const [, page, id] = location.hash.split('/')
  if (page === 'control') return { page, clientId: id || undefined }
  if (page === 'client' && id) return { page, clientId: id }
  if (page === 'project' && id) return { page, projectId: id }
  if (page === 'calendar' || page === 'money' || page === 'settings') return { page }
  return { page: 'clients' }
}

interface Store {
  route: Route
  /** מי בחדר עכשיו: הלקוח שהשעון רץ עליו, ואם אין, האחרון שנכנס לחדר הבקרה */
  inRoom: string | null
  /** סיום סשן: עוצר שעון שרץ על הלקוח, מוציא אותו מהחדר ומחזיר לרשת הלקוחות */
  endSession(clientId: string): Promise<void>
  /** לרוקן את האולפן מכל מקום: כמו סיום סשן, אבל נשארים בעמוד (חוץ מהאולפן עצמו, שממנו חוזרים ללקוחות) */
  emptyStudio(): Promise<void>
  /** true פעם אחת אם הלקוח נכנס לחדר עכשיו (אז הדמות נכנסת מהדלת). false = הוא כבר היה בחדר */
  takeFreshEntry(clientId: string): boolean
  /** לקוח שבדרך חזרה לכרטיס שלו (לאנימציה במסך הלקוחות) */
  returning: string | null
  doneReturning(): void
  go(r: Route): void
  toast(msg: string, err?: boolean, action?: { label: string; run(): void }): void
  clock: RunningClock | null
  seconds: number
  startClock(kind: WorkKind, clientId: string | null, opts?: { present?: boolean; projectId?: string | null; title?: string | null; trackId?: string | null }): Promise<void>
  pauseClock(): Promise<void>
  resumeClock(): Promise<void>
  stopClock(): Promise<void>
  /** REC עם לקוח בחדר, והנתונים עדיין לא נחשפו */
  privacy: boolean
  isRec: boolean
  isSolo: boolean
  revealed: boolean
  setRevealed(v: boolean): void
  /** מונה שעולה בכל שינוי נתונים, כדי שמסכים יטענו מחדש */
  version: number
  bump(): void
  /** כותרת לסשן שרץ עכשיו */
  setClockTitle(title: string): Promise<void>
  /** לאיזה פריט נכנס הסשן שרץ */
  setClockTrack(trackId: string | null): Promise<void>
  fail(e: unknown): void
  /** סשן של לקוח שנעצר עכשיו: כרטיס קטן שמציע לחייב אותו מיד */
  doneSession: DoneSession | null
  dismissDone(): void
  /** חלון החיוב הגלובלי: פרויקט = תמחור וסגירה, בלי פרויקט = חיוב מהשעות */
  billing: { clientId: string; projectId: string | null } | null
  openBilling(clientId: string, projectId: string | null): void
  closeBilling(): void
}

export interface DoneSession { id: string; kind: WorkKind; seconds: number; clientId: string; clientName: string | null; projectId: string | null; projectTitle: string | null }

const Ctx = createContext<Store>(null!)
export const useStore = () => useContext(Ctx)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(parseHash)
  const [toastMsg, setToast] = useState<{ msg: string; err: boolean; action?: { label: string; run(): void } } | null>(null)
  const [clock, setClock] = useState<RunningClock | null>(null)
  const [now, setNow] = useState(Date.now())
  const [revealed, setRevealedState] = useState(false)
  const [version, setVersion] = useState(0)
  const [doneSession, setDoneSession] = useState<DoneSession | null>(null)
  const [billing, setBilling] = useState<{ clientId: string; projectId: string | null } | null>(null)
  const doneT = useRef<number>(0)
  const toastT = useRef<number>(0)
  const hideT = useRef<number>(0)

  useEffect(() => {
    const on = () => setRoute(parseHash())
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  const go = useCallback((r: Route) => {
    location.hash = r.page === 'project' ? `#/project/${r.projectId}` : (r.page === 'control' || r.page === 'client') && r.clientId ? `#/${r.page}/${r.clientId}` : `#/${r.page}`
    scrollTo(0, 0)
  }, [])

  const toast = useCallback((msg: string, err = false, action?: { label: string; run(): void }) => {
    setToast({ msg, err, action }); clearTimeout(toastT.current)
    toastT.current = window.setTimeout(() => setToast(null), action ? 6000 : err ? 4000 : 2400)
  }, [])
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : 'משהו השתבש', true), [toast])
  const bump = useCallback(() => setVersion(v => v + 1), [])

  // השעון: הזמן האמיתי בשרת. כאן רק מתקתקים כל שנייה ומסנכרנים כל 30 שניות
  // מי בחדר נשמר בשרת, כדי שכל מכשיר ולשונית יראו אותו דבר
  const [lastRoom, setLastRoom] = useState<string | null>(null)
  const [roomLoaded, setRoomLoaded] = useState(false)
  const fresh = useRef<string | null>(null)
  const refresh = useCallback(() => Promise.all([
    api.get<RunningClock | null>('/clock').then(setClock).catch(() => {}),
    api.get<{ client_id: string | null }>('/clock/room').then(r => { setLastRoom(r.client_id); setRoomLoaded(true) }).catch(() => setRoomLoaded(true)),
  ]), [])
  useEffect(() => { refresh(); const i = setInterval(refresh, 30000); return () => clearInterval(i) }, [refresh])
  useEffect(() => { if (!clock) return; const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i) }, [clock])
  useEffect(() => { const v = () => document.visibilityState === 'visible' && refresh(); document.addEventListener('visibilitychange', v); return () => document.removeEventListener('visibilitychange', v) }, [refresh])

  // סשן של לקוח שנעצר: כרטיס "לחייב עכשיו?" במקום הודעה שנעלמת. סשן פרטי (בלי לקוח) = רק הודעה
  const announceStop = useCallback((s: (TimeEntry & { seconds: number }) | null, prev?: RunningClock | null) => {
    if (!s) return
    if (!s.client_id) { toast(s.kind === 'recording' ? `ההקלטה נשמרה: ${spoken(s.seconds)}` : `נשמרו ${spoken(s.seconds)} ${workKind(s.kind).label}`); return }
    setDoneSession({ id: s.id, kind: s.kind, seconds: s.seconds, clientId: s.client_id, clientName: prev?.client_name ?? null,
      projectId: s.project_id ?? null, projectTitle: prev?.id === s.id ? prev.project_title : null })
    clearTimeout(doneT.current)
    doneT.current = window.setTimeout(() => setDoneSession(null), 45000)
  }, [toast])
  const dismissDone = useCallback(() => { clearTimeout(doneT.current); setDoneSession(null) }, [])
  const openBilling = useCallback((clientId: string, projectId: string | null) => { dismissDone(); setBilling({ clientId, projectId }) }, [dismissDone])
  const closeBilling = useCallback(() => setBilling(null), [])

  const startClock: Store['startClock'] = useCallback(async (kind, clientId, opts = {}) => {
    const prev = clock
    try {
      const r = await api.post<{ running: RunningClock; stopped: (TimeEntry & { seconds: number }) | null }>('/clock/start', {
        kind, client_id: clientId, project_id: opts.projectId ?? null, is_client_present: !!opts.present, title: opts.title || null,
        ...(opts.trackId !== undefined ? { track_id: opts.trackId } : {}),
      })
      setClock(r.running); setNow(Date.now()); setRevealedState(false)
      if (r.stopped) announceStop(r.stopped, prev)
      if (kind !== 'recording') toast(`שעון ${workKind(kind).label} התחיל${r.running.client_name ? ` ל${r.running.client_name}` : ''}`)
      bump()
    } catch (e) { fail(e) }
  }, [clock, announceStop, toast, fail, bump])

  const pauseClock = useCallback(async () => { try { setClock(await api.post('/clock/pause')) } catch (e) { fail(e) } }, [fail])
  const resumeClock = useCallback(async () => { try { setClock(await api.post('/clock/resume')) } catch (e) { fail(e) } }, [fail])
  const stopClock = useCallback(async () => {
    const prev = clock
    try {
      const r = await api.post<{ stopped: (TimeEntry & { seconds: number }) | null }>('/clock/stop')
      setClock(null); setRevealedState(false)
      announceStop(r.stopped, prev)
      bump()
    } catch (e) { fail(e) }
  }, [clock, announceStop, toast, fail, bump])

  const isRec = clock?.kind === 'recording'
  const isSolo = isRec && !clock?.is_client_present
  const privacy = isRec && !!clock?.is_client_present && !revealed

  // "הצג נתונים" נסגר לבד אחרי דקה בלי פעילות
  const setRevealed = useCallback((v: boolean) => { setRevealedState(v) }, [])
  useEffect(() => {
    if (!revealed || !isRec) return
    const arm = () => { clearTimeout(hideT.current); hideT.current = window.setTimeout(() => setRevealedState(false), 60000) }
    arm()
    const evs = ['pointerdown', 'keydown', 'wheel'] as const
    evs.forEach(e => addEventListener(e, arm))
    return () => { clearTimeout(hideT.current); evs.forEach(e => removeEventListener(e, arm)) }
  }, [revealed, isRec])

  // ב-REC עם לקוח, כל מסך אחר נסגר וחוזרים לחדר הבקרה
  const setClockTitle: Store['setClockTitle'] = useCallback(async title => {
    if (!clock) return
    try {
      const r = await api.patch<TimeEntry>(`/time/${clock.id}`, { title: title.trim() || null })
      setClock(c => c && c.id === r.id ? { ...c, title: r.title } : c)
      bump()
    } catch (e) { fail(e) }
  }, [clock, fail, bump])

  const setClockTrack: Store['setClockTrack'] = useCallback(async trackId => {
    if (!clock) return
    try {
      await api.patch(`/time/${clock.id}`, { track_id: trackId })
      setClock(await api.get<RunningClock>('/clock'))
      bump()
    } catch (e) { fail(e) }
  }, [clock, fail, bump])

  useEffect(() => {
    if (privacy && route.page !== 'control') go({ page: 'control', clientId: clock?.client_id ?? undefined })
  }, [privacy, route.page, go, clock])

  const seconds = clock ? entrySeconds(clock, now) : 0
  const ended = useRef<string | null>(null)
  // מי בחדר: מי שמקליטים איתו עכשיו, אחרת מי שנכנס אחרון ועוד לא סיים סשן.
  // שעון מיקס/עריכה ללקוח לא מכניס אותו לחדר.
  const recClient = clock?.kind === 'recording' && clock.is_client_present ? clock.client_id : null
  const inRoom = recClient ?? lastRoom
  useEffect(() => {
    if (route.page !== 'control') { ended.current = null; return }
    // מחכים לדעת מי בחדר לפני שמחליטים, אחרי רענון הדף
    if (!roomLoaded) return
    if (!route.clientId || route.clientId === inRoom || route.clientId === ended.current) return
    // כבר יש מישהו בחדר: לא מכניסים עוד לקוח עד שמסיימים את הסשן
    if (inRoom) {
      toast('יש כבר לקוח באולפן. כדי להכניס מישהו אחר, קודם לוחצים "לרוקן את האולפן" למעלה', true)
      go({ page: 'control', clientId: inRoom })
      return
    }
    const id = route.clientId
    fresh.current = id
    setLastRoom(id)
    api.put('/clock/room', { client_id: id }).catch(e => {
      // מכשיר אחר כבר הכניס לקוח: מראים מי בחדר
      fail(e); refresh().then(() => go({ page: 'control' }))
    })
  }, [route, inRoom, toast, go, fail, refresh, roomLoaded])
  const takeFreshEntry = useCallback((id: string) => { const f = fresh.current === id; if (f) fresh.current = null; return f }, [])
  const [returning, setReturning] = useState<string | null>(null)
  const endSession = useCallback(async (clientId: string) => {
    if (clock && clock.client_id === clientId) await stopClock()
    ended.current = clientId
    setLastRoom(null)
    try { await api.post('/clock/room/leave', { client_id: clientId }) } catch (e) { fail(e) }
    setReturning(clientId)
    go({ page: 'clients' })
  }, [clock, stopClock, go, fail])
  const doneReturning = useCallback(() => setReturning(null), [])
  const emptyStudio = useCallback(async () => {
    const id = inRoom
    if (!id) return
    if (route.page === 'control') return endSession(id)
    if (clock && clock.client_id === id) await stopClock()
    ended.current = id
    setLastRoom(null)
    try {
      await api.post('/clock/room/leave', { client_id: id })
      toast('האולפן ריק. אפשר להכניס לקוח אחר')
      if (route.page === 'clients') setReturning(id)
      bump()
    } catch (e) { fail(e); refresh() }
  }, [inRoom, route.page, endSession, clock, stopClock, toast, fail, bump, refresh])

  const value = useMemo<Store>(() => ({
    inRoom, takeFreshEntry, endSession, emptyStudio, returning, doneReturning, route, go, toast, clock, seconds, startClock, setClockTitle, setClockTrack, pauseClock, resumeClock, stopClock,
    privacy, isRec, isSolo, revealed, setRevealed, version, bump, fail, doneSession, dismissDone, billing, openBilling, closeBilling,
  }), [doneSession, dismissDone, billing, openBilling, closeBilling, inRoom, takeFreshEntry, endSession, emptyStudio, returning, doneReturning, route, go, toast, clock, seconds, startClock, setClockTitle, setClockTrack, pauseClock, resumeClock, stopClock, privacy, isRec, isSolo, revealed, setRevealed, version, bump, fail])

  return (
    <Ctx.Provider value={value}>
      {children}
      {toastMsg && <div className={`toast${toastMsg.err ? ' err' : ''}`} role="status">{toastMsg.msg}
        {toastMsg.action && <button className="btn small ghost toast-act" type="button" onClick={() => { const a = toastMsg.action!; setToast(null); a.run() }}>{toastMsg.action.label}</button>}</div>}
    </Ctx.Provider>
  )
}

/** טעינת נתונים פשוטה. נטען מחדש כשהנתיב או ה-version משתנים. skip = לא לטעון בכלל */
export function useData<T>(path: string | null) {
  const { version, fail } = useStore()
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!path) { setData(null); return }
    let live = true
    setLoading(true)
    api.get<T>(path).then(d => { if (live) setData(d) }).catch(e => live && fail(e)).finally(() => live && setLoading(false))
    return () => { live = false }
  }, [path, version, tick, fail])
  return { data, loading, reload: () => setTick(t => t + 1), setData }
}
