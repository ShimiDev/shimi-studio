// סוגי לקוח: אמן, מקהלה, קריינות, פודקאסט, וכל סוג ששימי מוסיף מתוך הטופס
import { Hono } from 'hono'
import type { AppEnv } from '../env'
import { all, first, run, uid, must, fail, nowIso } from '../lib/db'
import { body, str, bool } from '../lib/validate'
import type { ClientType } from '../../shared/types'

export const clientTypes = new Hono<AppEnv>()

clientTypes.get('/', async c => c.json(await all<ClientType>(c.env.DB,
  `SELECT t.*, (SELECT COUNT(*) FROM clients WHERE type_id = t.id) AS used FROM client_types t
   ${c.req.query('all') === '1' ? '' : 'WHERE t.archived_at IS NULL'} ORDER BY t.archived_at IS NOT NULL, t.sort, t.label`)))

clientTypes.post('/', async c => {
  const b = await body(c.req.raw)
  const label = str(b, 'label', { required: true, max: 40 })!
  // אותו שם שכבר קיים (גם בארכיון) מחזיר את הקיים, ולא יוצר כפילות
  const dup = await first<ClientType>(c.env.DB, `SELECT * FROM client_types WHERE label = ?`, label)
  if (dup) {
    if (dup.archived_at) await run(c.env.DB, `UPDATE client_types SET archived_at = NULL WHERE id = ?`, dup.id)
    return c.json({ ...dup, archived_at: null })
  }
  const id = uid()
  const max = await first<{ m: number }>(c.env.DB, `SELECT COALESCE(MAX(sort),0) AS m FROM client_types`)
  await run(c.env.DB, `INSERT INTO client_types (id, label, is_group, sort) VALUES (?,?,?,?)`,
    id, label, bool(b, 'is_group') ? 1 : 0, (max?.m ?? 0) + 10)
  return c.json(await first<ClientType>(c.env.DB, `SELECT * FROM client_types WHERE id = ?`, id), 201)
})

clientTypes.patch('/:id', async c => {
  const id = c.req.param('id')
  must(await first(c.env.DB, `SELECT id FROM client_types WHERE id = ?`, id), 'הסוג לא נמצא')
  const b = await body(c.req.raw)
  const sets: string[] = []; const vals: unknown[] = []
  if ('label' in b) { sets.push('label = ?'); vals.push(str(b, 'label', { required: true, max: 40 })) }
  if ('is_group' in b) { sets.push('is_group = ?'); vals.push(bool(b, 'is_group') ? 1 : 0) }
  if ('archived' in b) { sets.push('archived_at = ?'); vals.push(bool(b, 'archived') ? nowIso() : null) }
  if (!sets.length) fail(400, 'אין מה לעדכן')
  await run(c.env.DB, `UPDATE client_types SET ${sets.join(', ')} WHERE id = ?`, ...vals, id)
  return c.json(await first<ClientType>(c.env.DB, `SELECT * FROM client_types WHERE id = ?`, id))
})

/** מחיקת סוג לקוח: הלקוחות מהסוג הזה נשארים, בלי סוג */
clientTypes.delete('/:id', async c => {
  const id = c.req.param('id'); const db = c.env.DB
  must(await first(db, `SELECT id FROM client_types WHERE id = ?`, id), 'הסוג לא נמצא')
  await db.batch([
    db.prepare(`UPDATE clients SET type_id = NULL WHERE type_id = ?`).bind(id),
    db.prepare(`DELETE FROM client_types WHERE id = ?`).bind(id),
  ])
  return c.json({ ok: true })
})
