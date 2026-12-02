import { Hono } from 'hono'
import type { AppEnv, Env } from '../env'
import { pushCustomer } from '../lib/sumit'
import { unbilledFor, fixedPrice, fixedCharged } from './money'
import { all, first, run, uid, must, nowIso, fail } from '../lib/db'
import { body, str, oneOf, int, color, bool, num } from '../lib/validate'
import { israelDayRange } from '../../shared/time'
import { colorsFromName } from '../../shared/colors'
import { getSettings } from './settings'
import { projectTracks, projectContacts } from './tracks'
import { APPT_LIST_SQL } from './calendar'
import type { Appointment, Charge, Client, ClientSummary, Payment, Project, ProjectCard, TimeEntry, Note, Reminder } from '../../shared/types'
import { roundSeconds } from '../../shared/types'

const KINDS = ['artist', 'band', 'choir', 'podcast', 'other'] as const
const BILLING = ['hourly', 'per_song', 'fixed'] as const
const STAGES = ['not_started', 'in_progress', 'closed'] as const

// שניות נטו של סשנים שהסתיימו, מחושב ב-SQL
export const SECONDS_SQL = `CAST(ROUND((julianday(ended_at) - julianday(started_at)) * 86400) AS INTEGER) - paused_seconds`

const SUMMARY_SQL = `
SELECT c.*,
  (SELECT COALESCE(SUM(amount),0) FROM charges  WHERE client_id = c.id)
- (SELECT COALESCE(SUM(amount),0) FROM payments WHERE client_id = c.id)                AS balance,
  (SELECT COALESCE(SUM(${SECONDS_SQL}),0) FROM time_entries
     WHERE client_id = c.id AND ended_at IS NOT NULL)                                  AS seconds,
  (SELECT MAX(started_at) FROM time_entries WHERE client_id = c.id)                     AS last_session,
  (SELECT MIN(starts_at) FROM appointments
     WHERE client_id = c.id AND status = 'scheduled' AND starts_at >= ?1)               AS next_appt,
  EXISTS(SELECT 1 FROM appointments WHERE client_id = c.id AND status != 'cancelled'
     AND starts_at >= ?2 AND starts_at < ?3)                                           AS today,
  (SELECT title FROM projects WHERE client_id = c.id AND status = 'active'
     ORDER BY created_at DESC LIMIT 1)                                                 AS project_title,
  (SELECT COUNT(*) FROM projects WHERE client_id = c.id AND status = 'active')         AS active_projects,
  (SELECT group_concat(title, ' ') FROM projects WHERE client_id = c.id)               AS project_titles,
  (SELECT label FROM client_types WHERE id = c.type_id)                                AS type_label
FROM clients c`

export const clients = new Hono<AppEnv>()

clients.get('/', async c => {
  const [d0, d1] = israelDayRange()
  const archived = c.req.query('archived') === '1'
  const rows = await all<ClientSummary>(c.env.DB,
    `${SUMMARY_SQL} WHERE c.archived_at IS ${archived ? 'NOT' : ''} NULL ORDER BY c.name COLLATE NOCASE`,
    nowIso(), d0, d1)
  return c.json(rows)
})

clients.get('/:id', async c => {
  const id = c.req.param('id')
  const [d0, d1] = israelDayRange()
  const client = must(await first<ClientSummary>(c.env.DB, `${SUMMARY_SQL} WHERE c.id = ?4`, nowIso(), d0, d1, id), 'הלקוח לא נמצא')
  const [projects, time, charges, payments, appts, allAppts, totals, notes, tasks] = await Promise.all([
    all<ProjectCard>(c.env.DB,
      `SELECT p.*, COALESCE(t.seconds,0) AS seconds, COALESCE(t.rec,0) AS rec_seconds, COALESCE(t.seconds,0) - COALESCE(t.rec,0) AS edit_seconds,
         COALESCE(t.mix,0) AS mix_seconds, COALESCE(t.n,0) AS sessions,
         (SELECT COALESCE(SUM(amount),0) FROM charges WHERE project_id = p.id) AS charged,
         (SELECT COALESCE(SUM(amount),0) FROM payments WHERE project_id = p.id) AS paid,
         (SELECT MIN(starts_at) FROM appointments WHERE project_id = p.id AND status = 'scheduled' AND ends_at >= ?2) AS next_appt,
         (SELECT COUNT(*) FROM appointments WHERE project_id = p.id AND status = 'scheduled' AND ends_at >= ?2) AS upcoming,
         (SELECT COUNT(*) FROM tracks WHERE project_id = p.id) AS items_total,
         (SELECT COUNT(*) FROM tracks WHERE project_id = p.id AND status = 'done') AS items_done,
         (SELECT COUNT(*) FROM track_tasks k JOIN tracks tr ON tr.id = k.track_id WHERE tr.project_id = p.id) AS tasks_total,
         (SELECT COUNT(*) FROM track_tasks k JOIN tracks tr ON tr.id = k.track_id WHERE tr.project_id = p.id AND k.done_at IS NOT NULL) AS tasks_done
       FROM projects p LEFT JOIN (
         SELECT project_id, COUNT(*) AS n, SUM(${SECONDS_SQL}) AS seconds,
           SUM(CASE WHEN kind = 'recording' THEN ${SECONDS_SQL} ELSE 0 END) AS rec,
           SUM(CASE WHEN kind = 'mix' THEN ${SECONDS_SQL} ELSE 0 END) AS mix
         FROM time_entries WHERE ended_at IS NOT NULL AND client_id = ?1 GROUP BY project_id) t ON t.project_id = p.id
       WHERE p.client_id = ?1 ORDER BY CASE p.stage WHEN 'in_progress' THEN 0 WHEN 'not_started' THEN 1 ELSE 2 END, p.created_at DESC`, id, nowIso()),
    all<TimeEntry>(c.env.DB, `SELECT * FROM time_entries WHERE client_id = ? ORDER BY started_at DESC LIMIT 100`, id),
    all<Charge>(c.env.DB, `SELECT * FROM charges WHERE client_id = ? ORDER BY charged_at DESC LIMIT 100`, id),
    all<Payment>(c.env.DB, `SELECT * FROM payments WHERE client_id = ? ORDER BY paid_at DESC LIMIT 100`, id),
    all<Appointment>(c.env.DB, `SELECT * FROM appointments WHERE client_id = ? AND starts_at >= ? AND status = 'scheduled' ORDER BY starts_at LIMIT 10`, id, d0),
    all<Appointment>(c.env.DB, `SELECT a.*, p.title AS project_title FROM appointments a LEFT JOIN projects p ON p.id = a.project_id WHERE a.client_id = ? ORDER BY a.starts_at DESC LIMIT 200`, id),
    first<{ charged: number; paid: number; sessions: number }>(c.env.DB,
      `SELECT (SELECT COALESCE(SUM(amount),0) FROM charges WHERE client_id = ?1) AS charged,
              (SELECT COALESCE(SUM(amount),0) FROM payments WHERE client_id = ?1) AS paid,
              (SELECT COUNT(*) FROM time_entries WHERE client_id = ?1) AS sessions`, id),
    all<Note>(c.env.DB, `SELECT n.*, t.kind AS entry_kind, t.title AS entry_title, t.started_at AS entry_started_at FROM notes n LEFT JOIN time_entries t ON t.id = n.time_entry_id WHERE n.client_id = ? ORDER BY n.created_at DESC LIMIT 200`, id),
    all<Reminder>(c.env.DB, `SELECT * FROM reminders WHERE client_id = ? ORDER BY done_at IS NOT NULL, created_at DESC LIMIT 200`, id),
  ])
  const unbilled = await unbilledFor(c.env.DB, id)
  return c.json({ client, projects, time, charges, payments, appointments: appts, all_appointments: allAppts, totals, notes, tasks, unbilled })
})

/** סוג הלקוח: type_id מהרשימה. העמודה הישנה kind מתעדכנת לסוג המקביל, או "אחר" לסוג חדש */
async function typeFields(db: D1Database, b: Record<string, unknown>, partial: boolean) {
  if (!('type_id' in b) && partial) return {}
  let type_id = str(b, 'type_id', { max: 64 })
  if (!type_id && !partial && b.kind != null) type_id = oneOf(b, 'kind', KINDS)
  if (!type_id) return partial ? { type_id: null } : { type_id: 'artist', kind: 'artist' }
  must(await first(db, `SELECT id FROM client_types WHERE id = ?`, type_id), 'סוג הלקוח לא נמצא')
  return { type_id, kind: (KINDS as readonly string[]).includes(type_id) ? type_id : 'other' }
}

function clientFields(b: Record<string, unknown>, partial: boolean) {
  const name = str(b, 'name', { required: !partial, max: 120 })
  return {
    name,
    is_group: b.is_group != null ? (bool(b, 'is_group') ? 1 : 0) : undefined,
    phone: str(b, 'phone', { max: 40 }),
    email: str(b, 'email', { max: 200 }),
    color_a: color(b, 'color_a'),
    color_b: color(b, 'color_b'),
    hourly_rate: int(b, 'hourly_rate', { min: 0, max: 10_000_000 }),
    notes: str(b, 'notes', { max: 5000 }),
  }
}

clients.post('/', async c => {
  const b = await body(c.req.raw)
  const f = clientFields(b, false)
  const t = await typeFields(c.env.DB, b, false)
  const [ca, cb] = colorsFromName(f.name!)
  const groupDefault = (await first<{ is_group: number }>(c.env.DB, `SELECT is_group FROM client_types WHERE id = ?`, t.type_id))?.is_group ? 1 : 0
  const id = uid()
  await run(c.env.DB,
    `INSERT INTO clients (id, name, kind, type_id, is_group, phone, email, color_a, color_b, hourly_rate, notes)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    id, f.name, t.kind, t.type_id, f.is_group ?? groupDefault, f.phone, f.email, f.color_a ?? ca, f.color_b ?? cb, f.hourly_rate, f.notes)
  // אפשר לפתוח פרויקט ראשון יחד עם הלקוח
  const projectTitle = str(b, 'project_title', { max: 160 })
  if (projectTitle) {
    await run(c.env.DB, `INSERT INTO projects (id, client_id, title) VALUES (?,?,?)`, uid(), id, projectTitle)
  }
  const sumit_error = await syncToSumit(c.env, id)
  return c.json({ ...(await first<Client>(c.env.DB, `SELECT * FROM clients WHERE id = ?`, id)), sumit_error }, 201)
})

/** הלקוח נפתח או מתעדכן גם בסאמיט. כישלון לא עוצר את השמירה במערכת: מחזירים הודעה להצגה */
async function syncToSumit(env: Env, id: string): Promise<string | null> {
  try { await pushCustomer(env, id); return null }
  catch (e) { console.error('sumit push', e); return e instanceof Error ? e.message : 'סאמיט לא עודכן' }
}

clients.patch('/:id', async c => {
  const id = c.req.param('id')
  must(await first(c.env.DB, `SELECT id FROM clients WHERE id = ?`, id), 'הלקוח לא נמצא')
  const b = await body(c.req.raw)
  const f = { ...clientFields(b, true), ...(await typeFields(c.env.DB, b, true)) }
  // מעדכנים רק שדות שנשלחו. "שדה ריק" נשלח כ-null ומנקה את הערך
  const sets: string[] = []
  const vals: unknown[] = []
  for (const [k, v] of Object.entries(f)) {
    if (!(k in b) && k !== 'kind') continue
    if ((k === 'name' || k === 'color_a' || k === 'color_b' || k === 'kind') && v == null) continue
    sets.push(`${k} = ?`); vals.push(v)
  }
  if ('archived' in b) { sets.push('archived_at = ?'); vals.push(bool(b, 'archived') ? nowIso() : null) }
  if (!sets.length) fail(400, 'אין מה לעדכן')
  await run(c.env.DB, `UPDATE clients SET ${sets.join(', ')} WHERE id = ?`, ...vals, id)
  // שם, טלפון או מייל השתנו: מעדכנים גם בסאמיט
  const sumit_error = ['name', 'phone', 'email'].some(k => k in b) ? await syncToSumit(c.env, id) : null
  return c.json({ ...(await first<Client>(c.env.DB, `SELECT * FROM clients WHERE id = ?`, id)), sumit_error })
})

// ---------- לוגו ----------
const LOGO_MIME = ['image/png', 'image/webp', 'image/jpeg'] as const
const LOGO_MAX = 400_000 // תווי base64, כ-300KB. הדפדפן מקטין ל-256 פיקסלים לפני השליחה

clients.get('/:id/logo', async c => {
  const row = must(await first<{ mime: string; data: string }>(c.env.DB, `SELECT mime, data FROM client_logos WHERE client_id = ?`, c.req.param('id')), 'אין לוגו')
  const bin = Uint8Array.from(atob(row.data), ch => ch.charCodeAt(0))
  // הכתובת כוללת ?v=<מתי עודכן>, אז מותר לשמור במטמון של הדפדפן לזמן רב
  return new Response(bin, { headers: { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=31536000, immutable' } })
})

clients.put('/:id/logo', async c => {
  const id = c.req.param('id')
  must(await first(c.env.DB, `SELECT id FROM clients WHERE id = ?`, id), 'הלקוח לא נמצא')
  const b = await body(c.req.raw)
  const m = typeof b.data === 'string' ? /^data:(image\/(?:png|webp|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(b.data) : null
  if (!m || !(LOGO_MIME as readonly string[]).includes(m[1])) fail(400, 'קובץ הלוגו לא תקין')
  if (m[2].length > LOGO_MAX) fail(400, 'הלוגו גדול מדי')
  const at = nowIso()
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO client_logos (client_id, mime, data) VALUES (?,?,?)
      ON CONFLICT(client_id) DO UPDATE SET mime = excluded.mime, data = excluded.data`).bind(id, m[1], m[2]),
    c.env.DB.prepare(`UPDATE clients SET logo_at = ? WHERE id = ?`).bind(at, id),
  ])
  return c.json({ logo_at: at })
})

clients.delete('/:id/logo', async c => {
  const id = c.req.param('id')
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM client_logos WHERE client_id = ?`).bind(id),
    c.env.DB.prepare(`UPDATE clients SET logo_at = NULL WHERE id = ?`).bind(id),
  ])
  return c.json({ logo_at: null })
})

// ---------- פרויקטים ----------
export const projects = new Hono<AppEnv>()

/** כל הפרויקטים הפתוחים (של לקוחות פעילים), לבחירה מהירה בטופס התור */
projects.get('/', async c => c.json(await all<Project & { client_name: string }>(c.env.DB,
  `SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id
   WHERE p.status = 'active' AND c.archived_at IS NULL ORDER BY p.created_at DESC LIMIT 500`)))

/** סיכום פרויקט: כל הסשנים, שעות לפי סוג עבודה, שווי לפי שיטת התמחור, חיובים ותשלומים */
projects.get('/:id', async c => {
  const db = c.env.DB
  const project = must(await first<Project>(db, `SELECT * FROM projects WHERE id = ?`, c.req.param('id')), 'הפרויקט לא נמצא')
  const [client, settings, sessions, charges, payments, unassigned, notes, trackList, people, appts] = await Promise.all([
    first<Client>(db, `SELECT * FROM clients WHERE id = ?`, project.client_id),
    getSettings(db),
    all<TimeEntry & { seconds: number }>(db,
      `SELECT *, CASE WHEN ended_at IS NULL THEN NULL ELSE ${SECONDS_SQL} END AS seconds FROM time_entries WHERE project_id = ? ORDER BY started_at`, project.id),
    all<Charge>(db, `SELECT * FROM charges WHERE project_id = ? ORDER BY charged_at`, project.id),
    all<Payment>(db, `SELECT * FROM payments WHERE project_id = ? ORDER BY paid_at`, project.id),
    first<{ n: number; seconds: number }>(db,
      `SELECT COUNT(*) AS n, COALESCE(SUM(${SECONDS_SQL}),0) AS seconds FROM time_entries
       WHERE client_id = ? AND project_id IS NULL AND charge_id IS NULL AND ended_at IS NOT NULL`, project.client_id),
    // הערות מהסשנים של הפרויקט, וגם הערות שנכתבו על הלקוח מחוץ לסשן מאז שהפרויקט נפתח
    all<Note>(db, `SELECT n.*, t.kind AS entry_kind, t.title AS entry_title, t.started_at AS entry_started_at FROM notes n LEFT JOIN time_entries t ON t.id = n.time_entry_id
      WHERE t.project_id = ?1 OR (n.time_entry_id IS NULL AND n.client_id = ?2 AND n.created_at >= ?3) ORDER BY n.created_at`,
      project.id, project.client_id, project.created_at),
    projectTracks(db, project.id),
    projectContacts(db, project.id),
    all<Appointment>(db, `${APPT_LIST_SQL} WHERE a.project_id = ? AND a.status = 'scheduled' AND a.ends_at >= ? ORDER BY a.starts_at LIMIT 30`, project.id, nowIso()),
  ])
  const mode = project.billing_mode ?? settings.billing_mode
  const rate = mode === 'hourly' ? project.unit_price ?? client?.hourly_rate ?? settings.default_rate
    : mode === 'per_song' ? project.unit_price ?? settings.default_song_price ?? 0
    : fixedPrice(project) ?? 0
  const done = sessions.filter(t => t.ended_at)
  const sum = (xs: { seconds: number }[]) => xs.reduce((a, t) => a + Math.max(0, t.seconds), 0)
  const seconds = sum(done)
  const open_seconds = sum(done.filter(t => !t.charge_id))
  const byKind = new Map<string, { kind: string; sessions: number; seconds: number; open_seconds: number }>()
  for (const t of done) {
    const k = byKind.get(t.kind) ?? { kind: t.kind, sessions: 0, seconds: 0, open_seconds: 0 }
    k.sessions++; k.seconds += Math.max(0, t.seconds); if (!t.charge_id) k.open_seconds += Math.max(0, t.seconds)
    byKind.set(t.kind, k)
  }
  const charged = charges.reduce((a, x) => a + x.amount, 0)
  const paid = payments.reduce((a, x) => a + x.amount, 0)
  const value = mode === 'hourly' ? Math.round(seconds / 3600 * rate) : mode === 'fixed' ? rate : null
  // שווי השעות הפתוחות: אחרי העיגול שבהגדרות, כמו בחיוב עצמו
  const openBilled = roundSeconds(open_seconds, settings.round_step, settings.round_dir)
  const open_value = mode === 'hourly' ? Math.round(Math.round(openBilled / 36) / 100 * rate) : mode === 'fixed' ? Math.max(0, rate - await fixedCharged(db, project.id)) : null
  return c.json({
    project, client, mode, rate, sessions, charges, payments, notes, tracks: trackList, contacts: people, appointments: appts,
    by_kind: [...byKind.values()].sort((a, b) => b.seconds - a.seconds),
    unassigned: unassigned ?? { n: 0, seconds: 0 },
    running: sessions.some(t => !t.ended_at),
    totals: { sessions: done.length, seconds, open_seconds, value, open_value, charged, paid, balance: charged - paid },
  })
})

projects.post('/', async c => {
  const b = await body(c.req.raw)
  const client_id = str(b, 'client_id', { required: true })!
  must(await first(c.env.DB, `SELECT id FROM clients WHERE id = ?`, client_id), 'הלקוח לא נמצא')
  const id = uid()
  const stage = oneOf(b, 'stage', STAGES, 'not_started')
  await run(c.env.DB,
    `INSERT INTO projects (id, client_id, title, billing_mode, unit_price, quote_amount, quoted_hours, stage, status, closed_at, notes) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    id, client_id, str(b, 'title', { required: true, max: 160 }),
    b.billing_mode ? oneOf(b, 'billing_mode', BILLING) : null,
    int(b, 'unit_price', { min: 0 }), int(b, 'quote_amount', { min: 0 }), num(b, 'quoted_hours'),
    stage, stage === 'closed' ? 'done' : 'active', stage === 'closed' ? nowIso() : null, str(b, 'notes', { max: 5000 }))
  return c.json(await first<Project>(c.env.DB, `SELECT * FROM projects WHERE id = ?`, id), 201)
})

projects.patch('/:id', async c => {
  const id = c.req.param('id')
  must(await first(c.env.DB, `SELECT id FROM projects WHERE id = ?`, id), 'הפרויקט לא נמצא')
  const b = await body(c.req.raw)
  const sets: string[] = []; const vals: unknown[] = []
  const put = (k: string, v: unknown) => { if (k in b) { sets.push(`${k} = ?`); vals.push(v) } }
  put('title', str(b, 'title', { required: 'title' in b, max: 160 }))
  put('billing_mode', b.billing_mode ? oneOf(b, 'billing_mode', BILLING) : null)
  put('unit_price', int(b, 'unit_price', { min: 0 }))
  put('quote_amount', int(b, 'quote_amount', { min: 0 }))
  put('quoted_hours', num(b, 'quoted_hours'))
  put('notes', str(b, 'notes', { max: 5000 }))
  // מצב: stage הוא העיקר. status הישן נשלח עדיין ממקומות ישנים ומתורגם (done = סגור, active = פתיחה מחדש)
  const cur = (await first<{ stage: string }>(c.env.DB, `SELECT stage FROM projects WHERE id = ?`, id))!.stage
  const stage = 'stage' in b ? oneOf(b, 'stage', STAGES)
    : 'status' in b ? (oneOf(b, 'status', ['active', 'done'] as const) === 'done' ? 'closed' : cur === 'closed' ? 'in_progress' : cur) : null
  if (stage && stage !== cur) {
    sets.push('stage = ?', 'status = ?', 'closed_at = ?')
    vals.push(stage, stage === 'closed' ? 'done' : 'active', stage === 'closed' ? nowIso() : null)
  }
  if (!sets.length && !('stage' in b) && !('status' in b)) fail(400, 'אין מה לעדכן')
  if (sets.length) await run(c.env.DB, `UPDATE projects SET ${sets.join(', ')} WHERE id = ?`, ...vals, id)
  return c.json(await first<Project>(c.env.DB, `SELECT * FROM projects WHERE id = ?`, id))
})

// ---------- מחיקה ----------
// מחיקה של לקוח או פרויקט היא פעולה כבדה: קודם מראים מה יימחק (impact), ורק אז מוחקים.
// מסמכים מסאמיט לא נמחקים לעולם, הם נשארים בסאמיט ומסומנים כ"לא משויכים".

const n = async (db: D1Database, sql: string, ...p: unknown[]) => (await first<{ n: number }>(db, sql, ...p))?.n ?? 0

clients.get('/:id/impact', async c => {
  const id = c.req.param('id'); const db = c.env.DB
  must(await first(db, `SELECT id FROM clients WHERE id = ?`, id), 'הלקוח לא נמצא')
  return c.json({
    projects: await n(db, `SELECT COUNT(*) AS n FROM projects WHERE client_id = ?`, id),
    sessions: await n(db, `SELECT COUNT(*) AS n FROM time_entries WHERE client_id = ?`, id),
    charges: await n(db, `SELECT COUNT(*) AS n FROM charges WHERE client_id = ?`, id),
    payments: await n(db, `SELECT COUNT(*) AS n FROM payments WHERE client_id = ?`, id),
    appointments: await n(db, `SELECT COUNT(*) AS n FROM appointments WHERE client_id = ?`, id),
    notes: await n(db, `SELECT COUNT(*) AS n FROM notes WHERE client_id = ?`, id),
    documents: await n(db, `SELECT COUNT(*) AS n FROM documents WHERE client_id = ?`, id),
    running: await n(db, `SELECT COUNT(*) AS n FROM time_entries WHERE client_id = ? AND ended_at IS NULL`, id),
  })
})

clients.delete('/:id', async c => {
  const id = c.req.param('id'); const db = c.env.DB
  must(await first(db, `SELECT id FROM clients WHERE id = ?`, id), 'הלקוח לא נמצא')
  if (await n(db, `SELECT COUNT(*) AS n FROM time_entries WHERE client_id = ? AND ended_at IS NULL`, id)) fail(409, 'יש עכשיו סשן פעיל של הלקוח. עצרו אותו קודם')
  const pj = `(SELECT id FROM projects WHERE client_id = ?1)`
  const te = `(SELECT id FROM time_entries WHERE client_id = ?1)`
  await db.batch([
    // מסמכים וכרטיסי סאמיט נשארים, רק בלי שיוך
    `UPDATE documents SET client_id = NULL, project_id = NULL WHERE client_id = ?1 OR project_id IN ${pj}`,
    `UPDATE sumit_customers SET client_id = NULL WHERE client_id = ?1`,
    `UPDATE expenses SET project_id = NULL WHERE project_id IN ${pj}`,
    `UPDATE reminders SET time_entry_id = NULL WHERE time_entry_id IN ${te}`,
    `DELETE FROM notes WHERE client_id = ?1 OR time_entry_id IN ${te}`,
    `DELETE FROM reminders WHERE client_id = ?1`,
    `DELETE FROM appointment_contacts WHERE appointment_id IN (SELECT id FROM appointments WHERE client_id = ?1 OR project_id IN ${pj})`,
    `DELETE FROM appointments WHERE client_id = ?1 OR project_id IN ${pj}`,
    `DELETE FROM time_entries WHERE client_id = ?1 OR project_id IN ${pj}`,
    `DELETE FROM payments WHERE client_id = ?1`,
    `DELETE FROM project_products WHERE project_id IN ${pj}`,
    `DELETE FROM charges WHERE client_id = ?1`,
    `DELETE FROM track_tasks WHERE track_id IN (SELECT id FROM tracks WHERE project_id IN ${pj})`,
    `DELETE FROM track_contacts WHERE track_id IN (SELECT id FROM tracks WHERE project_id IN ${pj})`,
    `DELETE FROM tracks WHERE project_id IN ${pj}`,
    `DELETE FROM project_contacts WHERE project_id IN ${pj}`,
    `DELETE FROM projects WHERE client_id = ?1`,
    `DELETE FROM client_logos WHERE client_id = ?1`,
    `DELETE FROM clients WHERE id = ?1`,
  ].map(sql => db.prepare(sql).bind(id)))
  return c.json({ ok: true })
})

projects.get('/:id/impact', async c => {
  const id = c.req.param('id'); const db = c.env.DB
  must(await first(db, `SELECT id FROM projects WHERE id = ?`, id), 'הפרויקט לא נמצא')
  return c.json({
    sessions: await n(db, `SELECT COUNT(*) AS n FROM time_entries WHERE project_id = ?`, id),
    charges: await n(db, `SELECT COUNT(*) AS n FROM charges WHERE project_id = ?`, id),
    payments: await n(db, `SELECT COUNT(*) AS n FROM payments WHERE project_id = ?`, id),
    appointments: await n(db, `SELECT COUNT(*) AS n FROM appointments WHERE project_id = ? AND status = 'scheduled' AND starts_at >= ?`, id, nowIso()),
    items: await n(db, `SELECT COUNT(*) AS n FROM tracks WHERE project_id = ?`, id),
    products: await n(db, `SELECT COUNT(*) AS n FROM project_products WHERE project_id = ?`, id),
    documents: await n(db, `SELECT COUNT(*) AS n FROM documents WHERE project_id = ?`, id),
    running: await n(db, `SELECT COUNT(*) AS n FROM time_entries WHERE project_id = ? AND ended_at IS NULL`, id),
  })
})

/** ?work=1 מוחק גם את הסשנים, החיובים והתשלומים. בלעדיו הם נשארים אצל הלקוח, בלי פרויקט */
projects.delete('/:id', async c => {
  const id = c.req.param('id'); const db = c.env.DB
  must(await first(db, `SELECT id FROM projects WHERE id = ?`, id), 'הפרויקט לא נמצא')
  if (await n(db, `SELECT COUNT(*) AS n FROM time_entries WHERE project_id = ? AND ended_at IS NULL`, id)) fail(409, 'יש עכשיו סשן פעיל בפרויקט. עצרו אותו קודם')
  const work = c.req.query('work') === '1'
  const te = `(SELECT id FROM time_entries WHERE project_id = ?1)`
  const sql = [
    `UPDATE documents SET project_id = NULL WHERE project_id = ?1`,
    `UPDATE expenses SET project_id = NULL WHERE project_id = ?1`,
    // תורים נשארים ביומן, בלי פרויקט ובלי פריט
    `UPDATE appointments SET project_id = NULL, track_id = NULL WHERE project_id = ?1`,
    `UPDATE time_entries SET track_id = NULL WHERE project_id = ?1`,
    `DELETE FROM project_products WHERE project_id = ?1`,
    ...(work ? [
      `UPDATE reminders SET time_entry_id = NULL WHERE time_entry_id IN ${te}`,
      `UPDATE notes SET time_entry_id = NULL WHERE time_entry_id IN ${te}`,
      // חיובים ותשלומים שמחוברים למסמך בסאמיט נשארים אצל הלקוח (בלי פרויקט), כדי שהיתרה תתאים למסמכים
      `UPDATE time_entries SET project_id = NULL WHERE project_id = ?1 AND charge_id IN (SELECT id FROM charges WHERE project_id = ?1 AND document_id IS NOT NULL)`,
      `DELETE FROM time_entries WHERE project_id = ?1`,
      `UPDATE charges SET project_id = NULL WHERE project_id = ?1 AND document_id IS NOT NULL`,
      `DELETE FROM charges WHERE project_id = ?1`,
      `UPDATE payments SET project_id = NULL WHERE project_id = ?1 AND document_id IS NOT NULL`,
      `DELETE FROM payments WHERE project_id = ?1`,
    ] : [
      `UPDATE time_entries SET project_id = NULL WHERE project_id = ?1`,
      `UPDATE charges SET project_id = NULL WHERE project_id = ?1`,
      `UPDATE payments SET project_id = NULL WHERE project_id = ?1`,
    ]),
    `DELETE FROM track_tasks WHERE track_id IN (SELECT id FROM tracks WHERE project_id = ?1)`,
    `DELETE FROM track_contacts WHERE track_id IN (SELECT id FROM tracks WHERE project_id = ?1)`,
    `DELETE FROM tracks WHERE project_id = ?1`,
    `DELETE FROM project_contacts WHERE project_id = ?1`,
    `DELETE FROM projects WHERE id = ?1`,
  ]
  await db.batch(sql.map(s => db.prepare(s).bind(id)))
  return c.json({ ok: true })
})
