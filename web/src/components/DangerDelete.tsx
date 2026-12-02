// מחיקה עם אישור כפול: שלב 1 מראה בדיוק מה יימחק, שלב 2 מבקש להקליד את השם.
// משמש למחיקות כבדות (לקוח, פרויקט). מחיקות קטנות נשארות עם אישור רגיל.
import { useEffect, useState, type ReactNode } from 'react'
import { Modal } from './Modal'
import { api, ApiError } from '../api'
import { useStore } from '../store'

export type ImpactRow = { n: number; label: string; note?: string }

export function DangerDelete({ title, name, impactPath, rows, options, onDelete, onDone, onClose }: {
  title: string
  /** השם שצריך להקליד בשלב השני */
  name: string
  impactPath: string
  rows(i: Record<string, number>): ImpactRow[]
  /** אפשרויות נוספות בשלב הראשון (למשל: למחוק גם את הסשנים) */
  options?: ReactNode
  onDelete(): Promise<void>
  onDone(): void
  onClose(): void
}) {
  const { bump, toast } = useStore()
  const [impact, setImpact] = useState<Record<string, number> | null>(null)
  const [step, setStep] = useState<1 | 2>(1)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { api.get<Record<string, number>>(impactPath).then(setImpact).catch(e => setErr(e instanceof ApiError ? e.message : 'לא הצלחתי לבדוק מה יימחק')) }, [impactPath])

  const norm = (s: string) => s.trim().replace(/\s+/g, ' ')
  const match = norm(typed) === norm(name)
  const go = async () => {
    if (!match || busy) return
    setBusy(true); setErr(null)
    try { await onDelete(); bump(); toast(`${name} נמחק`); onDone() }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'המחיקה לא הצליחה'); setBusy(false) }
  }
  const list = impact ? rows(impact).filter(r => r.n > 0) : []

  return (
    <Modal title={title} onClose={onClose}>
      <div className="danger-del">
        {step === 1 ? <>
          {!impact && !err && <p className="mute">בודק מה קשור…</p>}
          {impact?.running ? <p className="form-err" role="alert">יש עכשיו סשן פעיל. צריך לעצור אותו לפני המחיקה.</p> : null}
          {impact && <>
            {list.length ? <>
              <p style={{ marginTop: 0 }}>זה מה שקשור ל<b>{name}</b>:</p>
              <ul className="dd-list">{list.map(r => <li key={r.label}><b className="num">{r.n}</b> {r.label}{r.note && <small className="mute"> · {r.note}</small>}</li>)}</ul>
            </> : <p style={{ marginTop: 0 }}>אין שום דבר נוסף שקשור ל<b>{name}</b>.</p>}
            {options}
            <p className="dd-warn">אי אפשר לשחזר אחרי המחיקה.</p>
          </>}
          {err && <p className="form-err" role="alert">{err}</p>}
          <footer>
            <button className="btn danger" type="button" disabled={!impact || !!impact.running} onClick={() => setStep(2)}>המשך למחיקה</button>
            <button className="btn ghost" type="button" onClick={onClose}>ביטול</button>
          </footer>
        </> : <>
          <p style={{ marginTop: 0 }}>אישור אחרון. כדי למחוק, הקלידו את השם <b>{name}</b>:</p>
          <input className="dd-input" autoFocus value={typed} onChange={e => setTyped(e.target.value)} aria-label="הקלדת השם לאישור"
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); go() } }} />
          {err && <p className="form-err" role="alert">{err}</p>}
          <footer>
            <button className="btn danger solid" type="button" disabled={!match || busy} onClick={go}>{busy ? 'מוחק…' : 'מחיקה לצמיתות'}</button>
            <button className="btn ghost" type="button" onClick={() => setStep(1)}>חזרה</button>
          </footer>
        </>}
      </div>
    </Modal>
  )
}

/** מחיקת לקוח וכל מה שקשור אליו */
export function DeleteClient({ client, onClose }: { client: { id: string; name: string }; onClose(): void }) {
  const { go } = useStore()
  return <DangerDelete title={`מחיקת ${client.name}`} name={client.name} impactPath={`/clients/${client.id}/impact`}
    rows={i => [
      { n: i.projects, label: 'פרויקטים, עם הפריטים והמוצרים שלהם' },
      { n: i.sessions, label: 'סשנים ושעות עבודה' },
      { n: i.charges, label: 'חיובים' },
      { n: i.payments, label: 'תשלומים' },
      { n: i.appointments, label: 'תורים ביומן' },
      { n: i.notes, label: 'הערות' },
      { n: i.documents, label: 'מסמכים בסאמיט', note: 'לא נמחקים. הם נשארים בסאמיט, בלי שיוך ללקוח' },
    ]}
    options={<p className="mute" style={{ fontSize: 14 }}>כל אלה יימחקו יחד עם הלקוח. אם רק רוצים להסתיר אותו מהרשימה, עדיף "העברה לארכיון".</p>}
    onDelete={() => api.del(`/clients/${client.id}`).then(() => undefined)}
    onDone={() => { onClose(); go({ page: 'clients' }) }} onClose={onClose} />
}

/** מחיקת פרויקט. אפשר לבחור אם הסשנים והחיובים נמחקים איתו או נשארים אצל הלקוח */
export function DeleteProject({ project, onClose, onDone }: { project: { id: string; title: string; client_id: string }; onClose(): void; onDone?(): void }) {
  const { go } = useStore()
  const [work, setWork] = useState(false)
  return <DangerDelete title={`מחיקת הפרויקט ${project.title}`} name={project.title} impactPath={`/projects/${project.id}/impact`}
    rows={i => [
      { n: i.items, label: 'פריטים ומשימות', note: 'יימחקו' },
      { n: i.products, label: 'מוצרים בפרויקט', note: 'יימחקו' },
      { n: i.sessions, label: 'סשנים', note: work ? 'יימחקו' : 'יישארו אצל הלקוח, בלי פרויקט' },
      { n: i.charges, label: 'חיובים', note: work ? 'יימחקו (חוץ ממה שהופק עליו מסמך בסאמיט)' : 'יישארו אצל הלקוח' },
      { n: i.payments, label: 'תשלומים', note: work ? 'יימחקו (חוץ ממה שמחובר לקבלה)' : 'יישארו אצל הלקוח' },
      { n: i.appointments, label: 'תורים עתידיים', note: 'יישארו ביומן, בלי פרויקט' },
      { n: i.documents, label: 'מסמכים בסאמיט', note: 'לא נמחקים' },
    ]}
    options={<label className="check" style={{ margin: '6px 0' }}><input type="checkbox" checked={work} onChange={e => setWork(e.target.checked)} />
      <span>למחוק גם את הסשנים, החיובים והתשלומים של הפרויקט</span></label>}
    onDelete={() => api.del(`/projects/${project.id}${work ? '?work=1' : ''}`).then(() => undefined)}
    onDone={() => { onClose(); if (onDone) onDone(); else go({ page: 'client', clientId: project.client_id }) }} onClose={onClose} />
}
