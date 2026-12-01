// רצועות ואנשי קשר: פרויקט מרובה רצועות, לכל רצועה האמן שמקליט אותה
import { Hono } from 'hono'
import type { AppEnv } from '../env'
import { all, first, run, uid, must, fail, nowIso } from '../lib/db'
import { body, str, oneOf, bool } from '../lib/validate'
import { SECONDS_SQL } from './clients'
import type { Contact, Track } from '../../shared/types'

const TRACK_STATUS = ['todo', 'recorded', 'editing', 'done'] as const

// ---------- אנשי קשר ----------
export const contacts = new Hono<AppEnv>()

/** כל אנשי הקשר, עם מספר הפרויקטים שלהם (לסידור: מי שעבדנו איתו לאחרונה למעלה) */
contacts.get('/', async c => c.json(await all<Contact>(c.env.DB,
  `SELECT k.*, (SELECT COUNT(DISTINCT t.project_id) FROM track_contacts tc JOIN tracks t ON t.id = tc.track_id WHERE tc.contact_id = k.id)
     + (SELECT COUNT(*) FROM project_contacts WHERE contact_id = k.id) AS used
   FROM contacts k WHERE k.archived_at IS NULL ORDER BY k.name COLLATE NOCASE LIMIT 2000`)))

function contactFields(b: Record<string, unknown>, partial: boolean) {
  const email = str(b, 'email', { max: 200 })
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'כתובת המייל לא תקינה')
  return {
    name: str(b, 'name', { required: !partial, max: 120 }),
    phone: str(b, 'phone', { max: 40 }), email,
    role: str(b, 'role', { max: 60 }), notes: str(b, 'notes', { max: 2000 }),
  }
}

contacts.post('/', async c => {
  const f = contactFields(await body(c.req.raw), false)
  const id = uid()
  await run(c.env.DB, `INSERT INTO contacts (id, name, phone, email, role, notes) VALUES (?,?,?,?,?,?)`, id, f.name, f.phone, f.email, f.role, f.notes)
  return c.json(await first<Contact>(c.env.DB, `SELECT * FROM contacts WHERE id = ?`, id), 201)
})

contacts.patch('/:id', async c => {
  const id = c.req.param('id')
  must(await first(c.env.DB, `SELECT id FROM contacts WHERE id = ?`, id), 'איש הקשר לא נמצא')
  const b = await body(c.req.raw)
  const f = contactFields(b, true)
  const sets: string[] = []; const vals: unknown[] = []
  for (const [k, v] of Object.entries(f)) { if (k in b && !(k === 'name' && !v)) { sets.push(`${k} = ?`); vals.push(v) } }
  if ('archived' in b) { sets.push('archived_at = ?'); vals.push(bool(b, 'archived') ? nowIso() : null) }
  if (!sets.length) fail(400, 'אין מה לעדכן')
  await run(c.env.DB, `UPDATE contacts SET ${sets.join(', ')} WHERE id = ?`, ...vals, id)
  return c.json(await first<Contact>(c.env.DB, `SELECT * FROM contacts WHERE id = ?`, id))
})

// ---------- רצועות ----------
export const tracks = new Hono<AppEnv>()

/** הרצועות של פרויקט, עם האמנים, השעות והתור הבא של כל אחת */
export async function projectTracks(db: D1Database, projectId: string): Promise<Track[]> {
  const [rows, artists] = await Promise.all([
    all<Track>(db, `SELECT t.*,
        (SELECT COALESCE(SUM(CASE WHEN kind = 'recording' THEN ${SECONDS_SQL} ELSE 0 END),0) FROM time_entries WHERE track_id = t.id AND ended_at IS NOT NULL) AS rec_seconds,
        (SELECT COALESCE(SUM(CASE WHEN kind != 'recording' THEN ${SECONDS_SQL} ELSE 0 END),0) FROM time_entries WHERE track_id = t.id AND ended_at IS NOT NULL) AS edit_seconds,
        (SELECT MIN(starts_at) FROM appointments WHERE track_id = t.id AND status = 'scheduled' AND ends_at >= ?2) AS next_appt,
        (SELECT id FROM appointments WHERE track_id = t.id AND status = 'scheduled' AND ends_at >= ?2 ORDER BY starts_at LIMIT 1) AS next_appt_id
      FROM tracks t WHERE t.project_id = ?1 ORDER BY t.sort, t.created_at`, projectId, nowIso()),
    all<{ track_id: string; id: string; name: string; phone: string | null; email: string | null; role: string | null }>(db,
      `SELECT tc.track_id, k.id, k.name, k.phone, k.email, COALESCE(tc.role, k.role) AS role
       FROM track_contacts tc JOIN tracks t ON t.id = tc.track_id JOIN contacts k ON k.id = tc.contact_id
       WHERE t.project_id = ? ORDER BY k.name`, projectId),
  ])
  for (const t of rows) t.artists = artists.filter(a => a.track_id === t.id).map(({ track_id: _, ...a }) => a)
  return rows
}

async function trackOr404(db: D1Database, id: string) {
  return must(await first<{ id: string; project_id: string }>(db, `SELECT id, project_id FROM tracks WHERE id = ?`, id), 'הרצועה לא נמצאה')
}
async function contactOr404(db: D1Database, id: string | null) {
  if (!id) fail(400, 'חסר איש קשר')
  must(await first(db, `SELECT id FROM contacts WHERE id = ?`, id), 'איש הקשר לא נמצא')
  return id
}

/** הוספת רצועות: title אחת, או titles (רשימה, למשל הדבקה של כמה שורות). אפשר לצרף אמן */
tracks.post('/', async c => {
  const b = await body(c.req.raw)
  const project_id = str(b, 'project_id', { required: true })!
  must(await first(c.env.DB, `SELECT id FROM projects WHERE id = ?`, project_id), 'הפרויקט לא נמצא')
  const titles = (Array.isArray(b.titles) ? b.titles : [b.title])
    .map(t => typeof t === 'string' ? t.trim() : '').filter(Boolean).slice(0, 60)
  if (!titles.length) fail(400, 'חסר שם לרצועה')
  if (titles.some(t => t.length > 160)) fail(400, 'שם הרצועה ארוך מדי')
  const contact_id = b.contact_id ? await contactOr404(c.env.DB, str(b, 'contact_id')) : null
  const max = await first<{ m: number }>(c.env.DB, `SELECT COALESCE(MAX(sort),0) AS m FROM tracks WHERE project_id = ?`, project_id)
  const ids = titles.map(() => uid())
  const stmts = titles.flatMap((title, i) => [
    c.env.DB.prepare(`INSERT INTO tracks (id, project_id, title, sort) VALUES (?,?,?,?)`).bind(ids[i], project_id, title, (max?.m ?? 0) + i + 1),
    ...(contact_id ? [c.env.DB.prepare(`INSERT INTO track_contacts (track_id, contact_id) VALUES (?,?)`).bind(ids[i], contact_id)] : []),
  ])
  await c.env.DB.batch(stmts)
  return c.json({ ids }, 201)
})

tracks.patch('/:id', async c => {
  const id = c.req.param('id')
  await trackOr404(c.env.DB, id)
  const b = await body(c.req.raw)
  const sets: string[] = []; const vals: unknown[] = []
  if ('title' in b) { sets.push('title = ?'); vals.push(str(b, 'title', { required: true, max: 160 })) }
  if ('status' in b) { sets.push('status = ?'); vals.push(oneOf(b, 'status', TRACK_STATUS)) }
  if ('notes' in b) { sets.push('notes = ?'); vals.push(str(b, 'notes', { max: 2000 })) }
  if (!sets.length) fail(400, 'אין מה לעדכן')
  await run(c.env.DB, `UPDATE tracks SET ${sets.join(', ')} WHERE id = ?`, ...vals, id)
  return c.json({ ok: true })
})

/** סדר חדש לרצועות של פרויקט: ids לפי הסדר */
tracks.post('/order', async c => {
  const b = await body(c.req.raw)
  const project_id = str(b, 'project_id', { required: true })
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string') : []
  await c.env.DB.batch(ids.map((id, i) => c.env.DB.prepare(`UPDATE tracks SET sort = ? WHERE id = ? AND project_id = ?`).bind(i + 1, id, project_id)))
  return c.json({ ok: true })
})

tracks.delete('/:id', async c => {
  const r = await run(c.env.DB, `DELETE FROM tracks WHERE id = ?`, c.req.param('id'))
  if (!r.meta.changes) fail(404, 'לא נמצא')
  return c.json({ ok: true })
})

tracks.post('/:id/contacts', async c => {
  const id = c.req.param('id')
  await trackOr404(c.env.DB, id)
  const b = await body(c.req.raw)
  const contact_id = await contactOr404(c.env.DB, str(b, 'contact_id'))
  await run(c.env.DB, `INSERT INTO track_contacts (track_id, contact_id, role) VALUES (?,?,?) ON CONFLICT DO UPDATE SET role = excluded.role`,
    id, contact_id, str(b, 'role', { max: 60 }))
  return c.json({ ok: true })
})

tracks.delete('/:id/contacts/:cid', async c => {
  await run(c.env.DB, `DELETE FROM track_contacts WHERE track_id = ? AND contact_id = ?`, c.req.param('id'), c.req.param('cid'))
  return c.json({ ok: true })
})

// ---------- אנשי קשר של פרויקט ----------
/** כל מי שקשור לפרויקט: מי שהוצמד לפרויקט, וכל אמני הרצועות */
export async function projectContacts(db: D1Database, projectId: string) {
  return all<Contact & { project_role: string | null; tracks: string | null; pinned: number }>(db,
    `SELECT k.*, pc.role AS project_role, pc.contact_id IS NOT NULL AS pinned,
       (SELECT group_concat(t.title, ' · ') FROM track_contacts tc JOIN tracks t ON t.id = tc.track_id WHERE tc.contact_id = k.id AND t.project_id = ?1) AS tracks
     FROM contacts k LEFT JOIN project_contacts pc ON pc.contact_id = k.id AND pc.project_id = ?1
     WHERE pc.contact_id IS NOT NULL OR k.id IN (SELECT tc.contact_id FROM track_contacts tc JOIN tracks t ON t.id = tc.track_id WHERE t.project_id = ?1)
     ORDER BY k.name`, projectId)
}

export const projectPeople = new Hono<AppEnv>()

projectPeople.post('/:id/contacts', async c => {
  const id = c.req.param('id')
  must(await first(c.env.DB, `SELECT id FROM projects WHERE id = ?`, id), 'הפרויקט לא נמצא')
  const b = await body(c.req.raw)
  const contact_id = await contactOr404(c.env.DB, str(b, 'contact_id'))
  await run(c.env.DB, `INSERT INTO project_contacts (project_id, contact_id, role) VALUES (?,?,?) ON CONFLICT DO UPDATE SET role = excluded.role`,
    id, contact_id, str(b, 'role', { max: 60 }))
  return c.json({ ok: true })
})

projectPeople.delete('/:id/contacts/:cid', async c => {
  await run(c.env.DB, `DELETE FROM project_contacts WHERE project_id = ? AND contact_id = ?`, c.req.param('id'), c.req.param('cid'))
  return c.json({ ok: true })
})
