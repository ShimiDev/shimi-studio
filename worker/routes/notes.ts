// הערות סשן. משימות נשמרות כתזכורות (reminders), כדי שיופיעו גם ברשימת התזכורות בחדר הבקרה.
import { Hono } from 'hono'
import type { AppEnv } from '../env'
import { all, first, run, uid, must, fail } from '../lib/db'
import { body, str } from '../lib/validate'
import type { Note } from '../../shared/types'

export const notes = new Hono<AppEnv>()

notes.get('/', async c => {
  // הערות מסשנים פרטיים (בלי לקוח). בלי זה הן נשמרות ואין איפה לראות אותן
  if (c.req.query('private') === '1') return c.json(await all<Note & { started_at: string | null }>(c.env.DB,
    `SELECT n.*, t.started_at, t.kind AS entry_kind, t.title AS entry_title FROM notes n LEFT JOIN time_entries t ON t.id = n.time_entry_id
     WHERE n.client_id IS NULL ORDER BY n.created_at DESC LIMIT 100`))
  const client = c.req.query('client_id')
  if (!client) fail(400, 'חסר לקוח')
  return c.json(await all<Note>(c.env.DB, `SELECT n.*, t.kind AS entry_kind, t.title AS entry_title, t.started_at AS entry_started_at FROM notes n LEFT JOIN time_entries t ON t.id = n.time_entry_id WHERE n.client_id = ? ORDER BY n.created_at DESC LIMIT 200`, client))
})

/** הוספה מהירה: { kind: 'note' | 'task', text, client_id?, time_entry_id? } */
notes.post('/', async c => {
  const b = await body(c.req.raw)
  const text = str(b, 'text', { required: true, max: 2000 })!
  const kind = b.kind === 'task' ? 'task' : 'note'
  const client_id = str(b, 'client_id')
  const entry = str(b, 'time_entry_id')
  if (client_id) must(await first(c.env.DB, `SELECT id FROM clients WHERE id = ?`, client_id), 'הלקוח לא נמצא')
  const e = entry ? must(await first<{ started_at: string; ended_at: string | null; paused_at: string | null; paused_seconds: number }>(c.env.DB,
    `SELECT started_at, ended_at, paused_at, paused_seconds FROM time_entries WHERE id = ?`, entry), 'הסשן לא נמצא') : null
  // באיזו שנייה של הסשן נשמרה ההערה: זמן מההתחלה פחות ההשהיות (גם השהיה שרצה עכשיו)
  let at: number | null = null
  if (e && !e.ended_at) {
    const now = Date.now()
    const pausedNow = e.paused_at ? now - Date.parse(e.paused_at) : 0
    at = Math.max(0, Math.round((now - Date.parse(e.started_at) - pausedNow) / 1000) - (e.paused_seconds ?? 0))
  }
  if (!client_id && !entry) fail(400, 'הערה צריכה לקוח או סשן')
  const id = uid()
  if (kind === 'task') {
    if (text.length > 500) fail(400, 'משימה יכולה להיות עד 500 תווים')
    await run(c.env.DB, `INSERT INTO reminders (id, client_id, text, time_entry_id) VALUES (?,?,?,?)`, id, client_id, text, entry)
  } else {
    await run(c.env.DB, `INSERT INTO notes (id, client_id, time_entry_id, text, at_seconds) VALUES (?,?,?,?,?)`, id, client_id, entry, text, at)
  }
  return c.json({ id, kind, text, at_seconds: at }, 201)
})

notes.delete('/:id', async c => {
  await run(c.env.DB, `DELETE FROM notes WHERE id = ?`, c.req.param('id'))
  return c.json({ ok: true })
})
