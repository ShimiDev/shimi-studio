// רכיבי הכספים: הפקת מסמך בסאמיט, טבלת מסמכים, הוצאה עם קובץ, משיכת שכר, יתרת בנק, שיוך מסמך,
// כרטסת לקוח ודוח עבודה. משמשים בעמוד הכספים, בכרטיס הלקוח ובעמוד הפרויקט.
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Combo, type ComboItem } from './Combo'
import { busy } from '../busy'
import { Modal, FormShell } from './Modal'
import { clientItems } from './Forms'
import { api, ApiError } from '../api'
import { useStore, useData } from '../store'
import { money, toAgorot, fromAgorot, date, hours as fmtHours } from '../format'
import { israelDate, israelMidnightUtc, addDays } from '../../../shared/time'
import {
  DOC_TYPES, ISSUE_TYPES, PAY_METHODS, EXPENSE_CATEGORIES, workKind, docIncome, docOpen, docStatus,
  type ChargePreview, type ClientSummary, type Doc, type DocLine, type DocIssueType, type Expense, type OwnerDraw, type PayMethod, type Product, type WorkReport, type Payment,
} from '../../../shared/types'
import '../finance.css'

/** "2026-12-01" → "1.12.26" */
export const ymdShow = (s: string | null | undefined) => (s ? date(israelMidnightUtc(s.slice(0, 10)).toISOString()) : '')

/** שגיאה לטופס */
function msg(e: unknown) { return e instanceof ApiError ? e.message : 'משהו השתבש' }

/** כל הפרויקטים (גם סגורים) לבחירה, עם שם הלקוח */
export type ProjectLite = { id: string; title: string; client_id: string; client_name: string; status: string }
export function useProjects() { return useData<ProjectLite[]>('/finance/projects') }
export function projectItems(list: ProjectLite[] | null | undefined, clientId?: string | null): ComboItem[] {
  return (list ?? []).filter(p => !clientId || p.client_id === clientId)
    .map(p => ({ id: p.id, label: p.title, sub: [clientId ? null : p.client_name, p.status === 'done' ? 'סגור' : null].filter(Boolean).join(' · '), search: p.client_name }))
}

// ---------------- הפקת מסמך ----------------

/** שעות פתוחות של לקוח, לפי פרויקט, עם התעריף והסשנים (רק בתמחור לפי שעה אפשר להכניס אותן לדרישה) */
type OpenHours = { project_id: string | null; title: string | null; pv: ChargePreview | null; seconds: number }
const hours2 = (s: number) => Math.round(s / 36) / 100
function useOpenHours(clientId: string, on: boolean) {
  const { version } = useStore()
  const [list, setList] = useState<OpenHours[] | null>(null)
  useEffect(() => {
    if (!on || !clientId) { setList(null); return }
    let live = true
    api.get<{ rows: { project_id: string | null; title: string | null; seconds: number; amount: number | null }[] }>(`/finance/unbilled?client_id=${clientId}`)
      .then(r => Promise.all(r.rows.map(async row => ({
        project_id: row.project_id, title: row.title, seconds: row.seconds,
        pv: row.amount != null ? await api.get<ChargePreview>(`/charges/preview?${new URLSearchParams({ client_id: clientId, ...(row.project_id ? { project_id: row.project_id } : {}) })}`) : null,
      }))))
      .then(l => { if (live) setList(l) }).catch(() => live && setList([]))
    return () => { live = false }
  }, [clientId, on, version])
  return list
}

export interface DocLineInput { description: string; quantity: number; unit_price: number }
type Row = { key: number; description: string; quantity: string; price: string }
let rowKey = 1
const toRow = (l: DocLineInput): Row => ({ key: rowKey++, description: l.description, quantity: String(l.quantity), price: l.unit_price ? fromAgorot(l.unit_price) : '' })

/** הפקת הצעת מחיר / דרישת תשלום / קבלה בסאמיט.
 *  מתוך פרויקט אפשר להעביר שורות מוכנות (מוצרים ושעות אחרי עיגול) */
export function DocumentForm({ clientId, projectId, type: type0 = 'payment_request', lines: lines0, requestId, paymentId, payment, description: desc0, chargeIds, onClose, onDone }: {
  clientId?: string | null; projectId?: string | null; type?: DocIssueType; lines?: DocLineInput[]
  /** חיובים שכבר נרשמו על השורות האלה. הדרישה מתקשרת אליהם במקום לרשום חיוב חדש */
  chargeIds?: string[]
  requestId?: string; paymentId?: string; payment?: { method: PayMethod; date: string }; description?: string
  onClose(): void; onDone?(d: Doc): void
}) {
  const { bump, toast } = useStore()
  const clients = useData<ClientSummary[]>('/clients')
  const projects = useProjects()
  const products = useData<Product[]>('/products')
  const locked = !!(requestId || paymentId)
  // דרישה על חיוב שכבר נרשם: השורות והסכום נעולים, כדי שסאמיט והיתרה יראו אותו סכום
  const linesLocked = !!chargeIds?.length
  const [type, setType] = useState<DocIssueType>(locked ? 'receipt' : type0)
  const [client, setClient] = useState(clientId ?? '')
  const [project, setProject] = useState(projectId ?? '')
  const [rows, setRows] = useState<Row[]>(() => (lines0?.length ? lines0 : [{ description: '', quantity: 1, unit_price: 0 }]).map(toRow))
  const [docDate, setDocDate] = useState(payment?.date ?? israelDate())
  const [due, setDue] = useState('')
  const [method, setMethod] = useState<PayMethod>(payment?.method ?? 'transfer')
  const [description, setDescription] = useState(desc0 ?? '')
  const [send, setSend] = useState(false)
  const [asCharge, setAsCharge] = useState(true)
  // דרישת תשלום חופשית ללקוח עם שעות פתוחות: לחייב אותן בדרישה, או להשאיר פתוחות. חייבים לבחור
  const open = useOpenHours(client, type === 'payment_request' && !chargeIds?.length)
  const [hoursChoice, setHoursChoice] = useState<'' | 'include' | 'leave'>('')
  // קבלה: תשלומים שנרשמו ידנית ועוד אין עליהם קבלה. מסמנים אילו מהם הקבלה מכסה
  const unrec = useData<Payment[]>(type === 'receipt' && !locked && client ? '/finance/unreceipted' : null)
  const clientUnrec = (unrec.data ?? []).filter(p => p.client_id === client)
  const [covers, setCovers] = useState<string[]>([])
  useEffect(() => { setHoursChoice(''); setCovers([]) }, [client])
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const c = clients.data?.find(x => x.id === client)
  useEffect(() => { setEmail(c?.email ?? '') }, [c?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const parsed = rows.map(r => ({ description: r.description.trim(), quantity: Number(r.quantity.replace(',', '.')) || 0, unit_price: toAgorot(r.price) ?? 0 }))
  const billable = (open ?? []).filter(o => o.pv && o.pv.entry_ids.length && o.pv.rate > 0)
  const unpriced = (open ?? []).filter(o => !billable.includes(o))
  const hoursLines = hoursChoice === 'include' && type === 'payment_request' ? billable.map(o => ({
    o, description: `${hours2(o.pv!.billed_seconds).toLocaleString('he-IL')} שעות עבודה${o.title ? ` · ${o.title}` : ''}`, quantity: hours2(o.pv!.billed_seconds), unit_price: o.pv!.rate,
  })).filter(l => l.quantity > 0) : []
  const total = parsed.reduce((s, l) => s + Math.round(l.quantity * l.unit_price), 0) + hoursLines.reduce((s, l) => s + Math.round(l.quantity * l.unit_price), 0)
  const setRow = (k: number, patch: Partial<Row>) => setRows(rs => rs.map(r => (r.key === k ? { ...r, ...patch } : r)))
  const addProduct = (id: string) => {
    const p = products.data?.find(x => x.id === id); if (!p) return
    setRows(rs => [...rs.filter(r => r.description.trim() || toAgorot(r.price)), toRow({ description: p.name, quantity: 1, unit_price: p.price })])
  }

  const submit = async () => {
    setError(null)
    if (!client) { setError('צריך לבחור לקוח'); return }
    if (type === 'payment_request' && billable.length && !hoursChoice) { setError('בחרו מה לעשות עם השעות שעוד לא חויבו'); return }
    const lines = [...hoursLines.map(({ o: _o, ...l }) => l), ...parsed.filter(l => l.description || l.unit_price)]
    if (!lines.length) { setError('צריך לפחות שורה אחת'); return }
    if (lines.some(l => !l.description)) { setError('לכל שורה צריך תיאור'); return }
    if (lines.some(l => !(l.quantity > 0))) { setError('כמות לא תקינה'); return }
    if (total <= 0) { setError('הסכום הכולל צריך להיות גדול מאפס'); return }
    if (send && !email.trim()) { setError('צריך כתובת מייל כדי לשלוח'); return }
    if (!confirm(`להפיק ${ISSUE_TYPES[type]} על ${money(total)} ל${c?.name ?? 'לקוח'} בסאמיט?\nמסמך שהופק נשמר בסאמיט ולא נמחק (קבלה אפשר רק לבטל).`)) return
    setBusy(true)
    // השעות נרשמות קודם כחיוב (מסמנות את הסשנים "חויב"), והדרישה מתקשרת לחיובים האלה.
    // אם ההפקה נכשלת, החיובים נמחקים והשעות חוזרות להיות פתוחות
    const made: string[] = []
    try {
      for (const l of hoursLines) {
        const ch = await api.post<{ id: string }>('/charges', { client_id: client, project_id: l.o.project_id, from_time: true, entry_ids: l.o.pv!.entry_ids,
          amount: Math.round(l.quantity * l.unit_price), description: l.description })
        made.push(ch.id)
      }
      // שורות נוספות באותה דרישה: חיוב משלהן, כדי שגם הן ייכנסו ליתרה
      const extra = parsed.filter(l => l.description || l.unit_price)
      const extraSum = extra.reduce((t, l) => t + Math.round(l.quantity * l.unit_price), 0)
      if (made.length && asCharge && extraSum > 0) {
        const ch = await api.post<{ id: string }>('/charges', { client_id: client, project_id: project || null, amount: extraSum,
          description: extra.map(l => l.description).join(', ').slice(0, 300) })
        made.push(ch.id)
      }
    } catch (e) {
      await Promise.all(made.map(id => api.del(`/charges/${id}`).catch(() => {})))
      setError(msg(e)); setBusy(false); return
    }
    const linked = chargeIds?.length ? chargeIds : made
    try {
      const d = await api.post<Doc>('/documents', {
        type, client_id: client, project_id: project || null, lines, date: docDate, due_date: type === 'payment_request' && due ? due : null,
        description: description.trim() || null, payment: type === 'receipt' ? { method } : undefined,
        request_id: requestId, payment_id: paymentId, ...(type === 'receipt' && covers.length ? { payment_ids: covers } : {}), send_email: send, email: send ? email.trim() : null,
        ...(type === 'payment_request' ? linked.length ? { charge_ids: linked, as_charge: false, ...(!chargeIds?.length && !asCharge ? { allow_mismatch: true } : {}) } : { as_charge: asCharge } : {}),
      })
      bump(); toast(`הופקה ${DOC_TYPES[d.sumit_type] ?? 'מסמך'} מס׳ ${d.number ?? ''}${send ? ' ונשלחה במייל' : ''}`)
      onDone?.(d); onClose()
    } catch (e) {
      if (made.length) { await Promise.all(made.map(id => api.del(`/charges/${id}`).catch(() => {}))); bump() }
      setError(msg(e))
    } finally { setBusy(false) }
  }

  return (
    <Modal title={requestId ? 'קבלה על דרישת תשלום' : paymentId ? 'קבלה על תשלום' : 'מסמך חדש בסאמיט'} onClose={onClose} wide>
      <FormShell onSubmit={submit} busy={busy} error={error} onCancel={onClose} submit={`הפקה בסאמיט · ${money(total)}`}>
        {linesLocked && <p className="mute doc-note">דרישת תשלום על החיוב שנרשם. הכמויות והמחירים נעולים, כדי שהסכום בסאמיט יהיה הסכום שביתרה. אפשר לשנות תיאור.</p>}
        {!locked && !linesLocked && (
          <div className="seg" style={{ marginBottom: 12 }} role="radiogroup" aria-label="סוג מסמך">
            {(Object.keys(ISSUE_TYPES) as DocIssueType[]).map(k =>
              <button key={k} type="button" role="radio" aria-checked={type === k} aria-pressed={type === k} onClick={() => setType(k)}>{ISSUE_TYPES[k]}</button>)}
          </div>
        )}
        <div className="fields2">
          <div className="field"><span>לקוח</span>
            <Combo items={clientItems(clients.data)} value={client} ariaLabel="לקוח" placeholder="הקלידו שם לקוח…"
              onChange={id => { setClient(id); setProject('') }} />
          </div>
          <div className="field"><span>פרויקט</span>
            <Combo items={projectItems(projects.data, client || null)} value={project} none="בלי פרויקט" ariaLabel="פרויקט" placeholder="הקלידו שם פרויקט…"
              onChange={(id) => { setProject(id); const p = projects.data?.find(x => x.id === id); if (p && !client) setClient(p.client_id) }} />
          </div>
        </div>

        {type === 'payment_request' && (billable.length > 0 || unpriced.length > 0) && (
          <div className="doc-open" role="group" aria-label="שעות שעוד לא חויבו">
            <b>ללקוח יש עבודה שעוד לא חויבה</b>
            <ul>{(open ?? []).map(o => <li key={o.project_id ?? 'none'}>{o.title ?? 'בלי פרויקט'} · <span className="num">{fmtHours(o.seconds)}</span>
              {o.pv && billable.includes(o) ? <> · {money(o.pv.amount)}</> : <span className="mute"> · {o.pv ? 'אין תעריף לשעה' : 'לפי שיר או מחיר כולל'}, מחייבים דרך הפרויקט</span>}</li>)}</ul>
            {billable.length > 0 && <div className="seg" role="radiogroup" aria-label="מה לעשות עם השעות">
              <button type="button" role="radio" aria-checked={hoursChoice === 'include'} aria-pressed={hoursChoice === 'include'} onClick={() => setHoursChoice('include')}>לחייב אותן בדרישה הזו</button>
              <button type="button" role="radio" aria-checked={hoursChoice === 'leave'} aria-pressed={hoursChoice === 'leave'} onClick={() => setHoursChoice('leave')}>הדרישה על משהו אחר</button>
            </div>}
            {hoursChoice === 'include' && <small className="mute">השעות ייכנסו כשורות במסמך ויסומנו "חויב". לעיגול שעות, משתמשים ב"לחיוב" בכרטיס הלקוח.</small>}
            {hoursChoice === 'leave' && <small className="mute">השעות יישארו פתוחות ב"עבודה שלא חויבה".</small>}
          </div>
        )}
        {hoursLines.length > 0 && <table className="doc-lines doc-hours"><tbody>{hoursLines.map(l => <tr key={l.o.project_id ?? 'none'}>
          <td>{l.description}</td><td className="num">{l.quantity.toLocaleString('he-IL')}</td><td className="num">{fromAgorot(l.unit_price)}</td>
          <td className="amt">{money(Math.round(l.quantity * l.unit_price))}</td><td /></tr>)}</tbody></table>}
        <table className="doc-lines">
          <thead><tr><th>תיאור</th><th>כמות</th><th>מחיר ליחידה (₪)</th><th>סה״כ</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.key}>
                <td><input value={r.description} maxLength={300} aria-label={`תיאור שורה ${i + 1}`} onChange={e => setRow(r.key, { description: e.target.value })} placeholder="למשל: הקלטה ועריכה, שיר אחד" /></td>
                <td><input className="num" inputMode="decimal" readOnly={linesLocked} value={r.quantity} aria-label={`כמות שורה ${i + 1}`} onChange={e => setRow(r.key, { quantity: e.target.value })} /></td>
                <td><input className="num" inputMode="decimal" readOnly={linesLocked} value={r.price} aria-label={`מחיר שורה ${i + 1}`} onChange={e => setRow(r.key, { price: e.target.value })} /></td>
                <td className="amt">{money(Math.round(parsed[i].quantity * parsed[i].unit_price))}</td>
                <td>{rows.length > 1 && !linesLocked && <button className="btn small ghost" type="button" aria-label="מחיקת שורה" onClick={() => setRows(rs => rs.filter(x => x.key !== r.key))}>✕</button>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={3}>
            {!linesLocked && <button className="btn small" type="button" onClick={() => setRows(rs => [...rs, toRow({ description: '', quantity: 1, unit_price: 0 })])}>+ שורה</button>}
            {!linesLocked && !!products.data?.length && (
              <select className="doc-prod" value="" aria-label="הוספה מהמחירון" onChange={e => addProduct(e.target.value)}>
                <option value="">+ מהמחירון…</option>
                {products.data.map(p => <option key={p.id} value={p.id}>{p.name} · {money(p.price)}</option>)}
              </select>
            )}
          </td><td className="amt"><b>{money(total)}</b></td><td /></tr></tfoot>
        </table>

        <div className="fields2">
          <label className="field"><span>{type === 'receipt' ? 'תאריך התשלום' : 'תאריך המסמך'}</span><input type="date" value={docDate} onChange={e => setDocDate(e.target.value)} /></label>
          {type === 'receipt' && (
            <label className="field"><span>אמצעי תשלום</span>
              <select value={method} onChange={e => setMethod(e.target.value as PayMethod)}>{Object.entries(PAY_METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </label>
          )}
          {type === 'payment_request' && <label className="field"><span>לתשלום עד (רשות)</span><input type="date" value={due} onChange={e => setDue(e.target.value)} /></label>}
        </div>
        <label className="field"><span>הערה במסמך (רשות)</span><input value={description} maxLength={300} onChange={e => setDescription(e.target.value)} /></label>
        {type === 'payment_request' && (chargeIds?.length
          ? <p className="mute doc-note">הדרישה מתקשרת לחיוב שנרשם עכשיו. היתרה לגבייה לא משתנה.</p>
          : <label className="check"><input type="checkbox" checked={asCharge} onChange={e => setAsCharge(e.target.checked)} />
              לרשום גם כחיוב ביתרה לגבייה{!asCharge && <small className="mute"> (בלי: הדרישה לא תופיע ביתרה)</small>}</label>)}
        {type === 'receipt' && !locked && clientUnrec.length > 0 && (
          <div className="doc-open" role="group" aria-label="תשלומים שהקבלה מכסה">
            <b>תשלומים שנרשמו ועוד אין עליהם קבלה</b>
            {clientUnrec.map(p => <label key={p.id} className="check"><input type="checkbox" checked={covers.includes(p.id)}
              onChange={e => setCovers(cs => e.target.checked ? [...cs, p.id] : cs.filter(x => x !== p.id))} />
              {date(p.paid_at)} · {PAY_METHODS[p.method]} · <b className="num">{money(p.amount)}</b></label>)}
            <small className="mute">{covers.length
              ? `הקבלה תכסה את התשלומים שסומנו (${money(clientUnrec.filter(p => covers.includes(p.id)).reduce((t, p) => t + p.amount, 0))}), ולא יירשם תשלום נוסף.`
              : 'אם הקבלה על תשלום שכבר נרשם, סמנו אותו כאן כדי שלא ייספר פעמיים.'}</small>
          </div>
        )}
        {type === 'receipt' && !paymentId && !covers.length && <p className="mute doc-note">הקבלה נרשמת גם כתשלום ומורידה את היתרה לגבייה.</p>}
        {type === 'quote' && <p className="mute doc-note">הצעת מחיר לא משנה את היתרה לגבייה.</p>}
        <label className="check"><input type="checkbox" checked={send} onChange={e => setSend(e.target.checked)} />לשלוח ללקוח במייל מסאמיט</label>
        {send && <label className="field"><span>כתובת מייל</span><input type="email" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} /></label>}
      </FormShell>
    </Modal>
  )
}

// ---------------- טבלת מסמכים ----------------

/** פותח קבלה על דרישת תשלום: השורות של הדרישה, ואם אין (מסמך שיובא) שורה אחת בסכום */
async function receiptLinesFor(d: Doc): Promise<DocLineInput[]> {
  const full = await api.get<Doc & { lines: DocLine[] }>(`/documents/${d.id}`)
  if (full.lines.length) return full.lines.map(l => ({ description: l.description, quantity: l.quantity, unit_price: l.unit_price }))
  return [{ description: d.description || `לפי דרישת תשלום מס׳ ${d.number ?? ''}`, quantity: 1, unit_price: d.amount }]
}

/** סכום חיוב בכרטסת: דרישת תשלום פעילה, או קבלת זיכוי שמחזירה תשלום */
const docDebit = (d: Doc) => d.is_draft || d.cancelled_at ? 0 : d.sumit_type === 13 ? d.amount : 0
/** סכום תשלום בכרטסת: קבלה (פחות זיכוי) */
const docCredit = (d: Doc) => docIncome(d)

export function DocTable({ docs, showClient = true, empty = 'אין מסמכים.', ledger = false }: { docs: Doc[] | null; showClient?: boolean; empty?: string; ledger?: boolean }) {
  const { bump, toast, fail, go } = useStore()
  const [receipt, setReceipt] = useState<{ doc: Doc; lines: DocLineInput[] } | null>(null)
  const [assign, setAssign] = useState<Doc | null>(null)
  if (!docs) return <div className="mute">טוען…</div>
  if (!docs.length) return <div className="empty">{empty}</div>
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); bump(); toast(ok) } catch (e) { fail(e) } }
  return (
    <>
      <table className="list docs">
        <thead><tr><th>תאריך</th><th>מסמך</th>{showClient && <th>לקוח</th>}<th>פרויקט</th>{ledger ? <><th>חיוב (דרישה)</th><th>תשלום (קבלה)</th></> : <th>סכום</th>}<th>מצב</th><th /></tr></thead>
        <tbody>{docs.map(d => {
          const inc = docIncome(d)
          const st = docStatus(d)
          return (
            <tr key={d.id} className={d.cancelled_at ? 'cancelled' : undefined}>
              <td className="nowrap">{ymdShow(d.doc_date)}</td>
              <td><b>{DOC_TYPES[d.sumit_type] ?? 'מסמך'}</b> <span className="num mute">{d.number ?? ''}</span>
                {d.description && <div className="mute doc-desc">{d.description}</div>}</td>
              {showClient && <td>{d.client_id
                ? <button className="linkish" type="button" onClick={() => go({ page: 'client', clientId: d.client_id! })}>{d.client_name}</button>
                : <span className="mute">{d.customer_name ?? '—'}</span>}</td>}
              <td>{d.project_id ? <button className="linkish" type="button" onClick={() => go({ page: 'project', projectId: d.project_id! })}>{d.project_title}</button> : ''}</td>
              {ledger ? <>
                <td className="amt">{docDebit(d) ? money(docDebit(d)) : d.sumit_type === 12 ? <span className="mute">{money(d.amount)}</span> : ''}</td>
                <td className={`amt${inc < 0 ? ' neg' : ''}`}>{inc ? `${inc < 0 ? '−' : ''}${money(Math.abs(inc))}` : ''}</td>
              </> : <td className={`amt${inc < 0 ? ' neg' : ''}`}>{inc < 0 ? '−' : ''}{money(d.amount)}</td>}
              <td>{st && <span className={`pill${docOpen(d) ? ' warn' : ''}`}>{st}</span>}</td>
              <td className="nowrap">
                {d.sumit_id && <a className="btn small ghost" href={`/api/documents/${d.id}/pdf`} target="_blank" rel="noopener">PDF</a>}
                {!d.client_id && <button className="btn small" type="button" onClick={() => setAssign(d)}>שיוך</button>}
                {d.client_id && !d.project_id && <button className="btn small ghost" type="button" onClick={() => setAssign(d)}>פרויקט</button>}
                {docOpen(d) && d.client_id && <button className="btn small primary" type="button" onClick={async () => { try { setReceipt({ doc: d, lines: await receiptLinesFor(d) }) } catch (e) { fail(e) } }}>הפקת קבלה</button>}
                {docOpen(d) && <button className="btn small ghost" type="button" onClick={() => confirm('לסמן את הדרישה כסגורה? (למשל כשהקבלה הופקה ישירות בסאמיט)') && act(() => api.post(`/documents/${d.id}/close`), 'הדרישה סומנה כסגורה')}>סגירה</button>}
                {d.sumit_type === 13 && !docOpen(d) && d.closed_at && !d.is_closed && <button className="btn small ghost" type="button" onClick={() => act(() => api.post(`/documents/${d.id}/close`, { reopen: true }), 'הדרישה נפתחה מחדש')}>פתיחה</button>}
                {d.sumit_id && !d.cancelled_at && [1, 2, 12, 13].includes(d.sumit_type) && <button className="btn small ghost" type="button" onClick={() => {
                  const to = prompt('לשלוח לכתובת (ריק = המייל של הלקוח):', '')
                  if (to === null) return
                  act(() => api.post(`/documents/${d.id}/send`, { email: to.trim() || null }), 'המסמך נשלח במייל')
                }}>מייל</button>}
                {(d.sumit_type === 1 || d.sumit_type === 2) && !d.cancelled_at && <button className="btn small ghost danger" type="button" onClick={() => {
                  const reason = prompt(`ביטול ${DOC_TYPES[d.sumit_type]} מס׳ ${d.number}: סאמיט יפיק מסמך ביטול, וההכנסה תרד ב-${money(d.amount)}. זה לא הפיך.\nמה סיבת הביטול?`)
                  if (!reason?.trim()) return
                  act(() => api.post(`/documents/${d.id}/cancel`, { reason: reason.trim() }), 'הקבלה בוטלה')
                }}>ביטול</button>}
              </td>
            </tr>
          )
        })}</tbody>
        {ledger && <tfoot><tr>
          <td colSpan={showClient ? 4 : 3}><b>סה״כ</b></td>
          <td className="amt"><b>{money(docs.reduce((t, d) => t + docDebit(d), 0))}</b></td>
          <td className="amt"><b>{money(docs.reduce((t, d) => t + docCredit(d), 0))}</b></td>
          <td colSpan={2} />
        </tr></tfoot>}
      </table>
      {receipt && <DocumentForm clientId={receipt.doc.client_id} projectId={receipt.doc.project_id} requestId={receipt.doc.id} lines={receipt.lines}
        description={receipt.doc.number ? `על דרישת תשלום מס׳ ${receipt.doc.number}` : undefined} onClose={() => setReceipt(null)} />}
      {assign && <AssignForm doc={assign} onClose={() => setAssign(null)} />}
    </>
  )
}

/** שיוך מסמך (למשל מסמך שהופק ישירות בסאמיט) ללקוח ולפרויקט */
function AssignForm({ doc, onClose }: { doc: Doc; onClose(): void }) {
  const { bump, toast } = useStore()
  const clients = useData<ClientSummary[]>('/clients')
  const projects = useProjects()
  const [client, setClient] = useState(doc.client_id ?? '')
  const [project, setProject] = useState(doc.project_id ?? '')
  const [all, setAll] = useState(!doc.client_id)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    if (!client) { setError('צריך לבחור לקוח'); return }
    setBusy(true); setError(null)
    try {
      await api.patch(`/documents/${doc.id}`, { client_id: client, project_id: project || null, link_customer: all })
      bump(); toast('המסמך שויך'); onClose()
    } catch (e) { setError(msg(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title={`שיוך ${DOC_TYPES[doc.sumit_type] ?? 'מסמך'} ${doc.number ?? ''}`} onClose={onClose}>
      <FormShell onSubmit={save} busy={busy} error={error} onCancel={onClose}>
        {doc.customer_name && <p className="mute" style={{ marginTop: 0 }}>בסאמיט: {doc.customer_name} · {money(doc.amount)} · {ymdShow(doc.doc_date)}</p>}
        <div className="field"><span>לקוח</span><Combo items={clientItems(clients.data)} value={client} ariaLabel="לקוח" onChange={id => { setClient(id); setProject('') }} /></div>
        <div className="field"><span>פרויקט</span><Combo items={projectItems(projects.data, client || null)} value={project} none="בלי פרויקט" ariaLabel="פרויקט" onChange={setProject} /></div>
        {!doc.client_id && doc.sumit_customer_id && <label className="check"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />
          לחבר את הלקוח הזה ללקוח בסאמיט, ולשייך אליו גם את שאר המסמכים שלו</label>}
      </FormShell>
    </Modal>
  )
}

// ---------------- הוצאה ----------------

/** מקטין תמונה של חשבונית (עד 1800 פיקסלים, JPEG) כדי שתיכנס למסד */
async function shrinkImage(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new ApiError('לא הצלחנו לקרוא את התמונה', 400)); i.src = url })
    const k = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight))
    const cv = document.createElement('canvas')
    cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k)
    const ctx = cv.getContext('2d')!
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(img, 0, 0, cv.width, cv.height)
    return await new Promise<Blob>((ok, bad) => cv.toBlob(b => (b ? ok(b) : bad(new ApiError('לא הצלחנו לכווץ את התמונה', 400))), 'image/jpeg', .82))
  } finally { URL.revokeObjectURL(url) }
}

async function uploadExpenseFile(id: string, file: File) {
  let blob: Blob = file, type = file.type
  if (type.startsWith('image/') && (file.size > 600_000 || !['image/jpeg', 'image/png', 'image/webp'].includes(type))) { blob = await shrinkImage(file); type = 'image/jpeg' }
  if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(type)) throw new ApiError('אפשר לצרף PDF או תמונה', 400)
  if (blob.size > 1_900_000) throw new ApiError('הקובץ גדול מדי (עד 1.9MB)', 400)
  const res = await busy.track(fetch(`/api/expenses/${id}/file`, { method: 'PUT', body: blob, headers: { 'Content-Type': type, 'X-File-Name': encodeURIComponent(file.name) }, credentials: 'same-origin' }))
  if (!res.ok) throw new ApiError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'העלאת הקובץ נכשלה', res.status)
}

export function ExpenseForm({ expense, projectId, onClose }: { expense?: Expense; projectId?: string | null; onClose(): void }) {
  const { bump, toast } = useStore()
  const projects = useProjects()
  const [v, setV] = useState({
    category: expense?.category ?? 'equipment', vendor: expense?.vendor ?? '', amount: fromAgorot(expense?.amount), vat: fromAgorot(expense?.vat_amount),
    date: expense ? israelDate(new Date(expense.spent_at)) : israelDate(), notes: expense?.notes ?? '', project: expense?.project_id ?? projectId ?? '',
  })
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV(s => ({ ...s, [k]: e.target.value }))
  const save = async () => {
    setError(null)
    const amount = toAgorot(v.amount)
    if (!amount || amount <= 0) { setError('צריך סכום'); return }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) { setError('צריך תאריך'); return }
    setBusy(true)
    try {
      // שעה 12:00 בישראל, כדי שהתאריך לא יזוז בגלל אזור זמן
      const spent_at = new Date(israelMidnightUtc(v.date).getTime() + 12 * 3600e3).toISOString()
      const body = { category: v.category, vendor: v.vendor.trim() || null, amount, vat_amount: toAgorot(v.vat), spent_at, notes: v.notes.trim() || null, project_id: v.project || null }
      const saved = expense ? await api.patch<Expense>(`/expenses/${expense.id}`, body) : await api.post<Expense>('/expenses', body)
      if (file) {
        try { await uploadExpenseFile(saved.id, file) } catch (e) { bump(); setError(`ההוצאה נשמרה, אבל הקובץ לא: ${msg(e)}`); return }
      }
      bump(); toast(expense ? 'ההוצאה עודכנה' : `נרשמה הוצאה של ${money(amount)}`); onClose()
    } catch (e) { setError(msg(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title={expense ? 'עריכת הוצאה' : 'הוצאה חדשה'} onClose={onClose}>
      <FormShell onSubmit={save} busy={busy} error={error} onCancel={onClose}>
        <div className="fields2">
          <label className="field"><span>קטגוריה</span>
            <select value={v.category} onChange={set('category')}>{Object.entries(EXPENSE_CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="field"><span>ספק</span><input value={v.vendor} onChange={set('vendor')} /></label>
          <label className="field"><span>סכום כולל (₪)</span><input inputMode="decimal" value={v.amount} onChange={set('amount')} /></label>
          <label className="field"><span>תאריך</span><input type="date" value={v.date} onChange={set('date')} /></label>
        </div>
        <div className="field"><span>פרויקט (רשות)</span>
          <Combo items={projectItems(projects.data)} value={v.project} none="בלי פרויקט" ariaLabel="פרויקט" onChange={id => setV(s => ({ ...s, project: id }))} /></div>
        <label className="field"><span>הערה</span><input value={v.notes} onChange={set('notes')} /></label>
        <div className="field"><span>חשבונית (PDF או תמונה)</span>
          <div className="row">
            <label className="btn small" style={{ cursor: 'pointer' }}>{file ? 'החלפת קובץ' : expense?.has_file ? 'החלפת הקובץ הקיים' : 'בחירת קובץ'}
              <input type="file" accept="application/pdf,image/*" hidden onChange={e => { setFile(e.target.files?.[0] ?? null); e.target.value = '' }} /></label>
            {file ? <span className="mute">{file.name}</span>
              : expense?.has_file ? <a className="linkish" href={`/api/expenses/${expense.id}/file`} target="_blank" rel="noopener">{expense.file_name ?? 'הקובץ המצורף'}</a> : null}
          </div>
        </div>
      </FormShell>
    </Modal>
  )
}

// ---------------- משיכת שכר ויתרת בנק ----------------

export function DrawForm({ draw, defaultAmount, onClose }: { draw?: OwnerDraw; defaultAmount?: number; onClose(): void }) {
  const { bump, toast } = useStore()
  const [amount, setAmount] = useState(fromAgorot(draw?.amount ?? (defaultAmount || null)))
  const [d, setD] = useState(draw?.drawn_at ?? israelDate())
  const [notes, setNotes] = useState(draw?.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    const a = toAgorot(amount)
    if (!a || a <= 0) { setError('צריך סכום'); return }
    setBusy(true); setError(null)
    try {
      const body = { amount: a, drawn_at: d, notes: notes.trim() || null }
      if (draw) await api.patch(`/draws/${draw.id}`, body); else await api.post('/draws', body)
      bump(); toast(draw ? 'המשיכה עודכנה' : `נרשמה משיכה של ${money(a)}`); onClose()
    } catch (e) { setError(msg(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title={draw ? 'עריכת משיכת שכר' : 'משיכת שכר'} onClose={onClose}>
      <FormShell onSubmit={save} busy={busy} error={error} onCancel={onClose}>
        <p className="mute" style={{ marginTop: 0 }}>משיכה לא יורדת מהרווח, אבל יורדת מהיתרה בחשבון העסק.</p>
        <div className="fields2">
          <label className="field"><span>סכום (₪)</span><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
          <label className="field"><span>תאריך</span><input type="date" value={d} onChange={e => setD(e.target.value)} /></label>
        </div>
        <label className="field"><span>הערה</span><input value={notes} onChange={e => setNotes(e.target.value)} /></label>
      </FormShell>
    </Modal>
  )
}

export function BankForm({ current, onClose }: { current: number | null; onClose(): void }) {
  const { bump, toast } = useStore()
  const [amount, setAmount] = useState(current != null ? fromAgorot(current) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    const a = toAgorot(amount)
    if (a == null) { setError('צריך סכום'); return }
    setBusy(true); setError(null)
    try { await api.put('/finance/bank', { balance: a, date: israelDate() }); bump(); toast('היתרה עודכנה'); onClose() } catch (e) { setError(msg(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title="היתרה בחשבון העסק" onClose={onClose}>
      <FormShell onSubmit={save} busy={busy} error={error} onCancel={onClose}>
        <p className="mute" style={{ marginTop: 0 }}>כמה יש היום בחשבון לפי הבנק. מכאן והלאה המערכת מוסיפה קבלות ומורידה הוצאות ומשיכות.</p>
        <label className="field"><span>יתרה היום (₪)</span><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} autoFocus /></label>
      </FormShell>
    </Modal>
  )
}

// ---------------- תשלומים ישנים בלי קבלה ----------------

export function UnreceiptedTable() {
  const { bump, toast, fail } = useStore()
  const list = useData<Payment[]>('/finance/unreceipted')
  const [pay, setPay] = useState<Payment | null>(null)
  if (!list.data) return <div className="mute">טוען…</div>
  if (!list.data.length) return <div className="empty">אין תשלומים בלי קבלה.</div>
  return (
    <>
      <p className="mute" style={{ marginTop: 0 }}>תשלומים שנרשמו ידנית לפני החיבור לסאמיט. הם לא נספרים כהכנסה עד שמופקת עליהם קבלה.</p>
      <table className="list">
        <thead><tr><th>תאריך</th><th>לקוח</th><th>אמצעי</th><th>סכום</th><th>הערה</th><th /></tr></thead>
        <tbody>{list.data.map(p => (
          <tr key={p.id}><td>{date(p.paid_at)}</td><td>{p.client_name ?? '—'}</td><td>{PAY_METHODS[p.method]}</td><td className="amt">{money(p.amount)}</td><td>{p.notes}</td>
            <td className="nowrap">
              {p.client_id && <button className="btn small primary" type="button" onClick={() => setPay(p)}>הפקת קבלה</button>}
              <button className="btn small ghost" type="button" onClick={async () => { try { await api.post(`/finance/unreceipted/${p.id}`, {}); bump(); toast('סומן כמטופל') } catch (e) { fail(e) } }}>סימון כמטופל</button>
            </td></tr>
        ))}</tbody>
      </table>
      {pay && <DocumentForm clientId={pay.client_id} projectId={pay.project_id} paymentId={pay.id}
        payment={{ method: pay.method, date: israelDate(new Date(pay.paid_at)) }}
        lines={[{ description: pay.notes || 'תשלום', quantity: 1, unit_price: pay.amount }]} onClose={() => setPay(null)} />}
    </>
  )
}

// ---------------- דוח עבודה ----------------

type Rounding = 'exact' | 'half' | 'hour' | 'none'
const ROUNDING: Record<Rounding, string> = { exact: 'מדויק', half: 'עיגול לחצי שעה', hour: 'עיגול לשעה', none: 'בלי שעות' }
/** שניות → שעות לתצוגה לפי העיגול שנבחר */
function roundHours(sec: number, r: Rounding): number {
  const h = sec / 3600
  return r === 'half' ? Math.round(h * 2) / 2 : r === 'hour' ? Math.round(h) : Math.round(h * 100) / 100
}
const hStr = (h: number) => h.toLocaleString('he-IL', { maximumFractionDigits: 2 })

/** בחירת לקוח/פרויקט, טווח ועיגול, ואז דף מעוצב להדפסה או ל-PDF, וגם קובץ CSV */
export function WorkReportDialog({ clientId, projectId, from: from0, to: to0, onClose }: { clientId?: string | null; projectId?: string | null; from?: string; to?: string; onClose(): void }) {
  const clients = useData<ClientSummary[]>('/clients')
  const projects = useProjects()
  const [client, setClient] = useState(clientId ?? '')
  const [project, setProject] = useState(projectId ?? '')
  const [from, setFrom] = useState(from0 ?? '')
  const [to, setTo] = useState(to0 ?? '')
  const [round, setRound] = useState<Rounding>('half')
  const [withSessions, setWithSessions] = useState(true)
  const [withDocs, setWithDocs] = useState(true)
  const [report, setReport] = useState<WorkReport | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const make = async () => {
    if (!client && !project) { setError('צריך לבחור לקוח או פרויקט'); return }
    setBusy(true); setError(null)
    const q = new URLSearchParams()
    if (project) q.set('project_id', project); else q.set('client_id', client)
    if (from) q.set('from', from); if (to) q.set('to', to)
    try { setReport(await api.get<WorkReport>(`/finance/work-report?${q}`)) } catch (e) { setError(msg(e)) } finally { setBusy(false) }
  }
  if (report) return <WorkReportSheet report={report} round={round} withSessions={withSessions} withDocs={withDocs} onClose={() => setReport(null)} />
  return (
    <Modal title="דוח עבודה" onClose={onClose}>
      <FormShell onSubmit={make} busy={busy} error={error} onCancel={onClose} submit="הצגת הדוח">
        <div className="field"><span>לקוח</span><Combo items={clientItems(clients.data)} value={client} ariaLabel="לקוח" onChange={id => { setClient(id); setProject('') }} /></div>
        <div className="field"><span>פרויקט (רשות)</span><Combo items={projectItems(projects.data, client || null)} value={project} none="כל הפרויקטים" ariaLabel="פרויקט"
          onChange={id => { setProject(id); const p = projects.data?.find(x => x.id === id); if (p) setClient(p.client_id) }} /></div>
        <div className="fields2">
          <label className="field"><span>מתאריך (רשות)</span><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
          <label className="field"><span>עד תאריך (רשות)</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        </div>
        <div className="field"><span>שעות בדוח</span>
          <div className="seg">{(Object.keys(ROUNDING) as Rounding[]).map(k => <button key={k} type="button" aria-pressed={round === k} onClick={() => setRound(k)}>{ROUNDING[k]}</button>)}</div>
        </div>
        <label className="check"><input type="checkbox" checked={withSessions} onChange={e => setWithSessions(e.target.checked)} />רשימת הסשנים</label>
        <label className="check"><input type="checkbox" checked={withDocs} onChange={e => setWithDocs(e.target.checked)} />מסמכים ותשלומים</label>
      </FormShell>
    </Modal>
  )
}

function WorkReportSheet({ report: r, round, withSessions, withDocs, onClose }: { report: WorkReport; round: Rounding; withSessions: boolean; withDocs: boolean; onClose(): void }) {
  useEffect(() => { document.body.classList.add('printing-report'); return () => document.body.classList.remove('printing-report') }, [])
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [onClose])
  const showHours = round !== 'none'
  const sessions = r.sessions.map(s => ({ ...s, h: roundHours(s.seconds, round) }))
  const byKind = useMemo(() => {
    const m = new Map<string, number>()
    for (const s of sessions) m.set(s.kind, (m.get(s.kind) ?? 0) + s.h)
    return [...m.entries()]
  }, [sessions])
  const totalH = sessions.reduce((t, s) => t + s.h, 0)
  const docs = r.documents.filter(d => [1, 2, 6, 7, 12, 13].includes(d.sumit_type))
  const paid = docs.reduce((t, d) => t + docIncome(d), 0)
  const open = docs.filter(docOpen).reduce((t, d) => t + d.amount, 0)
  const title = r.project ? `${r.client.name} · ${r.project.title}` : r.client.name
  const period = r.from || r.to ? `${r.from ? ymdShow(r.from) : 'מההתחלה'} עד ${r.to ? ymdShow(r.to) : 'היום'}` : 'כל התקופה'

  const csv = () => {
    const esc = (x: unknown) => `"${String(x ?? '').replace(/"/g, '""')}"`
    const lines: string[] = [[`דוח עבודה`, title, period].map(esc).join(',')]
    if (withSessions) {
      lines.push('', ['תאריך', 'סוג', 'פרויקט', showHours ? 'שעות' : '', 'הערה'].map(esc).join(','))
      for (const s of sessions) lines.push([ymdShow(israelDate(new Date(s.started_at))), workKind(s.kind).label, s.project_title, showHours ? s.h : '', s.notes].map(esc).join(','))
      if (showHours) lines.push(['', 'סה״כ', '', totalH, ''].map(esc).join(','))
    }
    if (withDocs) {
      lines.push('', ['תאריך', 'מסמך', 'מספר', 'סכום', 'מצב'].map(esc).join(','))
      for (const d of docs) lines.push([ymdShow(d.doc_date), DOC_TYPES[d.sumit_type], d.number, (docIncome(d) < 0 ? -d.amount : d.amount) / 100, docStatus(d)].map(esc).join(','))
    }
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `דוח עבודה - ${title}.csv`; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }

  return createPortal(
    <div className="report-sheet" role="dialog" aria-modal="true" aria-label="דוח עבודה">
      <div className="report-tools no-print">
        <button className="btn ghost" type="button" onClick={onClose}>→ חזרה</button>
        <span className="spacer" />
        <button className="btn" type="button" onClick={csv}>ייצוא ל-Excel (CSV)</button>
        <button className="btn primary" type="button" onClick={() => print()}>הדפסה / PDF</button>
      </div>
      <article className="report-page">
        <header>
          <img src="/logo.png" alt="" width={56} height={56} />
          <div><h1>דוח עבודה</h1><div className="mute">האולפן של שימי · הופק ב-{date(r.generated_at)}</div></div>
        </header>
        <section className="report-meta">
          <div><small>לקוח</small><b>{r.client.name}</b>{(r.client.phone || r.client.email) && <span className="mute">{[r.client.phone, r.client.email].filter(Boolean).join(' · ')}</span>}</div>
          {r.project && <div><small>פרויקט</small><b>{r.project.title}</b></div>}
          <div><small>תקופה</small><b>{period}</b></div>
        </section>
        {showHours && withSessions && sessions.length > 0 && (
          <section className="report-totals">
            {byKind.map(([k, h]) => <div key={k}><small>{workKind(k as never).label}</small><b>{hStr(h)} ש׳</b></div>)}
            <div><small>סה״כ שעות</small><b>{hStr(totalH)} ש׳</b></div>
          </section>
        )}
        {withSessions && (
          <section>
            <h2>סשנים</h2>
            {sessions.length ? (
              <table className="list"><thead><tr><th>תאריך</th><th>סוג</th>{!r.project && <th>פרויקט</th>}{showHours && <th>שעות</th>}<th>הערה</th></tr></thead>
                <tbody>{sessions.map(s => <tr key={s.id}><td>{date(s.started_at)}</td><td>{workKind(s.kind).label}</td>{!r.project && <td>{s.project_title ?? ''}</td>}
                  {showHours && <td className="num">{hStr(s.h)}</td>}<td>{s.notes ?? ''}</td></tr>)}</tbody></table>
            ) : <p className="mute">אין סשנים בתקופה הזו.</p>}
          </section>
        )}
        {withDocs && (
          <section>
            <h2>מסמכים ותשלומים</h2>
            {docs.length ? (
              <table className="list"><thead><tr><th>תאריך</th><th>מסמך</th><th>מספר</th><th>סכום</th><th>מצב</th></tr></thead>
                <tbody>{docs.map(d => <tr key={d.id}><td>{ymdShow(d.doc_date)}</td><td>{DOC_TYPES[d.sumit_type]}</td><td className="num">{d.number ?? ''}</td>
                  <td className="amt">{docIncome(d) < 0 ? '−' : ''}{money(d.amount)}</td><td>{docStatus(d)}</td></tr>)}</tbody></table>
            ) : <p className="mute">אין מסמכים בתקופה הזו.</p>}
            <div className="report-totals"><div><small>שולם (קבלות)</small><b>{money(paid)}</b></div>{open > 0 && <div><small>פתוח לתשלום</small><b>{money(open)}</b></div>}</div>
          </section>
        )}
      </article>
    </div>,
    document.body,
  )
}

// ---------------- כרטסת לקוח ----------------

/** לשונית הכספים בכרטיס הלקוח: סיכום, כל המסמכים, הפקת מסמך ודוח עבודה */
export function ClientFinance({ clientId, projectId, sumitId }: { clientId: string; projectId?: string | null; sumitId?: number | null }) {
  const { bump, toast, fail } = useStore()
  const [project, setProject] = useState(projectId ?? '')
  const [busy, setBusy] = useState(false)
  const sumitAct = async (path: string, ok: string) => {
    setBusy(true)
    try { await api.post(path); bump(); toast(ok) } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const q = `client_id=${clientId}${project ? `&project_id=${project}` : ''}`
  const docs = useData<Doc[]>(`/documents?${q}`)
  const projects = useProjects()
  const [dialog, setDialog] = useState<'doc' | 'report' | null>(null)
  const list = docs.data ?? []
  const paid = list.reduce((t, d) => t + docIncome(d), 0)
  const open = list.filter(docOpen)
  const quotes = list.filter(d => d.sumit_type === 12 && !d.cancelled_at)
  const pItems = projectItems(projects.data, clientId)
  return (
    <div className="client-fin">
      <div className="ctools">
        {pItems.length > 0 && !projectId && <div style={{ minWidth: 220 }}><Combo items={pItems} value={project} none="כל הפרויקטים" ariaLabel="סינון לפי פרויקט" onChange={setProject} /></div>}
        {sumitId !== undefined && (sumitId
          ? <span className="pill ok" title="הלקוח מחובר לסאמיט. מסמכים חדשים ושינויים בפרטים מסתנכרנים">מחובר לסאמיט · {sumitId}</span>
          : <button className="btn small" type="button" disabled={busy} onClick={() => sumitAct(`/sumit/customers/push/${clientId}`, 'הלקוח נפתח בסאמיט')}>פתיחת הלקוח בסאמיט</button>)}
        <span className="spacer" />
        <button className="btn ghost" type="button" disabled={busy} onClick={() => sumitAct('/sumit/sync', 'סונכרן מסאמיט')}>סנכרון מסאמיט</button>
        <button className="btn" type="button" onClick={() => setDialog('report')}>דוח עבודה</button>
        <button className="btn primary" type="button" onClick={() => setDialog('doc')}>+ הפקת מסמך</button>
      </div>
      <div className="stats">
        <div className="stat"><small>נדרש (דרישות תשלום)</small><b>{money(list.reduce((t, d) => t + docDebit(d), 0))}</b></div>
        <div className="stat gold"><small>שולם (קבלות)</small><b>{money(paid)}</b></div>
        <div className="stat"><small>פתוח לתשלום</small><b>{money(open.reduce((t, d) => t + d.amount, 0))}</b>{open.length > 0 && <span className="mute">{open.length} דרישות</span>}</div>
        <div className="stat"><small>הצעות מחיר</small><b>{quotes.length}</b></div>
      </div>
      <DocTable docs={docs.data} showClient={false} ledger empty="עוד אין מסמכים ללקוח הזה. מסמכים מסאמיט מופיעים כאן אחרי ייבוא הלקוחות והמסמכים בהגדרות." />
      {dialog === 'doc' && <DocumentForm clientId={clientId} projectId={project || null} onClose={() => setDialog(null)} />}
      {dialog === 'report' && <WorkReportDialog clientId={clientId} projectId={project || null} onClose={() => setDialog(null)} />}
    </div>
  )
}

// ---------------- גרף חודשי ----------------

const MONTHS = ['ינו׳', 'פבר׳', 'מרץ', 'אפר׳', 'מאי', 'יוני', 'יולי', 'אוג׳', 'ספט׳', 'אוק׳', 'נוב׳', 'דצמ׳']
/** הכנסות מול הוצאות לפי חודש, ונקודת רווח. ציר הזמן מימין לשמאל */
export function MonthlyChart({ data, onPick }: { data: { month: string; income: number; expenses: number }[]; onPick?(month: string): void }) {
  if (!data.length) return null
  const W = 1200, H = 230, P = { t: 14, b: 30, s: 8 }
  const max = Math.max(1, ...data.map(d => Math.max(d.income, d.expenses)))
  const min = Math.min(0, ...data.map(d => d.income - d.expenses))
  const span = max - min
  const y = (v: number) => P.t + (max - v) / span * (H - P.t - P.b)
  const slot = (W - P.s * 2) / data.length
  const bw = Math.min(22, slot / 3)
  const x = (i: number) => W - P.s - slot * (i + .5)   // מימין לשמאל
  const years = new Set(data.map(d => d.month.slice(0, 4))).size > 1
  return (
    <svg className="mchart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="הכנסות והוצאות לפי חודש">
      <line x1={P.s} x2={W - P.s} y1={y(0)} y2={y(0)} className="axis" />
      {data.map((d, i) => {
        const p = d.income - d.expenses
        const [yy, mm] = d.month.split('-')
        return (
          <g key={d.month} className={onPick ? 'pick' : undefined} onClick={() => onPick?.(d.month)}>
            <title>{`${MONTHS[+mm - 1]} ${yy}\nהכנסות ${money(d.income)}\nהוצאות ${money(d.expenses)}\nרווח ${money(p)}`}</title>
            <rect x={x(i) - slot / 2} y={0} width={slot} height={H} className="hit" />
            <rect x={x(i) + 1} y={y(Math.max(0, d.income))} width={bw} height={Math.abs(y(0) - y(d.income))} className="inc" rx={3} />
            <rect x={x(i) - bw - 1} y={y(Math.max(0, d.expenses))} width={bw} height={Math.abs(y(0) - y(d.expenses))} className="exp" rx={3} />
            {(d.income || d.expenses) ? <circle cx={x(i)} cy={y(p)} r={3.5} className={p < 0 ? 'loss' : 'prof'} /> : null}
            <text x={x(i)} y={H - 10} textAnchor="middle" className="lbl">{MONTHS[+mm - 1]}{years ? ` ${yy.slice(2)}` : ''}</text>
          </g>
        )
      })}
    </svg>
  )
}

/** "1.5 ש׳" לשימוש חוזר */
export const fmtSeconds = fmtHours
/** טווח UTC לתאריכים (לשאילתות של הוצאות) */
export const utcRange = (from: string, to: string) => [israelMidnightUtc(from).toISOString(), israelMidnightUtc(addDays(to, 1)).toISOString()] as const
