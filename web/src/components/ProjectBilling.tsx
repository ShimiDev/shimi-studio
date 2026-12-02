// מוצרים בפרויקט, וחלון "תמחור וסגירה": שימי בוחר אילו שעות לחייב, איך לעגל ובאיזה תעריף,
// מוסיף מוצרים ושורות, ומשם רושם חיוב ו/או מפיק הצעת מחיר / דרישת תשלום.
// השעות האמיתיות מוצגות לו בלבד; ללקוח יוצאות רק השורות שנבחרו.
import { useMemo, useState } from 'react'
import { api, ApiError } from '../api'
import { useStore, useData } from '../store'
import { Modal } from './Modal'
import { Combo } from './Combo'
import { DocumentForm, type DocLineInput } from './Finance'
import { money, toAgorot, fromAgorot } from '../format'
import {
  PRODUCT_UNITS, roundSeconds, workKind,
  type BillLine, type Product, type ProjectBilling, type ProjectProduct, type RoundDir, type RoundStep, type WorkKind,
} from '../../../shared/types'

const qty = (n: number) => n.toLocaleString('he-IL', { maximumFractionDigits: 2 })
/** 5400 → "1:30" */
const hm = (s: number) => { const m = Math.round(s / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` }
/** שעות לשתי ספרות אחרי הנקודה, כמו שיופיע במסמך */
const hours2 = (s: number) => Math.round(s / 36) / 100

// ---------------- מוצרים בפרויקט ----------------
export function ProductsPanel({ projectId }: { projectId: string }) {
  const S = useStore()
  const list = useData<ProjectProduct[]>(`/project-products?project_id=${projectId}`)
  const catalog = useData<Product[]>('/products')
  const items = useMemo(() => (catalog.data ?? []).filter(p => p.active).map(p => ({
    id: p.id, label: p.name, sub: `${money(p.price)} ${PRODUCT_UNITS[p.unit]?.per ?? ''}`.trim(), search: p.category,
  })), [catalog.data])
  const rows = list.data ?? []
  const total = rows.reduce((s, r) => s + Math.round(r.quantity * r.unit_price), 0)

  const run = async (fn: () => Promise<unknown>) => { try { await fn(); list.reload(); S.bump() } catch (e) { S.fail(e) } }
  const add = (product_id: string) => run(() => api.post('/project-products', { project_id: projectId, product_id }))
  const addFree = (name: string) => run(() => api.post('/project-products', { project_id: projectId, name, unit_price: 0 }))
  const patch = (r: ProjectProduct, body: Record<string, unknown>) => run(() => api.patch(`/project-products/${r.id}`, body))

  return (
    <section className="panel pprods" aria-labelledby="pprods-h">
      <div className="tracks-head"><h4 id="pprods-h">מוצרים בפרויקט{rows.length > 0 && <small className="mute"> {rows.length}</small>}</h4>
        {total > 0 && <b className="num">{money(total)}</b>}</div>
      <Combo items={items} value="" onChange={id => id && add(id)} onCreate={addFree} createLabel={t => `+ מוצר חדש: "${t}"`}
        placeholder="+ מוצר מהמחירון, או שם חדש…" ariaLabel="הוספת מוצר לפרויקט" empty="אין במחירון. אפשר להקליד שם ולהוסיף" />
      {rows.length ? <ul className="pprod-list">
        {rows.map(r => (
          <li key={r.id} className={r.charge_id ? 'charged' : ''}>
            <span className="grow pprod-name">{r.name}</span>
            {r.charge_id ? <>
              <span className="mute num">{qty(r.quantity)} × {money(r.unit_price)}</span>
              <span className="pill ok">חויב</span>
            </> : <>
              <input className="input pprod-q num" inputMode="decimal" defaultValue={String(r.quantity)} aria-label={`כמות של ${r.name}`}
                onBlur={e => { const q = Number(e.target.value.replace(',', '.')); if (q > 0 && q !== r.quantity) patch(r, { quantity: q }); else e.target.value = String(r.quantity) }} />
              <span className="mute">×</span>
              <input className="input pprod-p num" inputMode="decimal" defaultValue={fromAgorot(r.unit_price)} aria-label={`מחיר ליחידה של ${r.name}, בשקלים`}
                onBlur={e => { const p = toAgorot(e.target.value); if (p != null && p !== r.unit_price) patch(r, { unit_price: p }); else e.target.value = fromAgorot(r.unit_price) }} />
              <button type="button" className="achip-x" aria-label={`הסרת ${r.name}`} onClick={() => run(() => api.del(`/project-products/${r.id}`))}>×</button>
            </>}
          </li>
        ))}
      </ul> : <div className="empty">אין מוצרים. מוסיפים כאן מה שנכלל בפרויקט מעבר לשעות (מאסטרינג, חבילת מיקס, ימי הקלטה).</div>}
    </section>
  )
}

// ---------------- תמחור וסגירה ----------------
type HourRow = { kind: WorkKind; seconds: number; entry_ids: string[]; on: boolean; rate: string; billed: string | null; desc: string }
type ExtraRow = { key: number; desc: string; qty: string; price: string; songs?: string[] }
let extraKey = 1

export function BillDialog({ projectId, projectTitle, clientId, itemsDone, closeDefault, onClose }: {
  projectId: string; projectTitle: string; clientId: string; itemsDone: number; closeDefault?: boolean; onClose(): void
}) {
  const S = useStore()
  const { data: b } = useData<ProjectBilling>(`/projects/${projectId}/billing`)
  const [step, setStep] = useState<RoundStep | null>(null)
  const [dir, setDir] = useState<RoundDir | null>(null)
  const [oneLine, setOneLine] = useState(false)
  const [hoursRows, setHoursRows] = useState<HourRow[] | null>(null)
  const [prodOn, setProdOn] = useState<Record<string, boolean>>({})
  const [extras, setExtras] = useState<ExtraRow[] | null>(null)
  const [close, setClose] = useState(!!closeDefault)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [doc, setDoc] = useState<{ type: 'quote' | 'payment_request'; lines: DocLineInput[]; chargeIds?: string[] } | null>(null)

  // ברירות מחדל לפי שיטת התמחור, פעם אחת כשהנתונים מגיעים
  if (b && hoursRows === null) {
    setHoursRows(b.hours.map(h => ({
      kind: h.kind, seconds: h.seconds, entry_ids: h.entry_ids, on: b.mode === 'hourly', rate: fromAgorot(b.hourly_rate), billed: null,
      desc: `${workKind(h.kind).label} · ${projectTitle}`,
    })))
    const ex: ExtraRow[] = []
    // העיגול של ההגדרות, כמו בכל שאר המסלולים. אפשר לשנות כאן לחיוב הזה
    setStep(b.round_step); setDir(b.round_dir)
    const left = (b.project_price ?? 0) - b.fixed_charged
    if (b.mode === 'fixed' && left > 0) ex.push({ key: extraKey++, desc: b.charged ? `${projectTitle} (יתרה)` : projectTitle, qty: '1', price: fromAgorot(left) })
    // רק שירים שהסתיימו ועוד לא חויבו, כדי שחיוב שני לא יספור אותם שוב
    if (b.mode === 'per_song') ex.push({ key: extraKey++, desc: `שירים · ${projectTitle}`, qty: String(b.songs_open.length || (itemsDone ? 0 : 1)), price: b.song_price ? fromAgorot(b.song_price) : '', songs: b.songs_open.map(t => t.id) })
    setExtras(ex)
    setProdOn(Object.fromEntries(b.products.map(p => [p.id, true])))
  }
  if (!b || !hoursRows || !extras || step == null || dir == null) return <Modal title="תמחור וסגירה" onClose={onClose} wide><div className="empty">טוען…</div></Modal>

  const billedOf = (h: HourRow) => (h.billed != null ? Math.round((Number(h.billed.replace(',', '.')) || 0) * 3600) : roundSeconds(h.seconds, step, dir))
  const setH = (i: number, patch: Partial<HourRow>) => setHoursRows(rs => rs!.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const setX = (k: number, patch: Partial<ExtraRow>) => setExtras(rs => rs!.map(r => (r.key === k ? { ...r, ...patch } : r)))

  // השורות שייצאו ללקוח
  const lines: BillLine[] = []
  const onHours = hoursRows.filter(h => h.on)
  // שורה אחת אפשרית רק כשלכל השעות אותו תעריף, אחרת הסכום לא יתאים למה שרואים בטבלה
  const sameRate = onHours.every(h => (toAgorot(h.rate) ?? 0) === (toAgorot(onHours[0]?.rate ?? '') ?? 0))
  if (oneLine && sameRate && onHours.length > 1) {
    const real = onHours.reduce((s, h) => s + h.seconds, 0)
    const billed = onHours.reduce((s, h) => s + billedOf(h), 0)
    const rate = toAgorot(onHours[0].rate) ?? 0
    lines.push({ type: 'hours', kinds: onHours.map(h => h.kind), entry_ids: onHours.flatMap(h => h.entry_ids), real_seconds: real, billed_seconds: billed, rate,
      description: `שעות עבודה (${onHours.map(h => workKind(h.kind).label).join(', ')}) · ${projectTitle}`, amount: Math.round(hours2(billed) * rate) })
  } else {
    for (const h of onHours) {
      const billed = billedOf(h), rate = toAgorot(h.rate) ?? 0
      lines.push({ type: 'hours', kinds: [h.kind], entry_ids: h.entry_ids, real_seconds: h.seconds, billed_seconds: billed, rate, description: h.desc, amount: Math.round(hours2(billed) * rate) })
    }
  }
  for (const p of b.products) if (prodOn[p.id]) lines.push({ type: 'product', project_product_id: p.id, description: p.name, quantity: p.quantity, unit_price: p.unit_price, amount: Math.round(p.quantity * p.unit_price) })
  for (const x of extras) {
    const q = Number(x.qty.replace(',', '.')) || 0, pr = toAgorot(x.price) ?? 0
    if (x.desc.trim() && q > 0) lines.push(x.songs?.length
      ? { type: 'custom', songs: true, track_ids: x.songs, description: x.desc.trim(), quantity: q, unit_price: pr, amount: Math.round(q * pr) }
      : { type: 'custom', description: x.desc.trim(), quantity: q, unit_price: pr, amount: Math.round(q * pr) })
  }
  const total = lines.reduce((s, l) => s + l.amount, 0)
  const docLines: DocLineInput[] = lines.map(l => l.type === 'hours' ? { description: l.description, quantity: hours2(l.billed_seconds), unit_price: l.rate }
    : l.type === 'product' ? { description: l.description, quantity: l.quantity, unit_price: l.unit_price }
    : { description: l.description, quantity: l.quantity ?? 1, unit_price: l.unit_price ?? l.amount })

  const bill = async (then?: 'payment_request') => {
    if (!lines.length && !close) { setError('לא נבחר מה לחייב'); return }
    setBusy(true); setError(null)
    try {
      const r = await api.post<{ charges: { id: string }[] }>(`/projects/${projectId}/bill`, { lines, close })
      S.bump(); S.toast(lines.length ? `נרשם חיוב של ${money(total)}${close ? ' והפרויקט נסגר' : ''}` : 'הפרויקט נסגר')
      if (then && lines.length) setDoc({ type: then, lines: docLines, chargeIds: r.charges.map(x => x.id) }); else onClose()
    } catch (e) { setError(e instanceof ApiError ? e.message : 'משהו השתבש') } finally { setBusy(false) }
  }

  if (doc) return <DocumentForm clientId={clientId} projectId={projectId} type={doc.type} lines={doc.lines} chargeIds={doc.chargeIds} onClose={onClose} onDone={onClose} />

  return (
    <Modal title={`תמחור וסגירה · ${projectTitle}`} onClose={onClose} wide>
      <div className="bill">
        <section className="bill-sec">
          <div className="bill-sec-h"><h3>שעות שעוד לא חויבו</h3>
            <span className="mute">פנימי: הלקוח רואה רק את השעות לחיוב</span></div>
          {b.mode !== 'hourly' && hoursRows.length > 0 && <p className="mute" style={{ margin: '0 0 8px' }}>
            הפרויקט מתומחר {b.mode === 'per_song' ? 'לפי שיר' : 'במחיר כולל'}: שעות שלא מסמנים כאן ייחשבו כלולות במחיר ויסומנו "חויב" עם החיוב.</p>}
          {hoursRows.length ? <>
            <div className="bill-round">
              <span>עיגול</span>
              <div className="seg" role="radiogroup" aria-label="עיגול שעות">
                {([[0, 'בלי'], [15, 'לרבע שעה'], [30, 'לחצי שעה'], [60, 'לשעה']] as [RoundStep, string][]).map(([v, l]) =>
                  <button key={v} type="button" role="radio" aria-checked={step === v} aria-pressed={step === v} onClick={() => { setStep(v); setHoursRows(rs => rs!.map(r => ({ ...r, billed: null }))) }}>{l}</button>)}
              </div>
              {step > 0 && <div className="seg" role="radiogroup" aria-label="כיוון העיגול">
                {([['up', 'כלפי מעלה'], ['nearest', 'לקרוב']] as [RoundDir, string][]).map(([v, l]) =>
                  <button key={v} type="button" role="radio" aria-checked={dir === v} aria-pressed={dir === v} onClick={() => { setDir(v); setHoursRows(rs => rs!.map(r => ({ ...r, billed: null }))) }}>{l}</button>)}
              </div>}
              {onHours.length > 1 && <label className="check" title={sameRate ? undefined : 'אפשר רק כשלכל השורות אותו תעריף'}><input type="checkbox" disabled={!sameRate} checked={oneLine && sameRate} onChange={e => setOneLine(e.target.checked)} />שורה אחת לכל השעות{!sameRate && <small className="mute"> (תעריפים שונים)</small>}</label>}
            </div>
            <table className="list bill-table">
              <thead><tr><th /><th>סוג</th><th>בפועל</th><th>לחיוב (שעות)</th><th>תעריף לשעה (₪)</th><th>תיאור ללקוח</th><th className="amt">סכום</th></tr></thead>
              <tbody>{hoursRows.map((h, i) => {
                const billed = billedOf(h)
                return <tr key={h.kind} className={h.on ? '' : 'off'}>
                  <td><input type="checkbox" checked={h.on} onChange={e => setH(i, { on: e.target.checked })} aria-label={`לחייב ${workKind(h.kind).label}`} /></td>
                  <td className="nowrap"><span className="kind-dot" style={{ background: workKind(h.kind).color }} />{workKind(h.kind).label}<small className="mute"> · {h.entry_ids.length} סשנים</small></td>
                  <td className="num mute">{hm(h.seconds)}</td>
                  <td><input className="input num bill-n" inputMode="decimal" disabled={!h.on} value={h.billed ?? String(hours2(billed))} aria-label={`שעות לחיוב של ${workKind(h.kind).label}`}
                    onChange={e => setH(i, { billed: e.target.value })} />{h.billed == null && billed !== h.seconds && h.on && <small className="mute bill-was">{billed > h.seconds ? '↑' : '↓'} עוגל</small>}</td>
                  <td><input className="input num bill-n" inputMode="decimal" disabled={!h.on} value={h.rate} onChange={e => setH(i, { rate: e.target.value })} aria-label={`תעריף לשעה ל${workKind(h.kind).label}`} /></td>
                  <td><input className="input" disabled={!h.on || (oneLine && sameRate)} value={h.desc} onChange={e => setH(i, { desc: e.target.value })} aria-label="תיאור השורה ללקוח" /></td>
                  <td className="amt">{h.on ? money(Math.round(hours2(billed) * (toAgorot(h.rate) ?? 0))) : '—'}</td>
                </tr>
              })}</tbody>
            </table>
          </> : <div className="empty">כל השעות בפרויקט כבר חויבו.</div>}
        </section>

        {b.products.length > 0 && <section className="bill-sec">
          <div className="bill-sec-h"><h3>מוצרים</h3></div>
          <ul className="bill-prods">{b.products.map(p => (
            <li key={p.id}><label className="check"><input type="checkbox" checked={!!prodOn[p.id]} onChange={e => setProdOn(o => ({ ...o, [p.id]: e.target.checked }))} />{p.name}</label>
              <span className="mute num">{qty(p.quantity)} × {money(p.unit_price)}</span><b className="num">{money(Math.round(p.quantity * p.unit_price))}</b></li>
          ))}</ul>
        </section>}

        <section className="bill-sec">
          <div className="bill-sec-h"><h3>שורות נוספות</h3>
            <button type="button" className="btn small ghost" onClick={() => setExtras(x => [...x!, { key: extraKey++, desc: '', qty: '1', price: '' }])}>+ שורה</button></div>
          {extras.length ? <div className="bill-extras">{extras.map(x => (
            <div key={x.key} className="bill-extra">
              <input className="input" value={x.desc} placeholder="תיאור, למשל: מחיר כולל לאלבום" aria-label="תיאור" onChange={e => setX(x.key, { desc: e.target.value })} />
              <input className="input num bill-n" inputMode="decimal" value={x.qty} aria-label="כמות" onChange={e => setX(x.key, { qty: e.target.value })} />
              <span className="mute">×</span>
              <input className="input num bill-n" inputMode="decimal" value={x.price} placeholder="₪" aria-label="מחיר ליחידה בשקלים" onChange={e => setX(x.key, { price: e.target.value })} />
              <button type="button" className="achip-x" aria-label="הסרת השורה" onClick={() => setExtras(xs => xs!.filter(y => y.key !== x.key))}>×</button>
            </div>
          ))}</div> : <div className="mute">מחיר כולל, הנחה או כל דבר אחר שצריך להופיע במסמך.</div>}
        </section>

        <footer className="bill-foot">
          <div className="bill-total"><span>סה״כ ללקוח</span><b className="num">{money(total)}</b>
            {b.charged > 0 && <small className="mute">כבר חויב בפרויקט {money(b.charged)}</small>}</div>
          <label className="check"><input type="checkbox" checked={close} onChange={e => setClose(e.target.checked)} />לסגור את הפרויקט</label>
          {error && <div className="form-err" role="alert">{error}</div>}
          <div className="bill-acts">
            <button type="button" className="btn" disabled={!lines.length || busy} onClick={() => setDoc({ type: 'quote', lines: docLines })}
              title="מסמך בלבד. לא נרשם חיוב והשעות נשארות פתוחות">הצעת מחיר</button>
            <button type="button" className="btn" disabled={busy || (!lines.length && !close)} onClick={() => bill()}>{lines.length ? 'רישום חיוב' : 'סגירה בלי חיוב'}</button>
            <button type="button" className="btn primary" disabled={!lines.length || busy} onClick={() => bill('payment_request')}>{busy ? 'רושם…' : 'חיוב ודרישת תשלום'}</button>
          </div>
        </footer>
      </div>
    </Modal>
  )
}
