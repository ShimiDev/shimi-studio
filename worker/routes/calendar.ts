// תורים. בשלב 2 כל שינוי כאן יסונכרן גם ליומן גוגל
import { Hono } from 'hono'
import type { AppEnv } from '../env'
import { all, first, run, uid, must, fail, nowIso } from '../lib/db'
import { body, str, iso, oneOf } from '../lib/validate'
import type { Appointment, Reminder } from '../../shared/types'
import { sendApptMail } from '../lib/apptmail'

const APPT_SQL = `SELECT a.*, c.name AS client_name, c.color_a, c.email AS client_email, p.title AS project_title, t.title AS track_title,
  (SELECT group_concat(k.id || '|' || replace(k.name, ';', ',') || '|' || COALESCE(k.email, '') || '|' || COALESCE(ac.invite_sent_at, ''), ';')
     FROM appointment_contacts ac JOIN contacts k ON k.id = ac.contact_id WHERE ac.appointment_id = a.id) AS guests
  FROM appointments a LEFT JOIN clients c ON c.id = a.client_id LEFT JOIN projects p ON p.id = a.project_id LEFT JOIN tracks t ON t.id = a.track_id`
export const APPT_LIST_SQL = APPT_SQL

export const appointments = new Hono<AppEnv>()

/** אין שני תורים באותו זמן: מחזיר שגיאה עם התור שכבר תופס את המשבצת */
async function assertFree(db: D1Database, starts: string, ends: string, excludeId: string | null) {
  const hit = await first<{ starts_at: string; ends_at: string; who: string | null }>(db,
    `SELECT a.starts_at, a.ends_at, COALESCE(c.name, a.title) AS who FROM appointments a LEFT JOIN clients c ON c.id = a.client_id
     WHERE a.status != 'cancelled' AND a.starts_at < ? AND a.ends_at > ? AND a.id IS NOT ? ORDER BY a.starts_at LIMIT 1`, ends, starts, excludeId)
  if (!hit) return
  const t = (x: string) => new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' }).format(new Date(x))
  const d = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', weekday: 'long', day: 'numeric', month: 'numeric' }).format(new Date(hit.starts_at))
  fail(409, `הזמן הזה תפוס: ${hit.who ?? 'תור אחר'} ב${d}, ${t(hit.starts_at)}–${t(hit.ends_at)}. בחרו זמן אחר.`)
}

/** פרויקט לתור: חייב להיות של אותו לקוח */
async function checkProject(db: D1Database, projectId: string | null, clientId: string | null) {
  if (!projectId) return null
  if (!clientId) fail(400, 'אי אפשר לשייך פרויקט לתור בלי לקוח')
  must(await first(db, `SELECT id FROM projects WHERE id = ? AND client_id = ?`, projectId, clientId), 'הפרויקט לא נמצא אצל הלקוח הזה')
  return projectId
}

/** רצועה לתור: חייבת להיות של הפרויקט של התור */
async function checkTrack(db: D1Database, trackId: string | null, projectId: string | null) {
  if (!trackId) return null
  if (!projectId) fail(400, 'אי אפשר לשייך רצועה לתור בלי פרויקט')
  must(await first(db, `SELECT id FROM tracks WHERE id = ? AND project_id = ?`, trackId, projectId), 'הרצועה לא נמצאה בפרויקט הזה')
  return trackId
}

/** המוזמנים לתור (אנשי קשר). מחליף את הרשימה, ושומר מתי נשלח זימון למי שנשאר */
async function setGuests(db: D1Database, apptId: string, raw: unknown) {
  if (!Array.isArray(raw)) return
  const ids = [...new Set(raw.filter((x): x is string => typeof x === 'string'))].slice(0, 30)
  if (ids.length) {
    const found = await all<{ id: string }>(db, `SELECT id FROM contacts WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids)
    if (found.length !== ids.length) fail(400, 'אחד המוזמנים לא נמצא')
  }
  await db.batch([
    db.prepare(`DELETE FROM appointment_contacts WHERE appointment_id = ? AND contact_id NOT IN (${ids.map(() => '?').join(',') || "''"})`).bind(apptId, ...ids),
    ...ids.map(id => db.prepare(`INSERT OR IGNORE INTO appointment_contacts (appointment_id, contact_id) VALUES (?,?)`).bind(apptId, id)),
  ])
}

appointments.get('/', async c => {
  const from = c.req.query('from'); const to = c.req.query('to')
  if (!from || !to) fail(400, 'חסר טווח תאריכים')
  return c.json(await all<Appointment>(c.env.DB,
    `${APPT_SQL} WHERE a.starts_at >= ? AND a.starts_at < ? ORDER BY a.starts_at`, from, to))
})

appointments.post('/', async c => {
  const b = await body(c.req.raw)
  const starts = iso(b, 'starts_at', { required: true })!
  const ends = iso(b, 'ends_at', { required: true })!
  if (ends <= starts) fail(400, 'שעת הסיום חייבת להיות אחרי שעת ההתחלה')
  const client_id = str(b, 'client_id')
  if (client_id) must(await first(c.env.DB, `SELECT id FROM clients WHERE id = ?`, client_id), 'הלקוח לא נמצא')
  const project_id = await checkProject(c.env.DB, str(b, 'project_id'), client_id)
  const track_id = await checkTrack(c.env.DB, str(b, 'track_id'), project_id)
  await assertFree(c.env.DB, starts, ends, null)
  const id = uid()
  await run(c.env.DB,
    `INSERT INTO appointments (id, client_id, project_id, track_id, title, kind, starts_at, ends_at, notes) VALUES (?,?,?,?,?,?,?,?,?)`,
    id, client_id, project_id, track_id, str(b, 'title', { max: 160 }), str(b, 'kind', { max: 40 }) ?? 'recording',
    starts, ends, str(b, 'notes', { max: 2000 }))
  await setGuests(c.env.DB, id, b.contact_ids)
  const appt = await first<Appointment>(c.env.DB, `${APPT_SQL} WHERE a.id = ?`, id)
  return c.json(appt, 201)
})

appointments.patch('/:id', async c => {
  const id = c.req.param('id')
  const cur = must(await first<Appointment>(c.env.DB, `SELECT * FROM appointments WHERE id = ?`, id))
  const b = await body(c.req.raw)
  const starts = iso(b, 'starts_at') ?? cur.starts_at
  const ends = iso(b, 'ends_at') ?? cur.ends_at
  if (ends <= starts) fail(400, 'שעת הסיום חייבת להיות אחרי שעת ההתחלה')
  const status = 'status' in b ? oneOf(b, 'status', ['scheduled', 'done', 'cancelled'] as const) : cur.status
  // בודקים חפיפה רק כשהזמן זז או כשתור מבוטל חוזר, כדי שתורים ישנים לא ייחסמו מעריכה רגילה
  const moved = starts !== cur.starts_at || ends !== cur.ends_at || (cur.status === 'cancelled' && status !== 'cancelled')
  if (moved && status !== 'cancelled') await assertFree(c.env.DB, starts, ends, id)
  const newClient = 'client_id' in b ? str(b, 'client_id') : cur.client_id
  if (newClient && newClient !== cur.client_id) must(await first(c.env.DB, `SELECT id FROM clients WHERE id = ?`, newClient), 'הלקוח לא נמצא')
  // הלקוח התחלף: הזימון הקודם שייך ללקוח אחר, אז מתחילים מחדש (עדכון לא יישלח לכתובת הישנה)
  if (newClient !== cur.client_id) await run(c.env.DB, `UPDATE appointments SET invite_email = NULL, invite_sent_at = NULL, reminder_sent_at = NULL, invite_seq = invite_seq + 1 WHERE id = ?`, id)
  // פרויקט: נשאר כמו שהיה אם לא נשלח, אבל מתנקה אם הלקוח התחלף
  const project_id = 'project_id' in b ? await checkProject(c.env.DB, str(b, 'project_id'), newClient)
    : newClient === cur.client_id ? cur.project_id : null
  const track_id = 'track_id' in b ? await checkTrack(c.env.DB, str(b, 'track_id'), project_id)
    : project_id === cur.project_id ? cur.track_id ?? null : null
  await setGuests(c.env.DB, id, b.contact_ids)
  await run(c.env.DB, `UPDATE appointments SET track_id = ? WHERE id = ?`, track_id, id)
  await run(c.env.DB,
    `UPDATE appointments SET client_id = ?, project_id = ?, title = ?, kind = ?, starts_at = ?, ends_at = ?, status = ?, notes = ?, updated_at = ? WHERE id = ?`,
    newClient, project_id,
    'title' in b ? str(b, 'title', { max: 160 }) : cur.title,
    'kind' in b ? (str(b, 'kind', { max: 40 }) ?? 'recording') : cur.kind,
    starts, ends,
    status,
    'notes' in b ? str(b, 'notes', { max: 2000 }) : cur.notes,
    nowIso(), id)
  return c.json(await first<Appointment>(c.env.DB, `${APPT_SQL} WHERE a.id = ?`, id))
})

/** זימון / עדכון / ביטול במייל ללקוח */
appointments.post('/:id/send', async c => {
  const b = await body(c.req.raw)
  const kind = oneOf(b, 'kind', ['invite', 'update', 'cancel', 'reminder'] as const)
  try {
    const r = await sendApptMail(c.env, c.req.param('id'), kind, { email: str(b, 'email', { max: 200 }), note: str(b, 'note', { max: 1000 }), onlyNew: b.only_new === true })
    return c.json({ ok: true, ...r, appt: await first<Appointment>(c.env.DB, `${APPT_SQL} WHERE a.id = ?`, c.req.param('id')) })
  } catch (e) {
    fail(400, e instanceof Error ? e.message : 'השליחה נכשלה')
  }
})

appointments.delete('/:id', async c => {
  const r = await run(c.env.DB, `DELETE FROM appointments WHERE id = ?`, c.req.param('id'))
  if (!r.meta.changes) fail(404, 'לא נמצא')
  return c.json({ ok: true })
})

// ---------- תזכורות ----------
export const reminders = new Hono<AppEnv>()

reminders.get('/', async c => c.json(await all<Reminder>(c.env.DB,
  `SELECT r.*, c.name AS client_name FROM reminders r LEFT JOIN clients c ON c.id = r.client_id
   WHERE r.done_at IS NULL OR r.done_at > datetime('now','-1 day') ORDER BY r.done_at IS NOT NULL, r.due_at IS NULL, r.due_at, r.created_at`)))

reminders.post('/', async c => {
  const b = await body(c.req.raw)
  const id = uid()
  await run(c.env.DB, `INSERT INTO reminders (id, client_id, text, due_at) VALUES (?,?,?,?)`,
    id, str(b, 'client_id'), str(b, 'text', { required: true, max: 500 }), iso(b, 'due_at'))
  return c.json(await first<Reminder>(c.env.DB, `SELECT * FROM reminders WHERE id = ?`, id), 201)
})

reminders.patch('/:id', async c => {
  const b = await body(c.req.raw)
  const r = await run(c.env.DB, `UPDATE reminders SET done_at = ? WHERE id = ?`, b.done === true ? nowIso() : null, c.req.param('id'))
  if (!r.meta.changes) fail(404, 'לא נמצא')
  return c.json({ ok: true })
})

reminders.delete('/:id', async c => {
  await run(c.env.DB, `DELETE FROM reminders WHERE id = ?`, c.req.param('id'))
  return c.json({ ok: true })
})
