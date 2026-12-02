// כסף: חיובים (מה הלקוח חייב), תשלומים (מה נכנס), הוצאות.
// יתרה פתוחה = חיובים פחות תשלומים.
import { Hono } from 'hono'
import { sumitPdf } from '../lib/sumit'
import type { AppEnv } from '../env'
import { all, first, run, uid, must, fail, nowIso } from '../lib/db'
import { body, str, int, num, oneOf, iso } from '../lib/validate'
import { getSettings } from './settings'
import { SECONDS_SQL } from './clients'
import type { BillingMode, ChargePreview, Charge, Client, Expense, Payment, Project } from '../../shared/types'
import { BILLING_MODES, roundSeconds } from '../../shared/types'

const METHODS = ['cash', 'bit', 'transfer', 'credit', 'check', 'other'] as const
const CATEGORIES = ['equipment', 'software', 'rent', 'utilities', 'other'] as const

/** מחשב חיוב מתוך שעות שעוד לא חויבו, לפי שיטת התמחור.
 *  בלי פרויקט = רק שעות שלא שויכו לפרויקט, כדי שכל פרויקט יחויב לפי התעריף שלו */
async function preview(db: D1Database, clientId: string, projectId: string | null, songs: number | null): Promise<ChargePreview> {
  const client = must(await first<Client>(db, `SELECT * FROM clients WHERE id = ?`, clientId), 'הלקוח לא נמצא')
  const project = projectId ? must(await first<Project>(db, `SELECT * FROM projects WHERE id = ? AND client_id = ?`, projectId, clientId), 'הפרויקט לא נמצא') : null
  const settings = await getSettings(db)
  const mode: BillingMode = project?.billing_mode ?? settings.billing_mode

  const entries = await all<{ id: string; seconds: number }>(db,
    `SELECT id, ${SECONDS_SQL} AS seconds FROM time_entries
     WHERE client_id = ? AND ended_at IS NOT NULL AND charge_id IS NULL AND ${projectId ? 'project_id = ?' : 'project_id IS NULL'}`,
    ...(projectId ? [clientId, projectId] : [clientId]))
  const seconds = entries.reduce((s, e) => s + Math.max(0, e.seconds), 0)

  let rate: number
  let amount: number
  // עיגול אחד לכל המסלולים (מההגדרות), על סך השעות הפתוחות
  const billed = roundSeconds(seconds, settings.round_step, settings.round_dir)
  if (mode === 'hourly') {
    rate = project?.unit_price ?? client.hourly_rate ?? settings.default_rate
    amount = Math.round((Math.round(billed / 36) / 100) * rate)
  } else if (mode === 'per_song') {
    // מחיר לשיר: מהפרויקט, ואם אין, מההגדרות. לא נופלים לתעריף השעתי
    rate = project?.unit_price ?? settings.default_song_price ?? 0
    amount = rate * (songs ?? 0)
  } else {
    // מחיר כולל: מחייבים רק את מה שעוד לא חויב בפרויקט (למשל אחרי מקדמה)
    rate = fixedPrice(project) ?? 0
    const already = project ? await fixedCharged(db, project.id) : 0
    amount = Math.max(0, rate - already)
  }
  const hours = (Math.round(billed / 36) / 100).toLocaleString('he-IL')
  const description = mode === 'hourly' ? `${hours} שעות עבודה${project ? ` · ${project.title}` : ''}`
    : mode === 'per_song' ? `${songs ?? 0} שירים${project ? ` · ${project.title}` : ''}`
    : `${project ? project.title : 'פרויקט'} (${BILLING_MODES.fixed}, יתרה)`
  return { mode, seconds, billed_seconds: billed, rate, songs, amount, entry_ids: entries.map(e => e.id), description }
}

/** מחיר כולל של פרויקט: מחיר שנקבע בפרויקט, ואם אין, הצעת המחיר. אותו סדר בכל המערכת */
export const fixedPrice = (p: Pick<Project, 'unit_price' | 'quote_amount'> | null | undefined) => p ? p.unit_price ?? p.quote_amount ?? null : null
/** כמה כבר חויב מתוך המחיר הכולל: בלי שעות, מוצרים ופריטי מחירון, שהם תוספות על המחיר */
export async function fixedCharged(db: D1Database, projectId: string) {
  return (await first<{ v: number }>(db, `SELECT COALESCE(SUM(amount),0) AS v FROM charges WHERE project_id = ? AND billed_seconds IS NULL AND product_id IS NULL
    AND id NOT IN (SELECT charge_id FROM project_products WHERE charge_id IS NOT NULL)`, projectId))?.v ?? 0
}

/** שעות שעוד לא חויבו ללקוח, לפי פרויקט, עם הסכום לפי התעריף (רק בתמחור לפי שעה) */
export async function unbilledFor(db: D1Database, clientId: string) {
  const groups = await all<{ project_id: string | null; title: string | null }>(db,
    `SELECT DISTINCT t.project_id, p.title FROM time_entries t LEFT JOIN projects p ON p.id = t.project_id
     WHERE t.client_id = ? AND t.ended_at IS NOT NULL AND t.charge_id IS NULL`, clientId)
  const by = await Promise.all(groups.map(async g => {
    const pv = await preview(db, clientId, g.project_id, null)
    return { project_id: g.project_id, title: g.title, seconds: pv.seconds, amount: pv.mode === 'hourly' ? pv.amount : null }
  }))
  const open = by.filter(b => b.seconds > 0)
  return { seconds: open.reduce((t, b) => t + b.seconds, 0), amount: open.reduce((t, b) => t + (b.amount ?? 0), 0), by: open }
}

export const charges = new Hono<AppEnv>()

charges.get('/', async c => {
  const where: string[] = []; const vals: unknown[] = []
  if (c.req.query('client_id')) { where.push('ch.client_id = ?'); vals.push(c.req.query('client_id')) }
  if (c.req.query('from') && c.req.query('to')) { where.push('ch.charged_at >= ? AND ch.charged_at < ?'); vals.push(c.req.query('from'), c.req.query('to')) }
  const sql = `SELECT ch.*, cl.name AS client_name FROM charges ch JOIN clients cl ON cl.id = ch.client_id
               ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY charged_at DESC LIMIT 300`
  return c.json(await all<Charge>(c.env.DB, sql, ...vals))
})

/** תיקון חיוב: תיאור, סכום, תאריך, פרויקט. השעות שחויבו בו נשארות מחויבות */
charges.patch('/:id', async c => {
  const cur = must(await first<Charge & { document_id: string | null }>(c.env.DB, `SELECT * FROM charges WHERE id = ?`, c.req.param('id')))
  const b = await body(c.req.raw)
  if ('amount' in b && cur.document_id && int(b, 'amount', { min: 0 }) !== cur.amount)
    fail(409, 'על החיוב הזה הופקה דרישת תשלום בסאמיט, אז אי אפשר לשנות את הסכום. אפשר לשנות תיאור, תאריך ופרויקט')
  if ('project_id' in b) await projectOf(c.env.DB, str(b, 'project_id'), cur.client_id)
  await run(c.env.DB, `UPDATE charges SET description = ?, amount = ?, charged_at = ?, project_id = ? WHERE id = ?`,
    'description' in b ? str(b, 'description', { required: true, max: 300 }) : cur.description,
    'amount' in b ? int(b, 'amount', { required: true, min: 0, max: 100_000_000 }) : cur.amount,
    iso(b, 'charged_at') ?? cur.charged_at,
    'project_id' in b ? str(b, 'project_id') : cur.project_id, cur.id)
  return c.json(await first<Charge>(c.env.DB, `SELECT * FROM charges WHERE id = ?`, cur.id))
})

/** פרויקט חייב להיות של אותו לקוח */
async function projectOf(db: D1Database, projectId: string | null, clientId: string | null) {
  if (!projectId) return
  must(await first(db, `SELECT id FROM projects WHERE id = ? AND client_id IS ?`, projectId, clientId), 'הפרויקט לא שייך ללקוח הזה')
}

charges.get('/preview', async c => {
  const clientId = c.req.query('client_id') ?? fail(400, 'חסר לקוח')
  const songs = c.req.query('songs') ? Number(c.req.query('songs')) : null
  return c.json(await preview(c.env.DB, clientId, c.req.query('project_id') || null, songs))
})

/** חיוב ידני, או מתוך שעות (from_time: true). אפשר לדרוס את הסכום המחושב */
charges.post('/', async c => {
  const b = await body(c.req.raw)
  const client_id = str(b, 'client_id', { required: true })!
  const project_id = str(b, 'project_id')
  const id = uid()
  const stmts: D1PreparedStatement[] = []
  let amount = int(b, 'amount', { min: 0 })
  let description = str(b, 'description', { max: 300 })
  let billedSec: number | null = null, realSec: number | null = null, hourRate: number | null = null

  if (b.from_time === true) {
    const p = await preview(c.env.DB, client_id, project_id, int(b, 'songs', { min: 0, max: 1000 }))
    // הטופס שולח את רשימת הסשנים שהוא הציג. מסמנים רק אותם, כדי שסשן שנסגר אחרי
    // שהטופס נפתח (ולכן לא נכלל בסכום) לא יסומן כמחויב ויאבד מהחשבון
    let ids = p.entry_ids
    if (Array.isArray(b.entry_ids)) {
      const shown = new Set(b.entry_ids.filter((x): x is string => typeof x === 'string'))
      ids = ids.filter(id => shown.has(id))
      if (ids.length !== shown.size) fail(409, 'השעות השתנו מאז שהטופס נפתח. סגרו ופתחו אותו שוב')
    }
    if (!ids.length && p.mode === 'hourly') fail(400, 'אין שעות פתוחות לחיוב')
    // חיוב של 0 ש"ח היה מסמן את השעות כמחויבות והן היו נעלמות מהחשבון
    if (p.mode === 'hourly' && (int(b, 'amount', { min: 0 }) ?? p.amount) === 0) fail(400, 'הסכום יוצא 0 ש"ח. בדקו את התעריף לשעה (בפרויקט, בלקוח או בהגדרות)')
    amount ??= p.amount
    description ??= p.description
    if (p.mode === 'hourly' && ids.length) { billedSec = p.billed_seconds; realSec = p.seconds; hourRate = p.rate }
    // מסמנים את השעות כמחויבות, כדי שלא יחויבו פעמיים
    for (const eid of ids) {
      stmts.push(c.env.DB.prepare(`UPDATE time_entries SET charge_id = ? WHERE id = ? AND charge_id IS NULL`).bind(id, eid))
    }
  } else {
    must(await first(c.env.DB, `SELECT id FROM clients WHERE id = ?`, client_id), 'הלקוח לא נמצא')
  }
  // חיוב מפריט במחירון: כמות × מחיר ליחידה
  const product_id = str(b, 'product_id')
  let quantity: number | null = null, unit_price: number | null = null
  if (product_id) {
    const p = must(await first<{ name: string; price: number }>(c.env.DB, `SELECT name, price FROM products WHERE id = ?`, product_id), 'הפריט לא נמצא במחירון')
    const q = num(b, 'quantity') ?? 1
    if (!(q > 0) || q > 10000) fail(400, 'כמות לא תקינה')
    quantity = q
    const up = int(b, 'unit_price', { min: 0 }) ?? p.price
    unit_price = up
    amount ??= Math.round(q * up)
    description ??= q === 1 ? p.name : `${p.name} × ${q}`
  }
  if (amount == null) fail(400, 'חסר סכום')
  if (!description) fail(400, 'חסר תיאור')
  stmts.unshift(c.env.DB.prepare(
    `INSERT INTO charges (id, client_id, project_id, description, amount, charged_at, product_id, quantity, unit_price, billed_seconds, real_seconds) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(id, client_id, project_id, description, amount, iso(b, 'charged_at') ?? nowIso(), product_id,
    quantity ?? (billedSec != null ? Math.round(billedSec / 36) / 100 : null), unit_price ?? hourRate, billedSec, realSec))
  await c.env.DB.batch(stmts)
  return c.json(await first<Charge>(c.env.DB, `SELECT * FROM charges WHERE id = ?`, id), 201)
})

charges.delete('/:id', async c => {
  const id = c.req.param('id')
  const ch = must(await first<{ id: string; doc_number: number | null; doc_live: number | null }>(c.env.DB,
    `SELECT ch.id, d.number AS doc_number, (d.id IS NOT NULL AND d.cancelled_at IS NULL) AS doc_live
     FROM charges ch LEFT JOIN documents d ON d.id = ch.document_id WHERE ch.id = ?`, id))
  if (ch.doc_live && c.req.query('force') !== '1') fail(409, `על החיוב הזה הופקה דרישת תשלום${ch.doc_number ? ` מס' ${ch.doc_number}` : ''} בסאמיט. אם מוחקים אותו, השעות שלו יחזרו להיות פתוחות לחיוב, והמסמך בסאמיט לא יימחק`)
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE time_entries SET charge_id = NULL WHERE charge_id = ?`).bind(id),
    c.env.DB.prepare(`UPDATE project_products SET charge_id = NULL WHERE charge_id = ?`).bind(id),
    c.env.DB.prepare(`UPDATE tracks SET charge_id = NULL WHERE charge_id = ?`).bind(id),
    c.env.DB.prepare(`DELETE FROM charges WHERE id = ?`).bind(id),
  ])
  return c.json({ ok: true })
})

// ---------- תשלומים ----------
export const payments = new Hono<AppEnv>()

payments.get('/', async c => {
  const month = c.req.query('from')
  const to = c.req.query('to')
  const where: string[] = []; const vals: unknown[] = []
  if (c.req.query('client_id')) { where.push('p.client_id = ?'); vals.push(c.req.query('client_id')) }
  if (month && to) { where.push('p.paid_at >= ? AND p.paid_at < ?'); vals.push(month, to) }
  return c.json(await all<Payment>(c.env.DB,
    `SELECT p.*, cl.name AS client_name FROM payments p LEFT JOIN clients cl ON cl.id = p.client_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY paid_at DESC LIMIT 500`, ...vals))
})

payments.post('/', async c => {
  const b = await body(c.req.raw)
  const client_id = str(b, 'client_id')
  if (client_id) must(await first(c.env.DB, `SELECT id FROM clients WHERE id = ?`, client_id), 'הלקוח לא נמצא')
  await projectOf(c.env.DB, str(b, 'project_id'), client_id)
  const id = uid()
  await run(c.env.DB,
    `INSERT INTO payments (id, client_id, project_id, amount, method, paid_at, notes) VALUES (?,?,?,?,?,?,?)`,
    id, client_id, str(b, 'project_id'), int(b, 'amount', { required: true, min: 1, max: 100_000_000 }),
    oneOf(b, 'method', METHODS, 'transfer'), iso(b, 'paid_at') ?? nowIso(), str(b, 'notes', { max: 1000 }))
  return c.json(await first<Payment>(c.env.DB, `SELECT * FROM payments WHERE id = ?`, id), 201)
})

payments.patch('/:id', async c => {
  const cur = must(await first<Payment>(c.env.DB, `SELECT * FROM payments WHERE id = ?`, c.req.param('id')))
  if (cur.invoice_ref) fail(409, 'כבר הופקה קבלה על התשלום הזה')
  const b = await body(c.req.raw)
  const client_id = 'client_id' in b ? str(b, 'client_id') : cur.client_id
  // תשלום שמחובר לקבלה בסאמיט: הסכום והלקוח נקבעים לפי הקבלה. אפשר לשנות פרויקט, אמצעי, תאריך והערה
  if ((cur as Payment & { document_id?: string | null }).document_id
    && (client_id !== cur.client_id || ('amount' in b && int(b, 'amount', { min: 1 }) !== cur.amount)))
    fail(409, 'התשלום הזה מחובר לקבלה בסאמיט, אז אי אפשר לשנות סכום או לקוח. אם הקבלה שגויה, מבטלים אותה בניהול כספים')
  if (client_id) must(await first(c.env.DB, `SELECT id FROM clients WHERE id = ?`, client_id), 'הלקוח לא נמצא')
  const project_id = 'project_id' in b ? str(b, 'project_id') : client_id === cur.client_id ? cur.project_id : null
  await projectOf(c.env.DB, project_id, client_id)
  await run(c.env.DB, `UPDATE payments SET client_id = ?, project_id = ?, amount = ?, method = ?, paid_at = ?, notes = ? WHERE id = ?`,
    client_id, project_id,
    'amount' in b ? int(b, 'amount', { required: true, min: 1, max: 100_000_000 }) : cur.amount,
    'method' in b ? oneOf(b, 'method', METHODS) : cur.method,
    iso(b, 'paid_at') ?? cur.paid_at,
    'notes' in b ? str(b, 'notes', { max: 1000 }) : cur.notes, cur.id)
  return c.json(await first<Payment>(c.env.DB, `SELECT * FROM payments WHERE id = ?`, cur.id))
})

payments.delete('/:id', async c => {
  const p = must(await first<{ invoice_ref: string | null; document_id: string | null }>(c.env.DB, `SELECT invoice_ref, document_id FROM payments WHERE id = ?`, c.req.param('id')), 'התשלום לא נמצא')
  if (p.invoice_ref || p.document_id) fail(409, 'על התשלום הזה הופקה קבלה בסאמיט. כדי למחוק אותו, מבטלים את הקבלה בניהול כספים, והתשלום יימחק איתה')
  await run(c.env.DB, `DELETE FROM payments WHERE id = ?`, c.req.param('id'))
  return c.json({ ok: true })
})

// ---------- הוצאות ----------
export const expenses = new Hono<AppEnv>()

expenses.get('/', async c => {
  const q = c.req.query()
  const where: string[] = []; const vals: unknown[] = []
  if (q.from && q.to) { where.push('e.spent_at >= ? AND e.spent_at < ?'); vals.push(q.from, q.to) }
  if (q.project_id) { where.push('e.project_id = ?'); vals.push(q.project_id) }
  else if (q.client_id) { where.push('e.project_id IN (SELECT id FROM projects WHERE client_id = ?)'); vals.push(q.client_id) }
  return c.json(await all<Expense>(c.env.DB,
    `SELECT e.*, p.title AS project_title, cl.name AS client_name, p.client_id,
       (e.sumit_id IS NOT NULL OR EXISTS(SELECT 1 FROM expense_files f WHERE f.expense_id = e.id)) AS has_file
     FROM expenses e LEFT JOIN projects p ON p.id = e.project_id LEFT JOIN clients cl ON cl.id = p.client_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.spent_at DESC LIMIT 1000`, ...vals))
})

/** פרויקט של הוצאה: חייב להיות קיים */
async function expenseProject(db: D1Database, id: string | null) {
  if (id) must(await first(db, `SELECT id FROM projects WHERE id = ?`, id), 'הפרויקט לא נמצא')
  return id
}

expenses.post('/', async c => {
  const b = await body(c.req.raw)
  const id = uid()
  await run(c.env.DB,
    `INSERT INTO expenses (id, category, vendor, amount, vat_amount, spent_at, notes, project_id) VALUES (?,?,?,?,?,?,?,?)`,
    id, oneOf(b, 'category', CATEGORIES, 'other'), str(b, 'vendor', { max: 160 }),
    int(b, 'amount', { required: true, min: 1, max: 100_000_000 }), int(b, 'vat_amount', { min: 0 }),
    iso(b, 'spent_at') ?? nowIso(), str(b, 'notes', { max: 1000 }), await expenseProject(c.env.DB, str(b, 'project_id')))
  return c.json(await first<Expense>(c.env.DB, `SELECT * FROM expenses WHERE id = ?`, id), 201)
})

expenses.patch('/:id', async c => {
  const cur = must(await first<Expense>(c.env.DB, `SELECT * FROM expenses WHERE id = ?`, c.req.param('id')))
  const b = await body(c.req.raw)
  await run(c.env.DB, `UPDATE expenses SET category = ?, vendor = ?, amount = ?, vat_amount = ?, spent_at = ?, notes = ?, project_id = ? WHERE id = ?`,
    'category' in b ? oneOf(b, 'category', CATEGORIES) : cur.category,
    'vendor' in b ? str(b, 'vendor', { max: 160 }) : cur.vendor,
    'amount' in b ? int(b, 'amount', { required: true, min: 1, max: 100_000_000 }) : cur.amount,
    'vat_amount' in b ? int(b, 'vat_amount', { min: 0 }) : cur.vat_amount,
    iso(b, 'spent_at') ?? cur.spent_at,
    'notes' in b ? str(b, 'notes', { max: 1000 }) : cur.notes,
    'project_id' in b ? await expenseProject(c.env.DB, str(b, 'project_id')) : cur.project_id, cur.id)
  return c.json(await first<Expense>(c.env.DB, `SELECT * FROM expenses WHERE id = ?`, cur.id))
})

expenses.delete('/:id', async c => {
  const r = await run(c.env.DB, `DELETE FROM expenses WHERE id = ?`, c.req.param('id'))
  if (!r.meta.changes) fail(404, 'לא נמצא')
  return c.json({ ok: true })
})

// ---------- קובץ חשבונית להוצאה ----------
const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const
const FILE_MAX = 1_900_000   // שורה במסד מוגבלת ל-2MB

/** העלאה: גוף הבקשה הוא הקובץ עצמו. השם ב-X-File-Name (מקודד) */
expenses.put('/:id/file', async c => {
  const id = c.req.param('id')
  must(await first(c.env.DB, `SELECT id FROM expenses WHERE id = ?`, id), 'ההוצאה לא נמצאה')
  const mime = (c.req.header('Content-Type') ?? '').split(';')[0].trim()
  if (!FILE_TYPES.includes(mime as never)) fail(400, 'אפשר לצרף PDF או תמונה (JPG, PNG, WEBP)')
  const data = await c.req.arrayBuffer()
  if (!data.byteLength) fail(400, 'הקובץ ריק')
  if (data.byteLength > FILE_MAX) fail(400, 'הקובץ גדול מדי (עד 1.9MB). אפשר לסרוק ברזולוציה נמוכה יותר')
  let name = 'חשבונית'
  try { name = decodeURIComponent(c.req.header('X-File-Name') ?? '').slice(0, 160) || name } catch { /* שם פגום: נשאר ברירת המחדל */ }
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO expense_files (expense_id, mime, data) VALUES (?,?,?) ON CONFLICT(expense_id) DO UPDATE SET mime = excluded.mime, data = excluded.data`).bind(id, mime, new Uint8Array(data)),
    c.env.DB.prepare(`UPDATE expenses SET file_name = ? WHERE id = ?`).bind(name, id),
  ])
  return c.json({ ok: true, file_name: name })
})

expenses.get('/:id/file', async c => {
  const e = must(await first<{ sumit_id: number | null }>(c.env.DB, `SELECT sumit_id FROM expenses WHERE id = ?`, c.req.param('id')), 'ההוצאה לא נמצאה')
  const own = await first(c.env.DB, `SELECT 1 AS x FROM expense_files WHERE expense_id = ?`, c.req.param('id'))
  // הוצאה מסאמיט בלי קובץ שהועלה כאן: המסמך עצמו מסאמיט
  if (!own && e.sumit_id) {
    const res = await sumitPdf(c.env, e.sumit_id)
    return new Response(res.body, { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, max-age=300' } })
  }
  const row = must(await first<{ mime: string; data: ArrayBuffer | number[]; file_name: string | null }>(c.env.DB,
    `SELECT f.mime, f.data, e.file_name FROM expense_files f JOIN expenses e ON e.id = f.expense_id WHERE f.expense_id = ?`, c.req.param('id')), 'אין קובץ להוצאה הזו')
  const bytes = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : new Uint8Array(row.data)
  return new Response(bytes, { headers: {
    'Content-Type': row.mime, 'Cache-Control': 'private, max-age=300',
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(row.file_name ?? 'file')}`,
  } })
})

expenses.delete('/:id/file', async c => {
  const id = c.req.param('id')
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM expense_files WHERE expense_id = ?`).bind(id),
    c.env.DB.prepare(`UPDATE expenses SET file_name = NULL WHERE id = ?`).bind(id),
  ])
  return c.json({ ok: true })
})
