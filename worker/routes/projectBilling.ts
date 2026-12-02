// מוצרים בפרויקט, וסגירת פרויקט: שימי בוחר אילו שעות לחייב, איך לעגל ואיך לתמחר.
// השעות האמיתיות נשארות פנימיות; ללקוח יוצא רק מה שנבחר (שעות מעוגלות, מוצרים, סכומים).
import { Hono } from 'hono'
import type { AppEnv } from '../env'
import { all, first, run, uid, must, fail, nowIso } from '../lib/db'
import { body, str, int, num, oneOf, iso } from '../lib/validate'
import { getSettings } from './settings'
import { SECONDS_SQL } from './clients'
import { fixedPrice, fixedCharged } from './money'
import type { BillLine, BillingMode, Charge, Client, Project, ProjectBilling, ProjectProduct, WorkKind } from '../../shared/types'

const UNITS = ['hour', 'song', 'project', 'day', 'unit'] as const

// ---------- מוצרים בפרויקט ----------
export const projectProducts = new Hono<AppEnv>()

projectProducts.get('/', async c => {
  const project_id = c.req.query('project_id') ?? fail(400, 'חסר פרויקט')
  return c.json(await all<ProjectProduct>(c.env.DB, `SELECT * FROM project_products WHERE project_id = ? ORDER BY sort, created_at`, project_id))
})

/** הוספה: מהמחירון (product_id) או בשם חופשי. כמות ומחיר אפשר לשנות לפרויקט הזה */
projectProducts.post('/', async c => {
  const b = await body(c.req.raw)
  const project_id = str(b, 'project_id', { required: true })!
  must(await first(c.env.DB, `SELECT id FROM projects WHERE id = ?`, project_id), 'הפרויקט לא נמצא')
  const product_id = str(b, 'product_id')
  const p = product_id ? must(await first<{ name: string; unit: string; price: number }>(c.env.DB,
    `SELECT name, unit, price FROM products WHERE id = ?`, product_id), 'המוצר לא נמצא במחירון') : null
  const name = str(b, 'name', { max: 160 }) ?? p?.name ?? fail(400, 'חסר שם למוצר')
  const quantity = num(b, 'quantity') ?? 1
  if (!(quantity > 0) || quantity > 10000) fail(400, 'כמות לא תקינה')
  const unit_price = int(b, 'unit_price', { min: 0 }) ?? p?.price ?? fail(400, 'חסר מחיר')
  const unit = 'unit' in b ? oneOf(b, 'unit', UNITS) : (p?.unit as typeof UNITS[number] | undefined) ?? 'unit'
  const max = await first<{ m: number }>(c.env.DB, `SELECT COALESCE(MAX(sort),0) AS m FROM project_products WHERE project_id = ?`, project_id)
  const id = uid()
  await run(c.env.DB, `INSERT INTO project_products (id, project_id, product_id, name, unit, quantity, unit_price, notes, sort) VALUES (?,?,?,?,?,?,?,?,?)`,
    id, project_id, product_id, name, unit, quantity, unit_price, str(b, 'notes', { max: 1000 }), (max?.m ?? 0) + 1)
  return c.json(await first<ProjectProduct>(c.env.DB, `SELECT * FROM project_products WHERE id = ?`, id), 201)
})

projectProducts.patch('/:id', async c => {
  const pp = must(await first<ProjectProduct>(c.env.DB, `SELECT * FROM project_products WHERE id = ?`, c.req.param('id')), 'המוצר לא נמצא')
  if (pp.charge_id) fail(409, 'המוצר הזה כבר חויב. כדי לשנות אותו, מחקו קודם את החיוב')
  const b = await body(c.req.raw)
  const sets: string[] = []; const vals: unknown[] = []
  if ('name' in b) { sets.push('name = ?'); vals.push(str(b, 'name', { required: true, max: 160 })) }
  if ('quantity' in b) { const q = num(b, 'quantity'); if (!(q && q > 0 && q <= 10000)) fail(400, 'כמות לא תקינה'); sets.push('quantity = ?'); vals.push(q) }
  if ('unit_price' in b) { sets.push('unit_price = ?'); vals.push(int(b, 'unit_price', { required: true, min: 0 })) }
  if ('notes' in b) { sets.push('notes = ?'); vals.push(str(b, 'notes', { max: 1000 })) }
  if (!sets.length) fail(400, 'אין מה לעדכן')
  await run(c.env.DB, `UPDATE project_products SET ${sets.join(', ')} WHERE id = ?`, ...vals, pp.id)
  return c.json(await first<ProjectProduct>(c.env.DB, `SELECT * FROM project_products WHERE id = ?`, pp.id))
})

projectProducts.delete('/:id', async c => {
  const pp = must(await first<ProjectProduct>(c.env.DB, `SELECT * FROM project_products WHERE id = ?`, c.req.param('id')), 'המוצר לא נמצא')
  if (pp.charge_id) fail(409, 'המוצר הזה כבר חויב. מחקו קודם את החיוב')
  await run(c.env.DB, `DELETE FROM project_products WHERE id = ?`, pp.id)
  return c.json({ ok: true })
})

// ---------- מה פתוח לחיוב, וסגירה ----------
export const projectBilling = new Hono<AppEnv>()

export async function billingOf(db: D1Database, projectId: string): Promise<ProjectBilling> {
  const project = must(await first<Project>(db, `SELECT * FROM projects WHERE id = ?`, projectId), 'הפרויקט לא נמצא')
  const [client, settings, entries, products, money, fixedDone, songs] = await Promise.all([
    first<Client>(db, `SELECT * FROM clients WHERE id = ?`, project.client_id),
    getSettings(db),
    all<{ id: string; kind: WorkKind; seconds: number }>(db,
      `SELECT id, kind, ${SECONDS_SQL} AS seconds FROM time_entries
       WHERE project_id = ? AND ended_at IS NOT NULL AND charge_id IS NULL ORDER BY started_at`, projectId),
    all<ProjectProduct>(db, `SELECT * FROM project_products WHERE project_id = ? AND charge_id IS NULL ORDER BY sort, created_at`, projectId),
    first<{ charged: number; paid: number }>(db,
      `SELECT (SELECT COALESCE(SUM(amount),0) FROM charges WHERE project_id = ?1) AS charged,
              (SELECT COALESCE(SUM(amount),0) FROM payments WHERE project_id = ?1) AS paid`, projectId),
    fixedCharged(db, projectId),
    all<{ id: string; title: string }>(db, `SELECT id, title FROM tracks WHERE project_id = ? AND status = 'done' AND charge_id IS NULL ORDER BY sort, created_at`, projectId),
  ])
  const mode: BillingMode = project.billing_mode ?? settings.billing_mode
  const byKind = new Map<WorkKind, { kind: WorkKind; seconds: number; sessions: number; entry_ids: string[] }>()
  for (const e of entries) {
    const k = byKind.get(e.kind) ?? { kind: e.kind, seconds: 0, sessions: 0, entry_ids: [] }
    k.seconds += Math.max(0, e.seconds); k.sessions++; k.entry_ids.push(e.id)
    byKind.set(e.kind, k)
  }
  const order: WorkKind[] = ['recording', 'edit', 'mix', 'master', 'production']
  return {
    project_id: project.id, client_id: project.client_id, mode,
    hourly_rate: (mode === 'hourly' ? project.unit_price : null) ?? client?.hourly_rate ?? settings.default_rate,
    song_price: (mode === 'per_song' ? project.unit_price : null) ?? settings.default_song_price ?? null,
    project_price: mode === 'fixed' ? fixedPrice(project) : project.quote_amount ?? null,
    charged: money?.charged ?? 0, fixed_charged: fixedDone, paid: money?.paid ?? 0,
    round_step: settings.round_step, round_dir: settings.round_dir, songs_open: songs,
    hours: [...byKind.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)),
    products,
  }
}

projectBilling.get('/:id/billing', async c => c.json(await billingOf(c.env.DB, c.req.param('id'))))

/**
 * חיוב מתוך הפרויקט: שורות שנבחרו בחלון הסגירה. כל שורה = חיוב אחד.
 * שעות שחויבו מסומנות, כדי שלא יחויבו פעמיים. close: true סוגר את הפרויקט.
 */
projectBilling.post('/:id/bill', async c => {
  const projectId = c.req.param('id')
  const b = await body(c.req.raw)
  const billing = await billingOf(c.env.DB, projectId)
  const raw = Array.isArray(b.lines) ? b.lines as Record<string, unknown>[] : []
  if (raw.length > 50) fail(400, 'יותר מדי שורות')
  const openEntries = new Map(billing.hours.flatMap(h => h.entry_ids.map(id => [id, h.kind] as const)))
  const openProducts = new Map(billing.products.map(p => [p.id, p]))
  const usedEntries = new Set<string>()
  const charged_at = iso(b, 'charged_at') ?? nowIso()
  const stmts: D1PreparedStatement[] = []
  const ids: string[] = []
  const lines: BillLine[] = []

  for (const l of raw) {
    const description = str(l, 'description', { required: true, max: 300 })!
    const amount = int(l, 'amount', { required: true, min: 0, max: 100_000_000 })!
    const id = uid()
    let quantity: number | null = null, unit_price: number | null = null, billed: number | null = null, real: number | null = null
    if (l.type === 'hours') {
      const eids = Array.isArray(l.entry_ids) ? l.entry_ids.filter((x): x is string => typeof x === 'string') : []
      if (!eids.length) fail(400, 'שורת שעות בלי סשנים')
      for (const e of eids) {
        if (!openEntries.has(e)) fail(409, 'חלק מהשעות כבר חויבו או השתנו. סגרו ופתחו את החלון שוב')
        if (usedEntries.has(e)) fail(400, 'אותו סשן מופיע בשתי שורות')
        usedEntries.add(e)
      }
      // השעות האמיתיות מחושבות כאן מחדש. העיגול הוא מה ששימי בחר
      real = (await first<{ s: number }>(c.env.DB,
        `SELECT COALESCE(SUM(${SECONDS_SQL}),0) AS s FROM time_entries WHERE id IN (${eids.map(() => '?').join(',')})`, ...eids))?.s ?? 0
      billed = int(l, 'billed_seconds', { min: 0, max: 10_000 * 3600 }) ?? real
      unit_price = int(l, 'rate', { min: 0 })
      quantity = Math.round((billed / 3600) * 100) / 100
      // הסכום מחושב כאן מחדש: שעות לחיוב (שתי ספרות) × תעריף. לא סומכים על מה שהדפדפן שלח
      if (unit_price != null && amount !== Math.round(quantity * unit_price)) fail(400, 'הסכום של שורת השעות לא תואם לשעות ולתעריף. סגרו ופתחו את החלון שוב')
      if (!amount) fail(400, 'שורת שעות של 0 ש"ח: בדקו את התעריף לשעה, או הורידו את הסימון מהשורה')
      for (const e of eids) stmts.push(c.env.DB.prepare(`UPDATE time_entries SET charge_id = ? WHERE id = ? AND charge_id IS NULL`).bind(id, e))
      lines.push({ type: 'hours', kinds: [...new Set(eids.map(e => openEntries.get(e)!))], entry_ids: eids, real_seconds: real, billed_seconds: billed, rate: unit_price ?? 0, description, amount })
    } else if (l.type === 'product') {
      const ppId = str(l, 'project_product_id', { required: true })!
      const pp = openProducts.get(ppId) ?? fail(409, 'המוצר כבר חויב או הוסר. סגרו ופתחו את החלון שוב')
      openProducts.delete(ppId)
      quantity = pp.quantity; unit_price = pp.unit_price
      stmts.push(c.env.DB.prepare(`UPDATE project_products SET charge_id = ? WHERE id = ? AND charge_id IS NULL`).bind(id, pp.id))
      lines.push({ type: 'product', project_product_id: pp.id, description, quantity, unit_price, amount })
    } else {
      quantity = num(l, 'quantity'); unit_price = int(l, 'unit_price', { min: 0 })
      // שורת שירים: השירים שנספרו בה מסומנים כמחויבים, כדי שחיוב הבא לא יספור אותם שוב
      if (l.songs === true && Array.isArray(l.track_ids)) {
        const open = new Set(billing.songs_open.map(t => t.id))
        for (const t of l.track_ids.filter((x): x is string => typeof x === 'string' && open.has(x)))
          stmts.push(c.env.DB.prepare(`UPDATE tracks SET charge_id = ? WHERE id = ? AND charge_id IS NULL`).bind(id, t))
      }
      lines.push({ type: 'custom', description, amount, ...(quantity != null ? { quantity } : {}), ...(unit_price != null ? { unit_price } : {}) })
    }
    ids.push(id)
    stmts.unshift(c.env.DB.prepare(
      `INSERT INTO charges (id, client_id, project_id, description, amount, charged_at, quantity, unit_price, billed_seconds, real_seconds) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).bind(id, billing.client_id, projectId, description, amount, charged_at, quantity, unit_price, billed, real))
  }
  const close = b.close === true
  if (!stmts.length && !close) fail(400, 'לא נבחר מה לחייב')
  // פרויקט לפי שיר או במחיר כולל: השעות שלא חויבו בשורות שעות כלולות במחיר. הן מתחברות לחיוב הראשון
  // של הפעם הזו (או לחיוב האחרון בפרויקט, כשרק סוגרים), כדי שלא יופיעו לנצח כ"לא חויב".
  // מחיקת החיוב הזה מחזירה אותן להיות פתוחות
  if (billing.mode !== 'hourly') {
    const left = [...openEntries.keys()].filter(e => !usedEntries.has(e))
    const cover = ids[0] ?? (close ? (await first<{ id: string }>(c.env.DB, `SELECT id FROM charges WHERE project_id = ? ORDER BY charged_at DESC LIMIT 1`, projectId))?.id : null)
    if (cover && left.length) for (const e of left) stmts.push(c.env.DB.prepare(`UPDATE time_entries SET charge_id = ? WHERE id = ? AND charge_id IS NULL`).bind(cover, e))
  }
  if (close) {
    stmts.push(c.env.DB.prepare(`UPDATE projects SET stage = 'closed', status = 'done', closed_at = COALESCE(closed_at, ?) WHERE id = ?`).bind(nowIso(), projectId))
  }
  if (stmts.length) await c.env.DB.batch(stmts)
  const charges = ids.length ? await all<Charge>(c.env.DB, `SELECT * FROM charges WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids) : []
  return c.json({ charges, lines, closed: close }, 201)
})
