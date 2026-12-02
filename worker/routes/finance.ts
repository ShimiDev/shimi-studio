// דשבורד הכספים: הכנסות (קבלות בלבד), הוצאות, רווח, דרישות פתוחות, משיכות שכר ויתרה בחשבון העסק.
// וגם: משיכות שכר, קבצי הוצאות, תשלומים ישנים בלי קבלה, ודוח עבודה ללקוח או לפרויקט.
import { Hono } from 'hono'
import type { AppEnv } from '../env'
import { all, first, run, uid, must, fail, nowIso } from '../lib/db'
import { body, int, str } from '../lib/validate'
import { getSettings } from './settings'
import { SECONDS_SQL } from './clients'
import { DOC_SQL, INCOME_SQL, OPEN_REQUEST } from './documents'
import { unbilledFor } from './money'
import { israelDate, israelMidnightUtc, addDays } from '../../shared/time'
import type { Doc, FinanceSummary, OwnerDraw, Payment, WorkReport } from '../../shared/types'

const DATE = /^\d{4}-\d{2}-\d{2}$/
/** טווח תאריכים מהבקשה (כולל שני הקצוות). ברירת מחדל: השנה הנוכחית */
function range(q: Record<string, string>): [string, string] {
  const y = israelDate().slice(0, 4)
  const from = DATE.test(q.from ?? '') ? q.from : `${y}-01-01`
  const to = DATE.test(q.to ?? '') ? q.to : `${y}-12-31`
  if (from > to) fail(400, 'טווח תאריכים לא תקין')
  return [from, to]
}
/** תאריכים בישראל → טווח UTC לשדות עם שעה */
const utc = (from: string, to: string) => [israelMidnightUtc(from).toISOString(), israelMidnightUtc(addDays(to, 1)).toISOString()] as const

export const finance = new Hono<AppEnv>()

/** עבודה שעוד לא חויבה, בכל הלקוחות: שורה לכל לקוח ופרויקט. amount רק בתמחור לפי שעה */
finance.get('/unbilled', async c => {
  const db = c.env.DB
  const client = c.req.query('client_id')
  const ids = await all<{ id: string; name: string }>(db,
    `SELECT DISTINCT cl.id, cl.name FROM time_entries t JOIN clients cl ON cl.id = t.client_id
     WHERE t.ended_at IS NOT NULL AND t.charge_id IS NULL ${client ? 'AND cl.id = ?' : ''} ORDER BY cl.name`, ...(client ? [client] : []))
  const rows = (await Promise.all(ids.map(async cl => (await unbilledFor(db, cl.id)).by.map(b => ({ client_id: cl.id, client_name: cl.name, ...b })))))
    .flat().filter(r => r.seconds > 0)
  const project = c.req.query('project_id')
  const list = project ? rows.filter(r => r.project_id === project) : rows
  return c.json({ rows: list, seconds: list.reduce((t, r) => t + r.seconds, 0), amount: list.reduce((t, r) => t + (r.amount ?? 0), 0) })
})

finance.get('/summary', async c => {
  const db = c.env.DB
  const q = c.req.query()
  const [from, to] = range(q)
  const [u0, u1] = utc(from, to)
  const client = q.client_id || null, project = q.project_id || null

  // מסננים משותפים: מסמכים לפי לקוח/פרויקט; הוצאות לפי פרויקט (או פרויקטים של הלקוח)
  const dw: string[] = ['d.is_draft = 0'], dv: unknown[] = []
  if (client) { dw.push('d.client_id = ?'); dv.push(client) }
  if (project) { dw.push('d.project_id = ?'); dv.push(project) }
  const ew: string[] = [], ev: unknown[] = []
  if (project) { ew.push('e.project_id = ?'); ev.push(project) }
  else if (client) { ew.push('e.project_id IN (SELECT id FROM projects WHERE client_id = ?)'); ev.push(client) }
  const and = (xs: string[]) => (xs.length ? ' AND ' + xs.join(' AND ') : '')

  const s = await getSettings(db)
  const bankFrom = s.bank_opening_date
  const [incRows, expRows, draws, future, quotes, unreceipted, unassigned, bank] = await Promise.all([
    all<{ m: string; v: number }>(db, `SELECT substr(d.doc_date,1,7) AS m, SUM(${INCOME_SQL}) AS v FROM documents d
      WHERE d.doc_date >= ? AND d.doc_date <= ?${and(dw)} GROUP BY m`, from, to, ...dv),
    all<{ amount: number; spent_at: string }>(db, `SELECT e.amount, e.spent_at FROM expenses e WHERE e.spent_at >= ? AND e.spent_at < ?${and(ew)}`, u0, u1, ...ev),
    client || project ? Promise.resolve(null)
      : first<{ v: number }>(db, `SELECT COALESCE(SUM(amount),0) AS v FROM owner_draws WHERE drawn_at >= ? AND drawn_at <= ?`, from, to),
    first<{ v: number; n: number }>(db, `SELECT COALESCE(SUM(d.amount),0) AS v, COUNT(*) AS n FROM documents d WHERE ${OPEN_REQUEST}${and(dw.slice(1))}`, ...dv),
    first<{ v: number; n: number }>(db, `SELECT COALESCE(SUM(d.amount),0) AS v, COUNT(*) AS n FROM documents d WHERE d.sumit_type = 12 AND d.doc_date >= ? AND d.doc_date <= ?${and(dw)}`, from, to, ...dv),
    first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM payments WHERE document_id IS NULL AND handled_at IS NULL`),
    first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM documents WHERE client_id IS NULL AND is_draft = 0`),
    // יתרה בחשבון העסק: יתרת פתיחה + קבלות − הוצאות − משיכות, מאז תאריך הפתיחה (בלי סינון)
    bankFrom && s.bank_opening_balance != null ? first<{ inc: number; exp: number; drw: number }>(db, `SELECT
      (SELECT COALESCE(SUM(${INCOME_SQL}),0) FROM documents d WHERE d.doc_date >= ?1) AS inc,
      (SELECT COALESCE(SUM(amount),0) FROM expenses WHERE spent_at >= ?2) AS exp,
      (SELECT COALESCE(SUM(amount),0) FROM owner_draws WHERE drawn_at >= ?1) AS drw`, bankFrom, israelMidnightUtc(bankFrom).toISOString()) : Promise.resolve(null),
  ])

  // סדרה חודשית לגרף
  const months: string[] = []
  for (let m = from.slice(0, 7); m <= to.slice(0, 7) && months.length < 60;) {
    months.push(m)
    const [y, mm] = m.split('-').map(Number)
    m = mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`
  }
  const inc = new Map(incRows.map(r => [r.m, r.v]))
  const exp = new Map<string, number>()
  for (const e of expRows) { const m = israelDate(new Date(e.spent_at)).slice(0, 7); exp.set(m, (exp.get(m) ?? 0) + e.amount) }
  const monthly = months.map(m => ({ month: m, income: inc.get(m) ?? 0, expenses: exp.get(m) ?? 0 }))
  const income = incRows.reduce((t, r) => t + r.v, 0)
  const expenses = expRows.reduce((t, r) => t + r.amount, 0)

  const out: FinanceSummary = {
    from, to, income, expenses, profit: income - expenses,
    draws: draws?.v ?? null,
    future: { amount: future?.v ?? 0, count: future?.n ?? 0 },
    quotes: { amount: quotes?.v ?? 0, count: quotes?.n ?? 0 },
    monthly,
    bank: bank ? { balance: (s.bank_opening_balance ?? 0) + bank.inc - bank.exp - bank.drw, opening: s.bank_opening_balance ?? 0, since: bankFrom!, income: bank.inc, expenses: bank.exp, draws: bank.drw } : null,
    unreceipted: unreceipted?.n ?? 0,
    unassigned: unassigned?.n ?? 0,
    monthly_draw: s.monthly_draw,
  }
  return c.json(out)
})

/** עדכון היתרה בחשבון לפי הבנק: היום הופך לנקודת הפתיחה החדשה */
finance.put('/bank', async c => {
  const b = await body(c.req.raw)
  const balance = int(b, 'balance', { required: true, min: -1_000_000_000, max: 1_000_000_000 })!
  const date = DATE.test(String(b.date ?? '')) ? String(b.date) : israelDate()
  await c.env.DB.batch([['bank_opening_balance', balance], ['bank_opening_date', date]].map(([k, v]) =>
    c.env.DB.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(k, JSON.stringify(v))))
  return c.json({ ok: true })
})

// ---------- משיכות שכר ----------
export const draws = new Hono<AppEnv>()

draws.get('/', async c => {
  const [from, to] = range(c.req.query())
  return c.json(await all<OwnerDraw>(c.env.DB, `SELECT * FROM owner_draws WHERE drawn_at >= ? AND drawn_at <= ? ORDER BY drawn_at DESC`, from, to))
})
draws.post('/', async c => {
  const b = await body(c.req.raw)
  const id = uid()
  const date = DATE.test(String(b.drawn_at ?? '')) ? String(b.drawn_at) : israelDate()
  await run(c.env.DB, `INSERT INTO owner_draws (id, amount, drawn_at, notes) VALUES (?,?,?,?)`,
    id, int(b, 'amount', { required: true, min: 1, max: 100_000_000 }), date, str(b, 'notes', { max: 300 }))
  return c.json(await first<OwnerDraw>(c.env.DB, `SELECT * FROM owner_draws WHERE id = ?`, id), 201)
})
draws.patch('/:id', async c => {
  const cur = must(await first<OwnerDraw>(c.env.DB, `SELECT * FROM owner_draws WHERE id = ?`, c.req.param('id')))
  const b = await body(c.req.raw)
  await run(c.env.DB, `UPDATE owner_draws SET amount = ?, drawn_at = ?, notes = ? WHERE id = ?`,
    'amount' in b ? int(b, 'amount', { required: true, min: 1, max: 100_000_000 }) : cur.amount,
    DATE.test(String(b.drawn_at ?? '')) ? String(b.drawn_at) : cur.drawn_at,
    'notes' in b ? str(b, 'notes', { max: 300 }) : cur.notes, cur.id)
  return c.json(await first<OwnerDraw>(c.env.DB, `SELECT * FROM owner_draws WHERE id = ?`, cur.id))
})
draws.delete('/:id', async c => {
  const r = await run(c.env.DB, `DELETE FROM owner_draws WHERE id = ?`, c.req.param('id'))
  if (!r.meta.changes) fail(404, 'לא נמצא')
  return c.json({ ok: true })
})

// ---------- דוח עבודה ----------
finance.get('/work-report', async c => {
  const db = c.env.DB
  const q = c.req.query()
  const project = q.project_id ? must(await first<{ id: string; client_id: string; title: string }>(db, `SELECT id, client_id, title FROM projects WHERE id = ?`, q.project_id), 'הפרויקט לא נמצא') : null
  const clientId = project?.client_id ?? q.client_id ?? fail(400, 'צריך לבחור לקוח או פרויקט')
  const client = must(await first<{ id: string; name: string; phone: string | null; email: string | null }>(db, `SELECT id, name, phone, email FROM clients WHERE id = ?`, clientId), 'הלקוח לא נמצא')
  const from = DATE.test(q.from ?? '') ? q.from : null
  const to = DATE.test(q.to ?? '') ? q.to : null
  const tw: string[] = ['t.client_id = ?', 't.ended_at IS NOT NULL'], tv: unknown[] = [client.id]
  const dw: string[] = ['d.client_id = ?', 'd.is_draft = 0'], dv: unknown[] = [client.id]
  if (project) { tw.push('t.project_id = ?'); tv.push(project.id); dw.push('d.project_id = ?'); dv.push(project.id) }
  if (from) { tw.push('t.started_at >= ?'); tv.push(israelMidnightUtc(from).toISOString()); dw.push('d.doc_date >= ?'); dv.push(from) }
  if (to) { tw.push('t.started_at < ?'); tv.push(israelMidnightUtc(addDays(to, 1)).toISOString()); dw.push('d.doc_date <= ?'); dv.push(to) }
  const [sessions, docs] = await Promise.all([
    all<WorkReport['sessions'][number]>(db, `SELECT t.id, t.kind, t.started_at, t.ended_at, ${SECONDS_SQL.replaceAll('ended_at', 't.ended_at').replaceAll('started_at', 't.started_at').replaceAll('paused_seconds', 't.paused_seconds')} AS seconds,
        t.notes, p.title AS project_title FROM time_entries t LEFT JOIN projects p ON p.id = t.project_id
        WHERE ${tw.join(' AND ')} ORDER BY t.started_at`, ...tv),
    all<Doc>(db, `${DOC_SQL} WHERE ${dw.join(' AND ')} ORDER BY d.doc_date, d.number`, ...dv),
  ])
  const report: WorkReport = { client, project: project ? { id: project.id, title: project.title } : null, from, to, sessions, documents: docs, generated_at: nowIso() }
  return c.json(report)
})

// ---------- תשלומים ישנים בלי קבלה ----------
finance.get('/unreceipted', async c => c.json(await all<Payment>(c.env.DB,
  `SELECT p.*, cl.name AS client_name FROM payments p LEFT JOIN clients cl ON cl.id = p.client_id
   WHERE p.document_id IS NULL AND p.handled_at IS NULL ORDER BY p.paid_at DESC LIMIT 500`)))

/** סימון תשלום ישן כמטופל (בלי להפיק עליו קבלה), או ביטול הסימון */
finance.post('/unreceipted/:id', async c => {
  const b = await body(c.req.raw)
  const r = await run(c.env.DB, `UPDATE payments SET handled_at = ? WHERE id = ?`, b.undo === true ? null : nowIso(), c.req.param('id'))
  if (!r.meta.changes) fail(404, 'לא נמצא')
  return c.json({ ok: true })
})

/** כל הפרויקטים (גם סגורים) לסינון בעמוד הכספים */
finance.get('/projects', async c => c.json(await all<{ id: string; title: string; client_id: string; client_name: string; status: string }>(c.env.DB,
  `SELECT p.id, p.title, p.client_id, c.name AS client_name, p.status FROM projects p JOIN clients c ON c.id = p.client_id
   ORDER BY p.status = 'active' DESC, p.created_at DESC LIMIT 2000`)))
