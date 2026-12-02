// הגדרות סאמיט: בדיקת חיבור, ייבוא לקוחות עם מסך התאמה, ייבוא היסטוריית מסמכים, משיכה חודשית ויתרת בנק.
import { useMemo, useState } from 'react'
import { Combo } from './Combo'
import { Modal } from './Modal'
import { clientItems } from './Forms'
import { BankForm, ymdShow } from './Finance'
import { api, ApiError } from '../api'
import { useStore, useData } from '../store'
import { money, date, toAgorot, fromAgorot } from '../format'
import type { ClientSummary, Settings, SumitCustomerRow, SumitStatus } from '../../../shared/types'

export function SumitPanel({ data, save }: { data: Settings; save(p: Partial<Settings>): Promise<void> }) {
  const { toast, fail, bump } = useStore()
  const st = useData<SumitStatus>('/sumit/status')
  const [busy, setBusy] = useState<string | null>(null)
  const [match, setMatch] = useState(false)
  const [bank, setBank] = useState(false)
  const [draw, setDraw] = useState(data.monthly_draw ? fromAgorot(data.monthly_draw) : '')
  const s = st.data

  const test = async () => {
    setBusy('בודק…')
    try { const r = await api.post<{ company: string | null }>('/sumit/test'); toast(`מחובר לסאמיט${r.company ? `: ${r.company}` : ''}`) } catch (e) { fail(e) } finally { setBusy(null) }
  }
  /** מושך עמוד אחרי עמוד עד הסוף, ומראה התקדמות */
  const pages = async (path: string, label: string) => {
    let start: number | null = 0, total = 0
    while (start != null) {
      setBusy(`${label}… ${total}`)
      const r: { count: number; next: number | null } = await api.post(path, { start })
      total += r.count; start = r.next
    }
    return total
  }
  const importCustomers = async () => {
    try { const n = await pages('/sumit/customers/fetch', 'מייבא לקוחות'); st.reload(); toast(`נמשכו ${n} לקוחות מסאמיט`); setMatch(true) }
    catch (e) { fail(e) } finally { setBusy(null) }
  }
  const importDocs = async () => {
    try { const n = await pages('/sumit/documents/fetch', 'מייבא מסמכים'); bump(); toast(`יובאו ${n} מסמכים מסאמיט`) }
    catch (e) { fail(e) } finally { setBusy(null) }
  }
  const importExpenses = async () => {
    try { const n = await pages('/sumit/expenses/fetch', 'מייבא הוצאות'); bump(); toast(`יובאו ${n} הוצאות מסאמיט`) }
    catch (e) { fail(e) } finally { setBusy(null) }
  }
  const sync = async () => {
    setBusy('מסנכרן…')
    try { await api.post('/sumit/sync'); bump(); toast('סונכרן') } catch (e) { fail(e) } finally { setBusy(null) }
  }

  return (
    <div className="panel span-all">
      <h4>סאמיט: הנהלת חשבונות</h4>
      {!s ? <div className="mute">טוען…</div> : !s.configured ? (
        <p className="mute" style={{ marginTop: 0 }}>המפתחות של סאמיט עוד לא הוגדרו ב-Cloudflare (SUMIT_API_KEY ו-SUMIT_COMPANY_ID).</p>
      ) : (
        <>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <span className="pill ok">מפתחות מוגדרים</span>
            <span className="mute">{s.docs} מסמכים · {s.linked} לקוחות מחוברים{s.last_sync ? ` · סנכרון אחרון ${date(s.last_sync)}` : ''}</span>
          </div>
          <div className="sumit-steps">
            <div><b>1. בדיקת חיבור</b><span className="mute">מוודא שהמפתחות עובדים.</span>
              <button className="btn small" type="button" disabled={!!busy} onClick={test}>בדיקה</button></div>
            <div><b>2. ייבוא לקוחות</b><span className="mute">מושך את כל הלקוחות מסאמיט, ואז מסך התאמה: לחבר ללקוח קיים, לפתוח כרטיס חדש או לדלג.</span>
              <span className="row" style={{ gap: 6 }}>
                <button className="btn small" type="button" disabled={!!busy} onClick={importCustomers}>ייבוא</button>
                {s.pending > 0 && <button className="btn small primary" type="button" disabled={!!busy} onClick={() => setMatch(true)}>התאמה ({s.pending})</button>}
              </span></div>
            <div><b>3. ייבוא מסמכים</b><span className="mute">כל הקבלות, דרישות התשלום והצעות המחיר שהיו, משויכים ללקוחות שחוברו.</span>
              <button className="btn small" type="button" disabled={!!busy} onClick={importDocs}>ייבוא</button></div>
            <div><b>4. ייבוא הוצאות</b><span className="mute">חשבוניות וקבלות של ספקים שנקלטו בסאמיט. אחר כך אפשר לקבוע לכל הוצאה קטגוריה ופרויקט.</span>
              <button className="btn small" type="button" disabled={!!busy} onClick={importExpenses}>ייבוא</button></div>
            <div><b>סנכרון</b><span className="mute">קורה לבד כל יום ב-19:00, מסמכים והוצאות (45 הימים האחרונים). אפשר גם עכשיו.</span>
              <button className="btn small ghost" type="button" disabled={!!busy} onClick={sync}>סנכרון עכשיו</button></div>
          </div>
          {busy && <p className="mute" role="status">{busy}</p>}
        </>
      )}
      <div className="fields2" style={{ marginTop: 14 }}>
        <form className="field" onSubmit={e => { e.preventDefault(); save({ monthly_draw: toAgorot(draw) ?? 0 }) }}>
          <span>משיכת שכר חודשית קבועה (₪)</span>
          <span className="row" style={{ gap: 6 }}><input inputMode="decimal" value={draw} onChange={e => setDraw(e.target.value)} placeholder="לא נקבע" />
            <button className="btn small primary" type="submit">שמירה</button></span>
        </form>
        <div className="field"><span>יתרה בחשבון העסק</span>
          <span className="row" style={{ gap: 6 }}>
            <span>{data.bank_opening_balance != null ? `${money(data.bank_opening_balance)} נכון ל-${ymdShow(data.bank_opening_date)}` : 'לא הוזנה'}</span>
            <button className="btn small" type="button" onClick={() => setBank(true)}>עדכון</button></span>
        </div>
      </div>
      {match && <CustomerMatch onClose={() => { setMatch(false); st.reload(); bump() }} />}
      {bank && <BankForm current={null} onClose={() => { setBank(false); bump() }} />}
    </div>
  )
}

type Action = 'link' | 'create' | 'skip'
/** מסך התאמה: כל לקוח מסאמיט מקבל החלטה. ההצעה האוטומטית לפי טלפון, מייל או שם */
function CustomerMatch({ onClose }: { onClose(): void }) {
  const { toast, fail } = useStore()
  const list = useData<SumitCustomerRow[]>('/sumit/customers')
  const clients = useData<ClientSummary[]>('/clients')
  const [dec, setDec] = useState<Record<number, { action: Action; client_id: string }>>({})
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState('')
  const items = useMemo(() => clientItems(clients.data), [clients.data])
  const rows = list.data ?? []
  const get = (r: SumitCustomerRow) => dec[r.sumit_id] ?? (r.suggest_client_id ? { action: 'link' as Action, client_id: r.suggest_client_id } : { action: 'create' as Action, client_id: '' })
  const setRow = (id: number, v: { action: Action; client_id: string }) => setDec(d => ({ ...d, [id]: v }))
  const shown = rows.filter(r => !q || `${r.name} ${r.phone} ${r.email}`.toLowerCase().includes(q.toLowerCase()))
  const counts = rows.reduce((t, r) => { const a = get(r).action; t[a]++; return t }, { link: 0, create: 0, skip: 0 } as Record<Action, number>)
  const setAll = (a: Action) => setDec(Object.fromEntries(rows.map(r => [r.sumit_id, a === 'link' && r.suggest_client_id ? { action: a, client_id: r.suggest_client_id } : { action: a === 'link' ? 'create' : a, client_id: '' }])))

  const apply = async () => {
    // אותו לקוח במערכת לא מחובר לשני לקוחות בסאמיט
    const used = new Map<string, number>()
    for (const r of rows) { const d = get(r); if (d.action === 'link' && d.client_id) used.set(d.client_id, (used.get(d.client_id) ?? 0) + 1) }
    if ([...used.values()].some(n => n > 1)) { fail(new ApiError('אותו לקוח נבחר לשני לקוחות בסאמיט', 400)); return }
    if (rows.some(r => get(r).action === 'link' && !get(r).client_id)) { fail(new ApiError('יש שורה עם "חיבור" בלי לקוח', 400)); return }
    if (!confirm(`לחבר ${counts.link}, לפתוח ${counts.create} כרטיסים חדשים ולדלג על ${counts.skip}?`)) return
    setBusy(true)
    try {
      const r = await api.post<{ linked: number; created: number; skipped: number }>('/sumit/customers/apply', { decisions: rows.map(r => ({ sumit_id: r.sumit_id, ...get(r) })) })
      toast(`חוברו ${r.linked}, נפתחו ${r.created} כרטיסים, דולגו ${r.skipped}`); onClose()
    } catch (e) { fail(e) } finally { setBusy(false) }
  }

  return (
    <Modal title="התאמת לקוחות מסאמיט" onClose={onClose} wide>
      {!list.data ? <div className="mute">טוען…</div> : !rows.length ? <div className="empty">אין לקוחות שממתינים להתאמה.</div> : <>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <input className="match-q" value={q} onChange={e => setQ(e.target.value)} placeholder="חיפוש…" aria-label="חיפוש" />
          <span className="spacer" />
          <span className="mute">לכולם:</span>
          <button className="btn small ghost" type="button" onClick={() => setAll('link')}>לפי ההצעות</button>
          <button className="btn small ghost" type="button" onClick={() => setAll('create')}>כרטיס חדש</button>
          <button className="btn small ghost" type="button" onClick={() => setAll('skip')}>דילוג</button>
        </div>
        <div className="match-list">
          <table className="list">
            <thead><tr><th>בסאמיט</th><th>מסמכים</th><th>מה לעשות</th><th>לקוח במערכת</th></tr></thead>
            <tbody>{shown.map(r => {
              const d = get(r)
              return (
                <tr key={r.sumit_id}>
                  <td><b>{r.name || '—'}</b><div className="mute doc-desc">{[r.phone, r.email].filter(Boolean).join(' · ')}</div></td>
                  <td className="num">{r.docs ?? 0}</td>
                  <td><select value={d.action} aria-label={`פעולה עבור ${r.name}`} onChange={e => setRow(r.sumit_id, { action: e.target.value as Action, client_id: d.client_id || r.suggest_client_id || '' })}>
                    <option value="link">חיבור ללקוח קיים</option><option value="create">כרטיס לקוח חדש</option><option value="skip">דילוג</option></select></td>
                  <td style={{ minWidth: 220 }}>{d.action === 'link'
                    ? <><Combo items={items} value={d.client_id} ariaLabel={`לקוח עבור ${r.name}`} onChange={id => setRow(r.sumit_id, { action: 'link', client_id: id })} />
                        {r.suggest_client_id && d.client_id === r.suggest_client_id && <small className="mute">הצעה לפי {r.suggest_reason}</small>}</>
                    : <span className="mute">{d.action === 'create' ? 'ייפתח כרטיס חדש' : '—'}</span>}</td>
                </tr>
              )
            })}</tbody>
          </table>
        </div>
        <footer className="row" style={{ marginTop: 12, gap: 8 }}>
          <button className="btn primary" type="button" disabled={busy} onClick={apply}>{busy ? 'שומר…' : `אישור (${counts.link} חיבור · ${counts.create} חדשים · ${counts.skip} דילוג)`}</button>
          <button className="btn ghost" type="button" onClick={onClose}>אחר כך</button>
        </footer>
      </>}
    </Modal>
  )
}
