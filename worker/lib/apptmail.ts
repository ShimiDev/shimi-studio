// שליחת זימון / עדכון / ביטול / תזכורת על תור, ורישום שנשלח
import type { Env } from '../env'
import { all, first, run, nowIso } from './db'
import { sendMail, fromAddress, validEmail } from './smtp'
import { buildIcs, buildMail, type InviteAppt, type MailKind, type StudioInfo } from './invite'
import { getSettings } from '../routes/settings'

type Row = InviteAppt & { client_email: string | null; invite_email: string | null; invite_sent_at: string | null; status: string; track_title: string | null }

export async function studioInfo(env: Env): Promise<StudioInfo> {
  const s = await getSettings(env.DB)
  return { name: s.studio_name || 'האולפן של שימי', address: s.studio_address, phone: s.studio_phone, signature: s.email_signature, from: fromAddress(env) }
}

/** זימון / עדכון / ביטול / תזכורת: ללקוח (אם יש לו מייל) ולכל המוזמנים מאנשי הקשר.
 *  כולם מקבלים אותו אירוע (אותו UID), כל אחד במייל משלו. מחזיר למי נשלח */
export async function sendApptMail(env: Env, id: string, kind: MailKind, opts: { email?: string | null; note?: string | null; onlyNew?: boolean } = {}) {
  const a = await first<Row>(env.DB,
    `SELECT a.*, c.name AS client_name, c.email AS client_email, t.title AS track_title FROM appointments a
     LEFT JOIN clients c ON c.id = a.client_id LEFT JOIN tracks t ON t.id = a.track_id WHERE a.id = ?`, id)
  if (!a) throw new Error('התור לא נמצא')
  const guests = await all<{ id: string; name: string; email: string | null; invite_email: string | null; invite_sent_at: string | null }>(env.DB,
    `SELECT k.id, k.name, k.email, ac.invite_email, ac.invite_sent_at FROM appointment_contacts ac JOIN contacts k ON k.id = ac.contact_id WHERE ac.appointment_id = ?`, id)
  // ללקוח: הכתובת שנשלחה אליה קודם (בעדכון/ביטול), או המייל שלו
  const clientTo = (opts.email || (kind === 'invite' ? null : a.invite_email) || a.client_email || '').trim()
  // ביטול הולך רק למי שכבר קיבל זימון. onlyNew = רק למי שעוד לא קיבל (מוזמן שנוסף לתור קיים)
  const onlyInvited = kind === 'cancel'
  const list: { to: string; name: string | null; contact?: string }[] = []
  if (clientTo && validEmail(clientTo) && (!onlyInvited || a.invite_sent_at) && !(opts.onlyNew && a.invite_sent_at)) list.push({ to: clientTo, name: a.client_name })
  for (const g of guests) {
    const to = ((onlyInvited ? g.invite_email : null) || g.email || '').trim()
    if (!to || !validEmail(to) || (onlyInvited && !g.invite_sent_at) || (opts.onlyNew && g.invite_sent_at)) continue
    if (list.some(x => x.to.toLowerCase() === to.toLowerCase())) continue
    list.push({ to, name: g.name, contact: g.id })
  }
  if (!list.length) {
    if (clientTo && !validEmail(clientTo)) throw new Error('כתובת המייל לא תקינה')
    throw new Error(guests.length ? 'לאף אחד מהמוזמנים אין כתובת מייל. אפשר להוסיף אותה באיש הקשר' : 'ללקוח אין כתובת מייל. אפשר להוסיף אותה בכרטיס הלקוח')
  }
  const studio = await studioInfo(env)
  // עדכון ביומן של המוזמנים עובד רק אם ה-SEQUENCE גדל
  const everSent = !!a.invite_email || guests.some(g => g.invite_sent_at)
  const seq = kind === 'invite' && !everSent ? a.invite_seq : a.invite_seq + (kind === 'reminder' ? 0 : 1)
  const appt = { ...a, invite_seq: seq, title: a.title || a.track_title }
  const method = kind === 'cancel' ? 'CANCEL' : 'REQUEST'
  const sent: string[] = []; const failed: string[] = []
  for (const r of list) {
    try {
      await sendMail(env, {
        // כל אחד מקבל פנייה בשמו
        to: r.to, toName: r.name, ...buildMail(kind, { ...appt, client_name: r.name }, studio, opts.note),
        ics: kind === 'reminder' && !everSent ? undefined : { method, body: buildIcs(appt, studio, { email: r.to, name: r.name }, method) },
      }, studio.name)
      sent.push(r.to)
      if (r.contact && kind !== 'reminder') await run(env.DB, `UPDATE appointment_contacts SET invite_sent_at = ?, invite_email = ? WHERE appointment_id = ? AND contact_id = ?`, nowIso(), r.to, id, r.contact)
      if (!r.contact && kind !== 'reminder') await run(env.DB, `UPDATE appointments SET invite_sent_at = ?, invite_email = ? WHERE id = ?`, nowIso(), r.to, id)
    } catch (e) { failed.push(`${r.to}: ${e instanceof Error ? e.message : 'שגיאה'}`) }
  }
  if (!sent.length) throw new Error(failed.join(' · ') || 'השליחה נכשלה')
  if (kind === 'reminder') await run(env.DB, `UPDATE appointments SET reminder_sent_at = ? WHERE id = ?`, nowIso(), id)
  else await run(env.DB, `UPDATE appointments SET invite_seq = ? WHERE id = ?`, seq, id)
  return { to: sent.join(', '), failed }
}

/** רץ כל רבע שעה (cron): שולח תזכורת לתורים שמתקרבים */
export async function runReminders(env: Env) {
  const s = await getSettings(env.DB)
  if (!s.reminders_enabled) return { sent: 0 }
  const now = Date.now()
  const until = new Date(now + s.reminder_hours * 3600e3).toISOString()
  const due = await env.DB.prepare(
    `SELECT a.id FROM appointments a LEFT JOIN clients c ON c.id = a.client_id
     WHERE a.status = 'scheduled' AND a.reminder_sent_at IS NULL AND a.starts_at > ? AND a.starts_at <= ?
       AND (COALESCE(a.invite_email, c.email, '') != '' OR EXISTS (SELECT 1 FROM appointment_contacts ac JOIN contacts k ON k.id = ac.contact_id
            WHERE ac.appointment_id = a.id AND COALESCE(k.email, '') != ''))
     ORDER BY a.starts_at LIMIT 20`).bind(new Date(now).toISOString(), until).all<{ id: string }>()
  let sent = 0
  for (const r of due.results) {
    try { await sendApptMail(env, r.id, 'reminder'); sent++ } catch (e) { console.error('reminder failed', r.id, String(e)) }
  }
  return { sent }
}
