// מסך הכניסה: שם משתמש וסיסמה. עד שהכניסה מאושרת לא נטען שום נתון של האולפן.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, ApiError } from './api'

type Status = { loggedIn: boolean; username: string | null; needsSetup: boolean; canSetup: boolean; setupCodeAvailable?: boolean }

export function AuthGate({ children }: { children: ReactNode }) {
  const [st, setSt] = useState<Status | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => {
    api.get<Status>('/auth/status').then(s => { setSt(s); setErr(null) }).catch(e => setErr(e instanceof ApiError ? e.message : 'אין חיבור'))
  }, [])
  useEffect(() => {
    load()
    const on = () => setSt(s => s && { ...s, loggedIn: false })
    addEventListener('auth:required', on)
    return () => removeEventListener('auth:required', on)
  }, [load])
  if (st?.loggedIn) return <>{children}</>
  return (
    <div className="login-wrap">
      <div className="login-card">
        <img src="/logo.png" alt="" width={84} height={84} />
        <h1>האולפן של שימי</h1>
        {!st && !err && <p className="mute">טוען…</p>}
        {err && <><p className="login-err">{err}</p><button className="btn" type="button" onClick={load}>לנסות שוב</button></>}
        {st && !st.needsSetup && <LoginForm onDone={load} />}
        {st && st.needsSetup && <SetupForm canSetup={st.canSetup} needCode={!st.canSetup && !!st.setupCodeAvailable} onDone={load} />}
      </div>
    </div>
  )
}

function LoginForm({ onDone }: { onDone(): void }) {
  const [u, setU] = useState('')
  const [p, setP] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <form className="login-form" onSubmit={async e => {
      e.preventDefault(); setBusy(true); setErr(null)
      try { await api.post('/auth/login', { username: u, password: p }); onDone() }
      catch (x) { setErr(x instanceof ApiError ? x.message : 'משהו השתבש'); setP('') }
      finally { setBusy(false) }
    }}>
      <label className="field"><span>שם משתמש</span><input value={u} onChange={e => setU(e.target.value)} autoComplete="username" autoFocus required /></label>
      <label className="field"><span>סיסמה</span><input type="password" value={p} onChange={e => setP(e.target.value)} autoComplete="current-password" required /></label>
      {err && <p className="login-err" role="alert">{err}</p>}
      <button className="btn primary" type="submit" disabled={busy}>{busy ? 'נכנס…' : 'כניסה'}</button>
    </form>
  )
}

function SetupForm({ canSetup, needCode, onDone }: { canSetup: boolean; needCode: boolean; onDone(): void }) {
  const [u, setU] = useState('')
  const [p, setP] = useState('')
  const [p2, setP2] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!canSetup && !needCode) return <p className="mute">עוד לא הוגדרה סיסמה למערכת. פנו למי שמתחזק את המערכת.</p>
  return (
    <form className="login-form" onSubmit={async e => {
      e.preventDefault(); setErr(null)
      if (p !== p2) { setErr('שתי הסיסמאות לא זהות'); return }
      setBusy(true)
      try { await api.post('/auth/setup', { username: u, password: p, setupCode: needCode ? code : undefined }); onDone() }
      catch (x) { setErr(x instanceof ApiError ? x.message : 'משהו השתבש') }
      finally { setBusy(false) }
    }}>
      <p className="mute" style={{ marginTop: 0 }}>בחירת שם משתמש וסיסמה לכניסה למערכת. פעם אחת בלבד.</p>
      {needCode && <label className="field"><span>קוד הקמה</span><input value={code} onChange={e => setCode(e.target.value)} required /></label>}
      <label className="field"><span>שם משתמש</span><input value={u} onChange={e => setU(e.target.value)} autoComplete="username" autoFocus required minLength={2} maxLength={40} /></label>
      <label className="field"><span>סיסמה (8 תווים לפחות)</span><input type="password" value={p} onChange={e => setP(e.target.value)} autoComplete="new-password" required minLength={8} /></label>
      <label className="field"><span>סיסמה שוב</span><input type="password" value={p2} onChange={e => setP2(e.target.value)} autoComplete="new-password" required minLength={8} /></label>
      {err && <p className="login-err" role="alert">{err}</p>}
      <button className="btn primary" type="submit" disabled={busy}>{busy ? 'שומר…' : 'שמירה וכניסה'}</button>
    </form>
  )
}

/** יציאה מהמערכת: מוחק את החיבור בשרת ומחזיר למסך הכניסה */
export async function logout() {
  try { await api.post('/auth/logout') } catch { /* ממשיכים בכל מקרה */ }
  location.hash = ''
  location.reload()
}
