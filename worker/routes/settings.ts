import { Hono } from 'hono'
import type { AppEnv } from '../env'
import { all, fail } from '../lib/db'
import { body, oneOf, int, num, str, bool } from '../lib/validate'
import type { Settings } from '../../shared/types'

const DEFAULTS: Settings = {
  billing_mode: 'hourly', default_rate: 15000, round_step: 30, round_dir: 'up', default_song_price: 0, vat_status: 'exempt', vat_rate: 0.18,
  studio_name: 'האולפן של שימי', studio_address: '', studio_phone: '', email_signature: '',
  reminders_enabled: false, reminder_hours: 24,
  bank_opening_balance: null, bank_opening_date: null, monthly_draw: 0,
  item_tasks: ['הקלטה', 'עריכה'],
}

export async function getSettings(db: D1Database): Promise<Settings> {
  const rows = await all<{ key: string; value: string }>(db, `SELECT key, value FROM settings`)
  const s: Record<string, unknown> = { ...DEFAULTS }
  for (const r of rows) { try { s[r.key] = JSON.parse(r.value) } catch { /* מתעלמים מערך פגום */ } }
  return s as unknown as Settings
}

export const settings = new Hono<AppEnv>()

settings.get('/', async c => c.json(await getSettings(c.env.DB)))

settings.put('/', async c => {
  const b = await body(c.req.raw)
  const updates: [string, unknown][] = []
  if ('billing_mode' in b) updates.push(['billing_mode', oneOf(b, 'billing_mode', ['hourly', 'per_song', 'fixed'] as const)])
  if ('default_rate' in b) updates.push(['default_rate', int(b, 'default_rate', { required: true, min: 0, max: 10_000_000 })])
  if ('round_step' in b) {
    const v = int(b, 'round_step', { required: true })
    if (![0, 15, 30, 60].includes(v!)) fail(400, 'עיגול לא תקין')
    updates.push(['round_step', v])
  }
  if ('round_dir' in b) updates.push(['round_dir', oneOf(b, 'round_dir', ['up', 'nearest'] as const)])
  if ('default_song_price' in b) updates.push(['default_song_price', int(b, 'default_song_price', { required: true, min: 0, max: 100_000_000 })])
  if ('vat_status' in b) updates.push(['vat_status', oneOf(b, 'vat_status', ['exempt', 'licensed'] as const)])
  if ('vat_rate' in b) {
    const r = num(b, 'vat_rate')
    if (r == null || r < 0 || r > 1) fail(400, 'שיעור מע"מ לא תקין')
    updates.push(['vat_rate', r])
  }
  for (const [k, max] of [['studio_name', 80], ['studio_address', 200], ['studio_phone', 40], ['email_signature', 500]] as const)
    if (k in b) updates.push([k, str(b, k, { max }) ?? ''])
  if ('reminders_enabled' in b) updates.push(['reminders_enabled', bool(b, 'reminders_enabled')])
  if ('reminder_hours' in b) updates.push(['reminder_hours', int(b, 'reminder_hours', { required: true, min: 1, max: 72 })])
  if ('monthly_draw' in b) updates.push(['monthly_draw', int(b, 'monthly_draw', { required: true, min: 0, max: 100_000_000 })])
  if ('item_tasks' in b) {
    // משימות קבועות לכל פריט חדש בפרויקט
    const list = Array.isArray(b.item_tasks) ? b.item_tasks.filter((x): x is string => typeof x === 'string').map(x => x.trim()).filter(Boolean) : []
    if (list.length > 12 || list.some(x => x.length > 60)) fail(400, 'עד 12 משימות, כל אחת עד 60 תווים')
    updates.push(['item_tasks', [...new Set(list)]])
  }
  if (!updates.length) fail(400, 'אין מה לעדכן')
  await c.env.DB.batch(updates.map(([k, v]) =>
    c.env.DB.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .bind(k, JSON.stringify(v))))
  return c.json(await getSettings(c.env.DB))
})
