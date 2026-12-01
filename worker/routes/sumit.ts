// חיבור לסאמיט: בדיקת חיבור, ייבוא לקוחות (עם מסך התאמה), ייבוא היסטוריית מסמכים וסנכרון.
// הייבוא רץ עמוד אחרי עמוד מהדפדפן, כדי שכל בקשה תהיה קצרה.
import { Hono } from 'hono'
import type { AppEnv } from '../env'
import { all, first, uid, fail, nowIso } from '../lib/db'
import { body, int, str } from '../lib/validate'
import { sumit, sumitConfigured, pushCustomer } from '../lib/sumit'
import { syncDocsPage, syncExpensesPage, syncRecent } from './documents'
import type { SumitCustomerRow } from '../../shared/types'

interface SumitCustomer { ID: number | null; Name: string | null; Phone: string | null; EmailAddress: string | null; CompanyNumber: string | null }

/** צבעים יציבים מתוך השם (כמו בלקוח חדש רגיל) */
function colorsFromName(name: string): [string, string] {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  const hue = h % 360
  const hsl = (H: number, s: number, l: number) => {
    s /= 100; l /= 100
    const k = (n: number) => (n + H / 30) % 12
    const a = s * Math.min(l, 1 - l)
    const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))))
    return '#' + [f(0), f(8), f(4)].map(x => x.toString(16).padStart(2, '0')).join('')
  }
  return [hsl(hue, 85, 68), hsl((hue + 70) % 360, 70, 52)]
}

const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '').replace(/^972/, '0')
const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/["'׳״\s-]/g, '')

export const sumitRoutes = new Hono<AppEnv>()

/** מצב החיבור: האם יש מפתחות, שם החברה בסאמיט, מתי היה הסנכרון האחרון */
sumitRoutes.get('/status', async c => {
  const last = await first<{ value: string }>(c.env.DB, `SELECT value FROM settings WHERE key = 'sumit_last_sync'`)
  const counts = await first<{ docs: number; pending: number; unassigned: number; linked: number }>(c.env.DB, `SELECT
    (SELECT COUNT(*) FROM documents) AS docs,
    (SELECT COUNT(*) FROM sumit_customers WHERE status = 'pending') AS pending,
    (SELECT COUNT(*) FROM documents WHERE client_id IS NULL) AS unassigned,
    (SELECT COUNT(*) FROM clients WHERE sumit_customer_id IS NOT NULL) AS linked`)
  return c.json({ configured: sumitConfigured(c.env), last_sync: last ? JSON.parse(last.value) : null, ...counts })
})

/** בדיקת חיבור: מביאה את פרטי החברה מסאמיט */
sumitRoutes.post('/test', async c => {
  const r = await sumit<{ Company: { Name: string | null; CorporateNumber: string | null; EmailAddress: string | null } }>(c.env, '/website/companies/getdetails/')
  return c.json({ ok: true, company: r.Company?.Name ?? null, corporate_number: r.Company?.CorporateNumber ?? null })
})

/** ייבוא עמוד של לקוחות מסאמיט לטבלת ההמתנה. { start } */
sumitRoutes.post('/customers/fetch', async c => {
  const b = await body(c.req.raw)
  const start = int(b, 'start', { min: 0 }) ?? 0
  const size = 200
  const r = await sumit<{ Customers: SumitCustomer[] | null; HasNextPage: boolean }>(c.env, '/accounting/customers/list/', { Paging: { StartIndex: start, PageSize: size } })
  const list = (r.Customers ?? []).filter(x => x.ID)
  if (list.length) await c.env.DB.batch(list.map(x => c.env.DB.prepare(
    `INSERT INTO sumit_customers (sumit_id, name, phone, email, company_number, status, client_id)
     VALUES (?1, ?2, ?3, ?4, ?5, CASE WHEN EXISTS (SELECT 1 FROM clients WHERE sumit_customer_id = ?1) THEN 'linked' ELSE 'pending' END,
       (SELECT id FROM clients WHERE sumit_customer_id = ?1))
     ON CONFLICT(sumit_id) DO UPDATE SET name = excluded.name, phone = excluded.phone, email = excluded.email, company_number = excluded.company_number, fetched_at = ?6`,
  ).bind(x.ID, x.Name ?? null, x.Phone ?? null, x.EmailAddress ?? null, x.CompanyNumber ?? null, nowIso())))
  return c.json({ count: list.length, next: r.HasNextPage ? start + size : null })
})

/** הלקוחות שממתינים להתאמה, עם הצעה: לקוח קיים שמתאים בטלפון, מייל או שם */
sumitRoutes.get('/customers', async c => {
  const db = c.env.DB
  const [pending, clients] = await Promise.all([
    all<SumitCustomerRow>(db, `SELECT s.*, (SELECT COUNT(*) FROM documents d WHERE d.sumit_customer_id = s.sumit_id) AS docs
      FROM sumit_customers s WHERE s.status = 'pending' ORDER BY s.name COLLATE NOCASE`),
    all<{ id: string; name: string; phone: string | null; email: string | null }>(db, `SELECT id, name, phone, email FROM clients WHERE sumit_customer_id IS NULL`),
  ])
  const byPhone = new Map<string, string>(), byEmail = new Map<string, string>(), byName = new Map<string, string>()
  for (const k of clients) {
    if (digits(k.phone).length >= 9) byPhone.set(digits(k.phone), k.id)
    if (k.email) byEmail.set(k.email.toLowerCase().trim(), k.id)
    if (norm(k.name)) byName.set(norm(k.name), k.id)
  }
  for (const s of pending) {
    const p = digits(s.phone)
    const m = (p.length >= 9 && byPhone.get(p)) || (s.email && byEmail.get(s.email.toLowerCase().trim())) || byName.get(norm(s.name))
    s.suggest_client_id = m || null
    s.suggest_reason = !m ? null : p.length >= 9 && byPhone.get(p) === m ? 'טלפון' : s.email && byEmail.get(s.email.toLowerCase().trim()) === m ? 'מייל' : 'שם'
  }
  return c.json(pending)
})

/** החלטות ההתאמה: { decisions: [{ sumit_id, action: 'link'|'create'|'skip', client_id? }] } */
sumitRoutes.post('/customers/apply', async c => {
  const db = c.env.DB
  const b = await body(c.req.raw)
  if (!Array.isArray(b.decisions)) fail(400, 'חסרות החלטות')
  const decisions = (b.decisions as Record<string, unknown>[]).slice(0, 2000)
  const rows = new Map((await all<SumitCustomerRow>(db, `SELECT * FROM sumit_customers WHERE status = 'pending'`)).map(r => [r.sumit_id, r]))
  const free = new Set((await all<{ id: string }>(db, `SELECT id FROM clients WHERE sumit_customer_id IS NULL`)).map(r => r.id))
  const stmts: D1PreparedStatement[] = []
  let linked = 0, created = 0, skipped = 0
  for (const d of decisions) {
    const sid = int(d, 'sumit_id', { required: true })!
    const row = rows.get(sid); if (!row) continue
    const action = str(d, 'action')
    if (action === 'link') {
      const cid = str(d, 'client_id')
      if (!cid || !free.has(cid)) continue   // לקוח שכבר מחובר ללקוח אחר בסאמיט לא מחובר פעמיים
      free.delete(cid)
      stmts.push(db.prepare(`UPDATE clients SET sumit_customer_id = ?, phone = COALESCE(phone, ?), email = COALESCE(email, ?) WHERE id = ?`).bind(sid, row.phone, row.email, cid))
      stmts.push(db.prepare(`UPDATE sumit_customers SET status = 'linked', client_id = ? WHERE sumit_id = ?`).bind(cid, sid))
      linked++
    } else if (action === 'create') {
      const id = uid()
      const name = (row.name ?? '').trim() || `לקוח ${sid}`
      const [ca, cb] = colorsFromName(name)
      stmts.push(db.prepare(`INSERT INTO clients (id, name, kind, type_id, is_group, phone, email, color_a, color_b, sumit_customer_id)
        VALUES (?, ?, 'artist', (SELECT id FROM client_types WHERE id = 'artist'), 0, ?, ?, ?, ?, ?)`).bind(id, name.slice(0, 120), row.phone, row.email, ca, cb, sid))
      stmts.push(db.prepare(`UPDATE sumit_customers SET status = 'created', client_id = ? WHERE sumit_id = ?`).bind(id, sid))
      created++
    } else if (action === 'skip') {
      stmts.push(db.prepare(`UPDATE sumit_customers SET status = 'skipped' WHERE sumit_id = ?`).bind(sid))
      skipped++
    }
  }
  // המסמכים של כל לקוח שחובר משויכים אליו
  stmts.push(db.prepare(`UPDATE documents SET client_id = (SELECT id FROM clients WHERE clients.sumit_customer_id = documents.sumit_customer_id)
    WHERE client_id IS NULL AND sumit_customer_id IN (SELECT sumit_customer_id FROM clients WHERE sumit_customer_id IS NOT NULL)`))
  for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90))
  return c.json({ linked, created, skipped })
})

/** החזרת לקוחות שדולגו לרשימת ההמתנה */
sumitRoutes.post('/customers/unskip', async c => {
  const r = await c.env.DB.prepare(`UPDATE sumit_customers SET status = 'pending' WHERE status = 'skipped'`).run()
  return c.json({ count: r.meta.changes })
})

/** ייבוא עמוד של היסטוריית מסמכים. { start } */
sumitRoutes.post('/documents/fetch', async c => {
  const b = await body(c.req.raw)
  const start = int(b, 'start', { min: 0 }) ?? 0
  const r = await syncDocsPage(c.env, { start, size: 150 })
  if (r.next == null) await c.env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('sumit_last_sync', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .bind(JSON.stringify(nowIso())).run()
  return c.json(r)
})

/** ייבוא עמוד של הוצאות (מסמכי ספקים). { start } */
sumitRoutes.post('/expenses/fetch', async c => {
  const b = await body(c.req.raw)
  return c.json(await syncExpensesPage(c.env, { start: int(b, 'start', { min: 0 }) ?? 0, size: 150 }))
})

/** פתיחה או עדכון של לקוח אחד בסאמיט (כפתור בכרטיס הלקוח) */
sumitRoutes.post('/customers/push/:clientId', async c => {
  if (!sumitConfigured(c.env)) fail(409, 'סאמיט עוד לא מחובר')
  return c.json({ sumit_customer_id: await pushCustomer(c.env, c.req.param('clientId')) })
})

/** סנכרון עכשיו (מה שהשתנה ב-45 הימים האחרונים) */
sumitRoutes.post('/sync', async c => c.json(await syncRecent(c.env)))
