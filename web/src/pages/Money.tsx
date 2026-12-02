// ניהול כספים: דשבורד מלא עם סינון לפי לקוח, פרויקט, שנה, חודש או טווח תאריכים.
// הכנסות = קבלות מסאמיט בלבד. עתידי = דרישות תשלום פתוחות. רווח = הכנסות פחות הוצאות.
// משיכות שכר לא יורדות מהרווח, אבל יורדות מהיתרה בחשבון העסק.
import { useEffect, useMemo, useState } from 'react'
import { useStore, useData } from '../store'
import { api } from '../api'
import { money, date, hours } from '../format'
import { Combo } from '../components/Combo'
import { clientItems } from '../components/Forms'
import {
  DocTable, DocumentForm, ExpenseForm, DrawForm, BankForm, UnreceiptedTable, WorkReportDialog, MonthlyChart,
  useProjects, projectItems, ymdShow, utcRange,
} from '../components/Finance'
import { israelDate, addDays } from '../../../shared/time'
import { EXPENSE_CATEGORIES, type ClientSummary, type Doc, type Expense, type FinanceSummary, type OwnerDraw, type SumitStatus } from '../../../shared/types'

type Mode = 'year' | 'month' | 'range'
type Tab = 'docs' | 'unbilled' | 'open' | 'expenses' | 'draws' | 'unassigned' | 'unreceipted'
type DocKind = '' | 'receipt' | 'request' | 'quote'
const MONTH_NAMES = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
/** עבודה שעוד לא חויבה: לקוח + פרויקט */
interface UnbilledRow { client_id: string; client_name: string; project_id: string | null; title: string | null; seconds: number; amount: number | null }
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** הסינון נשמר בדפדפן, כדי לחזור לאותה תצוגה */
interface Filter { mode: Mode; year: number; month: number; from: string; to: string; client: string; project: string }
function loadFilter(): Filter {
  const today = israelDate()
  const def: Filter = { mode: 'year', year: +today.slice(0, 4), month: +today.slice(5, 7), from: `${today.slice(0, 8)}01`, to: today, client: '', project: '' }
  try { return { ...def, ...JSON.parse(localStorage.getItem('money-filter') ?? '{}') } } catch { return def }
}

export function MoneyPage() {
  const { bump, fail, toast, openBilling } = useStore()
  const [f, setF] = useState<Filter>(loadFilter)
  useEffect(() => { try { localStorage.setItem('money-filter', JSON.stringify(f)) } catch { /* לא חשוב */ } }, [f])
  const set = (p: Partial<Filter>) => setF(s => ({ ...s, ...p }))
  const [tab, setTab] = useState<Tab>('docs')
  const [kind, setKind] = useState<DocKind>('')
  const [dialog, setDialog] = useState<'doc' | 'expense' | 'draw' | 'bank' | 'report' | null>(null)
  const [editing, setEditing] = useState<{ expense?: Expense; draw?: OwnerDraw } | null>(null)
  const [syncing, setSyncing] = useState(false)

  const [from, to] = useMemo((): [string, string] => {
    if (f.mode === 'year') return [`${f.year}-01-01`, `${f.year}-12-31`]
    if (f.mode === 'month') { const m = String(f.month).padStart(2, '0'); return [`${f.year}-${m}-01`, `${f.year}-${m}-${lastDay(f.year, f.month)}`] }
    return f.from <= f.to ? [f.from, f.to] : [f.to, f.from]
  }, [f])
  const scope = `${f.client ? `&client_id=${f.client}` : ''}${f.project ? `&project_id=${f.project}` : ''}`
  const q = `from=${from}&to=${to}${scope}`
  const [u0, u1] = utcRange(from, to)

  const sum = useData<FinanceSummary>(`/finance/summary?${q}`)
  const status = useData<SumitStatus>('/sumit/status')
  const clients = useData<ClientSummary[]>('/clients')
  const projects = useProjects()
  const docs = useData<Doc[]>(tab === 'docs' ? `/documents?${q}${kind ? `&kind=${kind}` : ''}` : null)
  const openDocs = useData<Doc[]>(tab === 'open' ? `/documents?open=1${scope}` : null)
  const unassigned = useData<Doc[]>(tab === 'unassigned' ? `/documents?unassigned=1` : null)
  const exps = useData<Expense[]>(tab === 'expenses' ? `/expenses?from=${encodeURIComponent(u0)}&to=${encodeURIComponent(u1)}${scope}` : null)
  const drawList = useData<OwnerDraw[]>(tab === 'draws' ? `/draws?from=${from}&to=${to}` : null)
  const unbilled = useData<{ rows: UnbilledRow[]; seconds: number; amount: number }>(`/finance/unbilled?x=1${scope}`)
  const s = sum.data
  const filtered = !!(f.client || f.project)
  // לשונית שנעלמה (למשל אחרי ששויכו כל המסמכים) חוזרת למסמכים
  useEffect(() => {
    if ((tab === 'unassigned' && s && !s.unassigned) || (tab === 'unreceipted' && s && !s.unreceipted) || (tab === 'draws' && filtered) || (tab === 'unbilled' && unbilled.data && !unbilled.data.rows.length)) setTab('docs')
  }, [tab, s, filtered, unbilled.data])

  const del = async (path: string, text: string) => {
    if (!confirm(text)) return
    try { await api.del(path); bump(); toast('נמחק') } catch (e) { fail(e) }
  }
  const sync = async () => {
    setSyncing(true)
    try { const r = await api.post<{ total?: number }>('/sumit/sync'); bump(); toast(`סונכרן מסאמיט${r.total != null ? ` (${r.total} מסמכים מ-45 הימים האחרונים)` : ''}`) } catch (e) { fail(e) } finally { setSyncing(false) }
  }
  const years = Array.from({ length: 6 }, (_, i) => +israelDate().slice(0, 4) - i)
  const shiftMonth = (n: number) => { const d = new Date(Date.UTC(f.year, f.month - 1 + n, 1)); set({ mode: 'month', year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 }) }

  const tabs: [Tab, string, number?][] = [
    ['docs', 'מסמכים'], ...(unbilled.data?.rows.length ? [['unbilled', 'עבודה שלא חויבה', unbilled.data.rows.length] as [Tab, string, number]] : []), ['open', 'דרישות פתוחות', s?.future.count], ['expenses', 'הוצאות'], ...(!filtered ? [['draws', 'משיכות שכר'] as [Tab, string]] : []),
    ...(s?.unassigned ? [['unassigned', 'ממתינים לשיוך', s.unassigned] as [Tab, string, number]] : []),
    ...(s?.unreceipted ? [['unreceipted', 'תשלומים בלי קבלה', s.unreceipted] as [Tab, string, number]] : []),
  ]

  return (
    <div className="money">
      <div className="ctools">
        <h1 className="page" style={{ margin: 0 }}>ניהול כספים</h1>
        <span className="spacer" />
        {status.data?.configured && <button className="btn ghost small" type="button" disabled={syncing} onClick={sync}
          title={status.data.last_sync ? `סנכרון אחרון: ${date(status.data.last_sync)}` : undefined}>{syncing ? 'מסנכרן…' : '↻ סנכרון סאמיט'}</button>}
        <button className="btn" type="button" onClick={() => setDialog('report')}>דוח עבודה</button>
        {!filtered && <button className="btn" type="button" onClick={() => setDialog('draw')}>+ משיכה</button>}
        <button className="btn" type="button" onClick={() => setDialog('expense')}>+ הוצאה</button>
        <button className="btn primary" type="button" onClick={() => setDialog('doc')}>+ מסמך</button>
      </div>

      {status.data && (!status.data.configured || !status.data.docs) && (
        <div className="room-busy" role="status">{!status.data.configured
          ? 'סאמיט עוד לא מחובר. בלי החיבור ההכנסות יישארו אפס.'
          : 'סאמיט מחובר, אבל עוד לא יובאו לקוחות ומסמכים.'} <a className="linkish" href="#/settings">להגדרות סאמיט</a></div>
      )}

      <div className="fin-filter panel">
        <div className="seg" role="radiogroup" aria-label="תקופה">
          {([['year', 'שנה'], ['month', 'חודש'], ['range', 'טווח']] as [Mode, string][]).map(([k, l]) =>
            <button key={k} type="button" aria-pressed={f.mode === k} onClick={() => set({ mode: k })}>{l}</button>)}
        </div>
        {f.mode !== 'range' && (
          <select value={f.year} aria-label="שנה" onChange={e => set({ year: +e.target.value })}>{years.map(y => <option key={y} value={y}>{y}</option>)}</select>
        )}
        {f.mode === 'month' && <>
          <button className="btn small ghost" type="button" aria-label="חודש קודם" onClick={() => shiftMonth(-1)}>→</button>
          <select value={f.month} aria-label="חודש" onChange={e => set({ month: +e.target.value })}>{MONTH_NAMES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
          <button className="btn small ghost" type="button" aria-label="חודש הבא" onClick={() => shiftMonth(1)}>←</button>
        </>}
        {f.mode === 'range' && <>
          <label className="inline">מ-<input type="date" value={f.from} onChange={e => set({ from: e.target.value })} /></label>
          <label className="inline">עד <input type="date" value={f.to} onChange={e => set({ to: e.target.value })} /></label>
          <button className="btn small ghost" type="button" onClick={() => set({ from: addDays(israelDate(), -29), to: israelDate() })}>30 יום</button>
        </>}
        <div className="fin-combo"><Combo items={clientItems(clients.data)} value={f.client} none="כל הלקוחות" ariaLabel="לקוח" placeholder="לקוח…"
          onChange={id => set({ client: id, project: '' })} /></div>
        <div className="fin-combo"><Combo items={projectItems(projects.data, f.client || null)} value={f.project} none="כל הפרויקטים" ariaLabel="פרויקט" placeholder="פרויקט…"
          onChange={id => { const p = projects.data?.find(x => x.id === id); set({ project: id, ...(p && !f.client ? { client: p.client_id } : {}) }) }} /></div>
        {filtered && <button className="btn small ghost" type="button" onClick={() => set({ client: '', project: '' })}>ניקוי</button>}
      </div>

      <div className="stats fin-stats">
        <div className="stat gold"><small>הכנסות (קבלות)</small><b>{money(s?.income)}</b></div>
        <div className="stat"><small>הוצאות</small><b>{money(s?.expenses)}</b></div>
        <div className="stat"><small>רווח</small><b className={(s?.profit ?? 0) < 0 ? 'neg' : undefined}>{money(s?.profit)}</b></div>
        {!!unbilled.data?.rows.length && <button className="stat as-btn" type="button" onClick={() => setTab('unbilled')}><small>עבודה שלא חויבה</small>
          <b>{hours(unbilled.data.seconds)}</b><span className="mute">{unbilled.data.amount ? `כ-${money(unbilled.data.amount)} · ` : ''}{unbilled.data.rows.length} לחיוב</span></button>}
        <button className="stat as-btn" type="button" onClick={() => setTab('open')}><small>עתידי · דרישות פתוחות</small><b>{money(s?.future.amount)}</b>
          {!!s?.future.count && <span className="mute">{s.future.count} דרישות</span>}</button>
        {!filtered && <button className="stat as-btn" type="button" onClick={() => setTab('draws')}><small>משיכות שכר</small><b>{money(s?.draws)}</b>
          {!!s?.monthly_draw && <span className="mute">קבוע: {money(s.monthly_draw)} לחודש</span>}</button>}
        {!filtered && <button className="stat as-btn" type="button" onClick={() => setDialog('bank')}><small>בחשבון העסק עכשיו</small>
          {s?.bank ? <><b className={s.bank.balance < 0 ? 'neg' : undefined}>{money(s.bank.balance)}</b><span className="mute">מאז {ymdShow(s.bank.since)} · עדכון</span></>
            : <><b>—</b><span className="mute">להזנת יתרה מהבנק</span></>}</button>}
      </div>

      {s && s.monthly.length > 1 && (
        <div className="panel">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h4 style={{ margin: 0 }}>לפי חודש</h4>
            <div className="legend"><i className="inc" />הכנסות<i className="exp" />הוצאות<i className="prof" />רווח</div>
          </div>
          <MonthlyChart data={s.monthly} onPick={m => set({ mode: 'month', year: +m.slice(0, 4), month: +m.slice(5, 7) })} />
        </div>
      )}

      <div className="panel">
        <div className="seg fin-tabs" style={{ marginBottom: 10 }}>
          {tabs.map(([k, l, n]) =>
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{l}{n ? <span className="count">{n}</span> : null}</button>)}
        </div>
        <div className="scroll-x">
          {tab === 'docs' && <>
            <div className="chips" style={{ marginBottom: 10 }}>
              {([['', 'הכול'], ['receipt', 'קבלות'], ['request', 'דרישות תשלום'], ['quote', 'הצעות מחיר']] as [DocKind, string][]).map(([k, l]) =>
                <button key={k} type="button" className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}
            </div>
            <DocTable docs={docs.data} showClient={!f.client} empty="אין מסמכים בתקופה הזו." />
          </>}
          {tab === 'unbilled' && <>
            <p className="mute" style={{ marginTop: 0 }}>סשנים שהסתיימו ועוד לא נרשם עליהם חיוב. הם לא נכנסים ליתרה לגבייה של הלקוח עד שמחייבים אותם.</p>
            {unbilled.data?.rows.length ? <table className="list"><thead><tr><th>לקוח</th><th>פרויקט</th><th>שעות</th><th>שווי לפי התעריף</th><th /></tr></thead><tbody>
              {unbilled.data.rows.map(r => <tr key={`${r.client_id}:${r.project_id ?? ''}`}>
                <td><a className="linkish" href={`#/client/${r.client_id}`}>{r.client_name}</a></td>
                <td>{r.project_id ? <a className="linkish" href={`#/project/${r.project_id}`}>{r.title}</a> : <span className="mute">בלי פרויקט</span>}</td>
                <td className="num">{hours(r.seconds)}</td>
                <td className="amt">{r.amount != null ? money(r.amount) : <span className="mute">לפי שיר / מחיר כולל</span>}</td>
                <td><button className="btn small primary" type="button" onClick={() => openBilling(r.client_id, r.project_id)}>לחיוב</button></td>
              </tr>)}
            </tbody></table> : <div className="empty">כל העבודה חויבה.</div>}
          </>}
          {tab === 'open' && <DocTable docs={openDocs.data} showClient={!f.client} empty="אין דרישות תשלום פתוחות." />}
          {tab === 'unassigned' && <>
            <p className="mute" style={{ marginTop: 0 }}>מסמכים מסאמיט שהלקוח שלהם עוד לא מחובר ללקוח במערכת. שיוך אחד מחבר את כל המסמכים של אותו לקוח.</p>
            <DocTable docs={unassigned.data} empty="כל המסמכים משויכים." />
          </>}
          {tab === 'unreceipted' && <UnreceiptedTable />}
          {tab === 'expenses' && (exps.data?.length ? (
            <table className="list"><thead><tr><th>תאריך</th><th>קטגוריה</th><th>ספק</th><th>פרויקט</th><th>סכום</th><th>חשבונית</th><th /></tr></thead><tbody>
              {exps.data.map(x => <tr key={x.id}><td>{date(x.spent_at)}</td><td>{EXPENSE_CATEGORIES[x.category]}</td><td>{x.vendor}{x.notes && <div className="mute doc-desc">{x.notes}</div>}</td>
                <td>{x.project_title ? `${x.project_title}${!f.client && x.client_name ? ` · ${x.client_name}` : ''}` : ''}</td>
                <td className="amt">{money(x.amount)}</td>
                <td>{x.has_file ? <a className="linkish" href={`/api/expenses/${x.id}/file`} target="_blank" rel="noopener">צפייה</a> : <span className="mute">—</span>}</td>
                <td className="nowrap"><button className="btn small ghost" type="button" onClick={() => setEditing({ expense: x })}>עריכה</button>
                  <button className="btn small ghost" type="button" onClick={() => del(`/expenses/${x.id}`, 'למחוק את ההוצאה? הקובץ המצורף יימחק איתה.')}>מחיקה</button></td></tr>)}
            </tbody></table>) : exps.data ? <div className="empty">אין הוצאות בתקופה הזו.</div> : <div className="mute">טוען…</div>)}
          {tab === 'draws' && (drawList.data?.length ? (
            <table className="list"><thead><tr><th>תאריך</th><th>סכום</th><th>הערה</th><th /></tr></thead><tbody>
              {drawList.data.map(x => <tr key={x.id}><td>{ymdShow(x.drawn_at)}</td><td className="amt">{money(x.amount)}</td><td>{x.notes}</td>
                <td className="nowrap"><button className="btn small ghost" type="button" onClick={() => setEditing({ draw: x })}>עריכה</button>
                  <button className="btn small ghost" type="button" onClick={() => del(`/draws/${x.id}`, 'למחוק את המשיכה?')}>מחיקה</button></td></tr>)}
            </tbody></table>) : drawList.data ? <div className="empty">אין משיכות בתקופה הזו.</div> : <div className="mute">טוען…</div>)}
        </div>
      </div>

      {dialog === 'doc' && <DocumentForm clientId={f.client || null} projectId={f.project || null} onClose={() => setDialog(null)} />}
      {dialog === 'expense' && <ExpenseForm projectId={f.project || null} onClose={() => setDialog(null)} />}
      {dialog === 'draw' && <DrawForm defaultAmount={s?.monthly_draw} onClose={() => setDialog(null)} />}
      {dialog === 'bank' && <BankForm current={s?.bank?.balance ?? null} onClose={() => setDialog(null)} />}
      {dialog === 'report' && <WorkReportDialog clientId={f.client || null} projectId={f.project || null} from={from} to={to} onClose={() => setDialog(null)} />}
      {editing?.expense && <ExpenseForm expense={editing.expense} onClose={() => setEditing(null)} />}
      {editing?.draw && <DrawForm draw={editing.draw} onClose={() => setEditing(null)} />}
    </div>
  )
}
