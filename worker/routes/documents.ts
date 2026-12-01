// מסמכים: הצעות מחיר, דרישות תשלום וקבלות. סאמיט הוא מקור האמת; כאן עותק מסונכרן
// עם שיוך ללקוח ולפרויקט. הכנסה = קבלות בלבד (פחות קבלות זיכוי).
import { Hono } from 'hono'
import type { AppEnv, Env } from '../env'
import { all, first, run, uid, must, fail, nowIso } from '../lib/db'
import { body, str, int, num, oneOf, bool } from '../lib/validate'
import { sumit, sumitPdf, sumitPayment, pushCustomer, SUMIT_TYPE, SYNC_TYPES, ymd, agorot } from '../lib/sumit'
import { israelDate, addDays } from '../../shared/time'
import type { Client, Doc, DocLine } from '../../shared/types'

const METHODS = ['cash', 'bit', 'transfer', 'credit', 'check', 'other'] as const
/** סוגי מסמך שאפשר להפיק מהמערכת (עוסק פטור: קבלה, לא חשבונית) */
const ISSUE_TYPES = { quote: SUMIT_TYPE.quote, payment_request: SUMIT_TYPE.payment_request, receipt: SUMIT_TYPE.receipt } as const
type IssueType = keyof typeof ISSUE_TYPES
/** שם הפריט הכללי בסאמיט. התיאור של כל שורה מופיע במסמך */
const ITEM_NAME = 'שירותי אולפן'

export const DOC_SQL = `SELECT d.*, c.name AS client_name, p.title AS project_title FROM documents d
  LEFT JOIN clients c ON c.id = d.client_id LEFT JOIN projects p ON p.id = d.project_id`

/** דרישה פתוחה: לא נסגרה בסאמיט, לא נסגרה אצלנו ולא בוטלה */
export const OPEN_REQUEST = `d.sumit_type = 13 AND d.is_draft = 0 AND d.is_closed = 0 AND d.closed_at IS NULL AND d.cancelled_at IS NULL`
/** סכום הכנסה של מסמך: קבלה פלוס, קבלת זיכוי מינוס, כל השאר אפס */
export const INCOME_SQL = `CASE WHEN d.is_draft = 1 THEN 0 WHEN d.sumit_type IN (1,2) THEN d.amount WHEN d.sumit_type IN (6,7) THEN -d.amount ELSE 0 END`

interface ListDoc {
  IsDraft: boolean | null; Date: string | null; CustomerID: number; CustomerName: string | null; Type: number
  Description: string | null; DueDate: string | null; DocumentDownloadURL: string | null; DocumentPaymentURL: string | null
  DocumentID: number; DocumentNumber: number | null; DocumentValue: number | null; CompanyValue: number | null; IsClosed: boolean | null
}

/** מסנכרן עמוד אחד של מסמכים מסאמיט. מחזיר כמה נקלטו ואם יש עוד */
export async function syncDocsPage(env: Env, opts: { from?: string | null; to?: string | null; start: number; size: number }) {
  const data = await sumit<{ Documents: ListDoc[] | null; HasNextPage: boolean }>(env, '/accounting/documents/list/', {
    DocumentTypes: SYNC_TYPES, DateFrom: opts.from ?? null, DateTo: opts.to ?? null, IncludeDrafts: false,
    Paging: { StartIndex: opts.start, PageSize: opts.size },
  })
  const docs = data.Documents ?? []
  const at = nowIso()
  if (docs.length) {
    await env.DB.batch(docs.map(d => env.DB.prepare(
      `INSERT INTO documents (id, sumit_id, sumit_type, number, sumit_customer_id, customer_name, client_id, doc_date, due_date, amount,
         description, is_draft, is_closed, download_url, payment_url, source, synced_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, (SELECT id FROM clients WHERE sumit_customer_id = ?5), ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 'sumit', ?15)
       ON CONFLICT(sumit_id) DO UPDATE SET sumit_type = excluded.sumit_type, number = excluded.number,
         sumit_customer_id = excluded.sumit_customer_id, customer_name = excluded.customer_name,
         client_id = COALESCE(documents.client_id, excluded.client_id), doc_date = excluded.doc_date, due_date = excluded.due_date,
         amount = excluded.amount, description = COALESCE(documents.description, excluded.description), is_draft = excluded.is_draft,
         is_closed = excluded.is_closed, download_url = excluded.download_url, payment_url = excluded.payment_url, synced_at = excluded.synced_at`,
    ).bind(uid(), d.DocumentID, d.Type ?? 0, d.DocumentNumber ?? null, d.CustomerID || null, d.CustomerName ?? null, ymd(d.Date) ?? israelDate(), ymd(d.DueDate) ?? null,
      Math.abs(agorot(d.CompanyValue ?? d.DocumentValue)), d.Description ?? null, d.IsDraft ? 1 : 0, d.IsClosed ? 1 : 0,
      d.DocumentDownloadURL ?? null, d.DocumentPaymentURL ?? null, at)))
  }
  return { count: docs.length, next: data.HasNextPage ? opts.start + opts.size : null }
}

/** סוגי הוצאה בסאמיט: חשבונית מס קבלה, חשבונית, קבלה של ספק. זיכויי ספקים לא נכנסים (הוצאה תמיד חיובית) */
export const EXPENSE_TYPES = [15, 16, 17]

/** מסנכרן עמוד אחד של הוצאות מסאמיט לטבלת ההוצאות. קטגוריה, הערות ופרויקט שנערכו אצלנו נשמרים */
export async function syncExpensesPage(env: Env, opts: { from?: string | null; start: number; size: number }) {
  const data = await sumit<{ Documents: ListDoc[] | null; HasNextPage: boolean }>(env, '/accounting/documents/list/', {
    DocumentTypes: EXPENSE_TYPES, DateFrom: opts.from ?? null, DateTo: null, IncludeDrafts: false,
    Paging: { StartIndex: opts.start, PageSize: opts.size },
  })
  const docs = (data.Documents ?? []).filter(d => d.DocumentID && Math.abs(agorot(d.CompanyValue ?? d.DocumentValue)) > 0)
  if (docs.length) {
    await env.DB.batch(docs.map(d => env.DB.prepare(
      `INSERT INTO expenses (id, category, vendor, amount, spent_at, notes, sumit_id)
       VALUES (?1, 'other', ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(sumit_id) WHERE sumit_id IS NOT NULL DO UPDATE SET vendor = excluded.vendor, amount = excluded.amount,
         spent_at = excluded.spent_at, notes = COALESCE(expenses.notes, excluded.notes)`,
    ).bind(uid(), d.CustomerName ?? null, Math.abs(agorot(d.CompanyValue ?? d.DocumentValue)),
      // תאריך המסמך, בצהריים שעון ישראל, כדי שייפול ביום הנכון בכל סינון
      `${ymd(d.Date) ?? israelDate()}T10:00:00.000Z`,
      [d.DocumentNumber ? `מסמך ${d.DocumentNumber}` : null, d.Description].filter(Boolean).join(' · ') || null, d.DocumentID)))
  }
  return { count: docs.length, next: data.HasNextPage ? opts.start + opts.size : null }
}

/** סנכרון אוטומטי (כל רבע שעה): מסמכים מ-45 הימים האחרונים, כדי לתפוס גם דרישות שנסגרו */
export async function syncRecent(env: Env) {
  if (!env.SUMIT_API_KEY || !env.SUMIT_COMPANY_ID) return { skipped: true }
  const from = addDays(israelDate(), -45)
  let start = 0, total = 0
  for (let i = 0; i < 5; i++) {
    const r = await syncDocsPage(env, { from, start, size: 100 })
    total += r.count
    if (r.next == null) break
    start = r.next
  }
  for (let i = 0, s = 0; i < 3; i++) {
    const r = await syncExpensesPage(env, { from, start: s, size: 100 })
    total += r.count
    if (r.next == null) break
    s = r.next
  }
  await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('sumit_last_sync', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .bind(JSON.stringify(nowIso())).run()
  return { total }
}

export const documents = new Hono<AppEnv>()

/** רשימת מסמכים עם סינון: תאריכים, לקוח, פרויקט, סוג, פתוחים, לא משויכים */
documents.get('/', async c => {
  const q = c.req.query()
  const where: string[] = ['d.is_draft = 0']; const vals: unknown[] = []
  if (q.from) { where.push('d.doc_date >= ?'); vals.push(q.from) }
  if (q.to) { where.push('d.doc_date <= ?'); vals.push(q.to) }
  if (q.client_id) { where.push('d.client_id = ?'); vals.push(q.client_id) }
  if (q.project_id) { where.push('d.project_id = ?'); vals.push(q.project_id) }
  if (q.kind === 'receipt') where.push('d.sumit_type IN (1,2,6,7)')
  else if (q.kind === 'request') where.push('d.sumit_type = 13')
  else if (q.kind === 'quote') where.push('d.sumit_type = 12')
  if (q.open === '1') where.push(OPEN_REQUEST)
  if (q.unassigned === '1') where.push('d.client_id IS NULL')
  return c.json(await all<Doc>(c.env.DB, `${DOC_SQL} WHERE ${where.join(' AND ')} ORDER BY d.doc_date DESC, d.number DESC LIMIT 1000`, ...vals))
})

documents.get('/:id', async c => {
  const d = must(await first<Doc>(c.env.DB, `${DOC_SQL} WHERE d.id = ?`, c.req.param('id')), 'המסמך לא נמצא')
  const lines = await all<DocLine>(c.env.DB, `SELECT * FROM document_lines WHERE document_id = ? ORDER BY sort`, d.id)
  return c.json({ ...d, lines })
})

/** הפקת מסמך בסאמיט מתוך המערכת.
 *  { client_id, project_id?, type, lines: [{ description, quantity, unit_price }], payment?: { method, date },
 *    date?, due_date?, description?, request_id?, payment_id?, send_email?, email? } */
documents.post('/', async c => {
  const db = c.env.DB
  const b = await body(c.req.raw)
  const type = oneOf(b, 'type', Object.keys(ISSUE_TYPES) as IssueType[])
  const sumitType = ISSUE_TYPES[type]
  const client = must(await first<Client & { sumit_customer_id: number | null }>(db, `SELECT * FROM clients WHERE id = ?`, str(b, 'client_id', { required: true })), 'הלקוח לא נמצא')
  const project_id = str(b, 'project_id')
  if (project_id) must(await first(db, `SELECT id FROM projects WHERE id = ? AND client_id = ?`, project_id, client.id), 'הפרויקט לא שייך ללקוח הזה')

  // שורות
  if (!Array.isArray(b.lines) || !b.lines.length) fail(400, 'צריך לפחות שורה אחת')
  if (b.lines.length > 60) fail(400, 'יותר מדי שורות')
  const lines = (b.lines as Record<string, unknown>[]).map((l, i) => {
    if (!l || typeof l !== 'object') fail(400, 'שורה לא תקינה')
    const description = str(l, 'description', { required: true, max: 300 })!
    const quantity = num(l, 'quantity') ?? 1
    if (!(quantity > 0) || quantity > 10000) fail(400, `כמות לא תקינה בשורה ${i + 1}`)
    const unit_price = int(l, 'unit_price', { required: true, min: 0, max: 100_000_000 })!
    return { description, quantity, unit_price, total: Math.round(quantity * unit_price) }
  })
  const total = lines.reduce((s, l) => s + l.total, 0)
  if (total <= 0) fail(400, 'הסכום הכולל צריך להיות גדול מאפס')

  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date ?? '')) ? String(b.date) : israelDate()
  const due = /^\d{4}-\d{2}-\d{2}$/.test(String(b.due_date ?? '')) ? String(b.due_date) : null
  const description = str(b, 'description', { max: 300 })
  let method: string | null = null
  if (type === 'receipt') {
    const p = (b.payment && typeof b.payment === 'object' ? b.payment : {}) as Record<string, unknown>
    method = oneOf(p, 'method', METHODS, 'transfer')
  }

  // דרישת תשלום שהקבלה סוגרת, ותשלום ישן שהקבלה מופקת עליו
  const request_id = type === 'receipt' ? str(b, 'request_id') : null
  const request = request_id ? must(await first<Doc>(db, `SELECT * FROM documents WHERE id = ? AND sumit_type = 13`, request_id), 'דרישת התשלום לא נמצאה') : null
  const payment_id = type === 'receipt' ? str(b, 'payment_id') : null
  if (payment_id) {
    const p = must(await first<{ document_id: string | null }>(db, `SELECT document_id FROM payments WHERE id = ?`, payment_id), 'התשלום לא נמצא')
    if (p.document_id) fail(409, 'כבר הופקה קבלה על התשלום הזה')
  }

  const email = str(b, 'email', { max: 200 }) ?? client.email
  const send = bool(b, 'send_email')
  if (send && !email) fail(400, 'אין כתובת מייל ללקוח')

  // לקוח שעוד לא בסאמיט נפתח שם קודם, עם המייל והטלפון שלו, כדי שהמסמך יישלח לכתובת שבכרטיס
  if (!client.sumit_customer_id) {
    try { client.sumit_customer_id = await pushCustomer(c.env, client.id) } catch (e) { console.error('sumit push', e) }
  }
  const customer = client.sumit_customer_id
    ? { ID: client.sumit_customer_id, Name: client.name, SearchMode: 0 }
    : { Name: client.name, Phone: client.phone, EmailAddress: client.email, ExternalIdentifier: client.id, SearchMode: 0 }
  const items = lines.map(l => ({ Quantity: l.quantity, UnitPrice: l.unit_price / 100, Description: l.description, Item: { Name: ITEM_NAME, SearchMode: 3 } }))
  const docDesc = description ?? (type === 'receipt' ? lines.map(l => l.description).join(', ').slice(0, 300) : null)
  const payload: Record<string, unknown> = {
    Details: {
      Type: sumitType, Date: date, DueDate: due, Customer: customer, Language: 0, Description: docDesc,
      SendByEmail: send ? { EmailAddress: email, Original: true, SendAsPaymentRequest: type === 'payment_request' } : null,
    },
    Items: type === 'receipt' ? [] : items,
    Payments: type === 'receipt' ? [sumitPayment(method!, total, date)] : [],
    OriginalDocumentID: request?.sumit_id ?? null,
  }
  const r = await sumit<{ DocumentID: number; DocumentNumber: number | null; CustomerID: number; DocumentDownloadURL: string | null; DocumentPaymentURL: string | null }>(
    c.env, '/accounting/documents/create/', payload)

  // שומרים אצלנו. אם משהו כאן נכשל, הסנכרון הבא יביא את המסמך מסאמיט
  const id = uid()
  const at = nowIso()
  const stmts: D1PreparedStatement[] = [
    db.prepare(`INSERT INTO documents (id, sumit_id, sumit_type, number, sumit_customer_id, customer_name, client_id, project_id, doc_date, due_date,
        amount, description, method, request_id, payment_id, download_url, payment_url, source, synced_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'system',?)
      ON CONFLICT(sumit_id) DO UPDATE SET client_id = excluded.client_id, project_id = excluded.project_id, method = excluded.method,
        request_id = excluded.request_id, payment_id = excluded.payment_id, source = 'system'`)
      .bind(id, r.DocumentID, sumitType, r.DocumentNumber ?? null, r.CustomerID || null, client.name, client.id, project_id, date, due,
        total, docDesc, method, request?.id ?? null, payment_id,
        r.DocumentDownloadURL ?? null, r.DocumentPaymentURL ?? null, at),
    ...lines.map((l, i) => db.prepare(`INSERT INTO document_lines (id, document_id, description, quantity, unit_price, sort)
        SELECT ?, id, ?, ?, ?, ? FROM documents WHERE sumit_id = ?`).bind(uid(), l.description, l.quantity, l.unit_price, i, r.DocumentID)),
  ]
  if (!client.sumit_customer_id && r.CustomerID)
    stmts.push(db.prepare(`UPDATE clients SET sumit_customer_id = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM clients WHERE sumit_customer_id = ?)`)
      .bind(r.CustomerID, client.id, r.CustomerID))
  if (request) stmts.push(db.prepare(`UPDATE documents SET closed_at = ? WHERE id = ?`).bind(at, request.id))
  if (payment_id) stmts.push(db.prepare(`UPDATE payments SET document_id = (SELECT id FROM documents WHERE sumit_id = ?) WHERE id = ?`).bind(r.DocumentID, payment_id))
  await db.batch(stmts)
  return c.json(await first<Doc>(db, `${DOC_SQL} WHERE d.sumit_id = ?`, r.DocumentID), 201)
})

/** שיוך מסמך ללקוח ולפרויקט (למשל מסמך שנוצר ישירות בסאמיט) */
documents.patch('/:id', async c => {
  const db = c.env.DB
  const d = must(await first<Doc>(db, `SELECT * FROM documents WHERE id = ?`, c.req.param('id')), 'המסמך לא נמצא')
  const b = await body(c.req.raw)
  const client_id = 'client_id' in b ? str(b, 'client_id') : d.client_id
  if (client_id) must(await first(db, `SELECT id FROM clients WHERE id = ?`, client_id), 'הלקוח לא נמצא')
  const project_id = 'project_id' in b ? str(b, 'project_id') : client_id === d.client_id ? d.project_id : null
  if (project_id) must(await first(db, `SELECT id FROM projects WHERE id = ? AND client_id IS ?`, project_id, client_id), 'הפרויקט לא שייך ללקוח הזה')
  const stmts = [db.prepare(`UPDATE documents SET client_id = ?, project_id = ? WHERE id = ?`).bind(client_id, project_id, d.id)]
  // שיוך לקוח מלמד את המערכת מי הלקוח בסאמיט, וכל שאר המסמכים שלו משויכים איתו
  if (client_id && d.sumit_customer_id && b.link_customer === true) {
    stmts.push(db.prepare(`UPDATE clients SET sumit_customer_id = ? WHERE id = ? AND sumit_customer_id IS NULL AND NOT EXISTS (SELECT 1 FROM clients WHERE sumit_customer_id = ?)`)
      .bind(d.sumit_customer_id, client_id, d.sumit_customer_id))
    stmts.push(db.prepare(`UPDATE documents SET client_id = ? WHERE client_id IS NULL AND sumit_customer_id = ?`).bind(client_id, d.sumit_customer_id))
  }
  await db.batch(stmts)
  return c.json(await first<Doc>(db, `${DOC_SQL} WHERE d.id = ?`, d.id))
})

/** סגירה ידנית של דרישת תשלום (למשל כשהקבלה הופקה ישירות בסאמיט), או פתיחה מחדש */
documents.post('/:id/close', async c => {
  const d = must(await first<Doc>(c.env.DB, `SELECT * FROM documents WHERE id = ? AND sumit_type = 13`, c.req.param('id')), 'דרישת התשלום לא נמצאה')
  const b = await body(c.req.raw)
  await run(c.env.DB, `UPDATE documents SET closed_at = ? WHERE id = ?`, b.reopen === true ? null : nowIso(), d.id)
  return c.json(await first<Doc>(c.env.DB, `${DOC_SQL} WHERE d.id = ?`, d.id))
})

/** PDF מסאמיט (עותק) */
documents.get('/:id/pdf', async c => {
  const d = must(await first<Doc>(c.env.DB, `SELECT * FROM documents WHERE id = ?`, c.req.param('id')), 'המסמך לא נמצא')
  if (!d.sumit_id) fail(404, 'למסמך הזה אין קובץ בסאמיט')
  const res = await sumitPdf(c.env, d.sumit_id)
  return new Response(res.body, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="doc-${d.number ?? d.sumit_id}.pdf"`, 'Cache-Control': 'private, max-age=300' } })
})

/** שליחה במייל דרך סאמיט */
documents.post('/:id/send', async c => {
  const d = must(await first<Doc>(c.env.DB, `SELECT d.*, c.email AS client_email FROM documents d LEFT JOIN clients c ON c.id = d.client_id WHERE d.id = ?`, c.req.param('id')), 'המסמך לא נמצא')
  const b = await body(c.req.raw)
  const email = str(b, 'email', { max: 200 }) ?? (d as Doc & { client_email: string | null }).client_email
  await sumit(c.env, '/accounting/documents/send/', { EntityID: d.sumit_id, EmailAddress: email, Original: true, PersonalMessage: str(b, 'message', { max: 1000 }) })
  return c.json({ ok: true, email })
})

/** ביטול קבלה: סאמיט מפיק מסמך ביטול (קבלת זיכוי), וההכנסה יורדת בהתאם */
documents.post('/:id/cancel', async c => {
  const db = c.env.DB
  const d = must(await first<Doc>(db, `SELECT * FROM documents WHERE id = ?`, c.req.param('id')), 'המסמך לא נמצא')
  if (![SUMIT_TYPE.receipt, SUMIT_TYPE.invoice_receipt].includes(d.sumit_type as 1 | 2)) fail(400, 'אפשר לבטל רק קבלה')
  if (d.cancelled_at) fail(409, 'המסמך כבר בוטל')
  const b = await body(c.req.raw)
  const reason = str(b, 'reason', { required: true, max: 300 })!
  const r = await sumit<{ DocumentID: number; DocumentNumber: number | null; DocumentDownloadURL: string | null }>(c.env, '/accounting/documents/cancel/', { DocumentID: d.sumit_id, Description: reason })
  const at = nowIso()
  const creditType = d.sumit_type === SUMIT_TYPE.receipt ? SUMIT_TYPE.credit_receipt : SUMIT_TYPE.credit_invoice_receipt
  await db.batch([
    db.prepare(`INSERT INTO documents (id, sumit_id, sumit_type, number, sumit_customer_id, customer_name, client_id, project_id, doc_date, amount, description, cancel_of, download_url, source, synced_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'system',?)
      ON CONFLICT(sumit_id) DO UPDATE SET cancel_of = excluded.cancel_of, client_id = excluded.client_id, project_id = excluded.project_id`)
      .bind(uid(), r.DocumentID, creditType, r.DocumentNumber ?? null, d.sumit_customer_id, d.customer_name, d.client_id, d.project_id, israelDate(), d.amount, `ביטול: ${reason}`, d.id, r.DocumentDownloadURL ?? null, at),
    db.prepare(`UPDATE documents SET cancelled_at = ? WHERE id = ?`).bind(at, d.id),
    // קבלה שסגרה דרישה: הדרישה חוזרת להיות פתוחה
    db.prepare(`UPDATE documents SET closed_at = NULL WHERE id = ?`).bind(d.request_id),
    db.prepare(`UPDATE payments SET document_id = NULL WHERE document_id = ?`).bind(d.id),
  ])
  return c.json({ ok: true })
})
