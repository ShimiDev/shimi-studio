// כרטיס לקוח: הפרטים והפעולות היומיומיות למעלה, וההיסטוריה (תורים, סשנים, חשבון) למטה.
import { useMemo, useState } from 'react'
import { api, ApiError } from '../api'
import { useStore, useData } from '../store'
import { avatar, useLogoVersion } from '../three/overlay'
import { LogoBadge } from '../components/LogoBadge'
import { money, hours, time, date, when, spoken, avaBg, activeProjects, noteWhere } from '../format'
import { WorkMenu, ActionMenu } from '../components/WorkMenu'
import { QuickNote } from '../components/QuickNote'
import { PaymentForm, ChargeForm, ChargeEditForm, AppointmentForm, ManualTimeForm, ClientForm, ProjectForm, ReminderForm } from '../components/Forms'
import { SessionTitle } from '../components/SessionTitle'
import { SessionNotes, bySession } from '../components/SessionNotes'
import { ClientFinance, DocumentForm } from '../components/Finance'
import { DeleteClient } from '../components/DangerDelete'
import { entrySeconds } from '../../../shared/time'
import {
  CLIENT_KINDS, PAY_METHODS, PROJECT_STAGES, workKind,
  type ClientSummary, type ProjectCard, type ProjectStage, type Note, type Reminder, type Project, type TimeEntry, type Charge, type Payment, type Appointment, type Client,
} from '../../../shared/types'

export interface ClientDetail {
  client: ClientSummary
  projects: ProjectCard[]
  time: TimeEntry[]
  charges: Charge[]
  payments: Payment[]
  appointments: Appointment[]
  all_appointments: Appointment[]
  totals: { charged: number; paid: number; sessions: number }
  notes: Note[]
  tasks: Reminder[]
  /** שעות שהסתיימו ועוד לא חויבו. amount רק בתמחור לפי שעה */
  unbilled?: { seconds: number; amount: number; by: { project_id: string | null; title: string | null; seconds: number; amount: number | null }[] }
}
type Tab = 'notes' | 'appts' | 'time' | 'ledger' | 'money'
type Dialog = null | 'pay' | 'charge' | 'appt' | 'time' | 'edit' | 'project' | 'reminder' | 'doc' | 'delete'

/** מספר ישראלי → קישור וואטסאפ */
const waLink = (phone: string) => { const d = phone.replace(/\D/g, ''); return `https://wa.me/${d.startsWith('0') ? '972' + d.slice(1) : d}` }
const STATUS = { scheduled: 'מתוכנן', done: 'התקיים', cancelled: 'בוטל' } as const

const Ico = {
  phone: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" /></svg>,
  wa: <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21l1.7-5A8.5 8.5 0 1 1 8 19.3z" /><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 1a4 4 0 0 1-2-2l1-1-1-2z" /></svg>,
  mail: <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg>,
  more: <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>,
}

export function ClientPage({ clientId }: { clientId: string }) {
  const S = useStore()
  useLogoVersion()
  const { data: d } = useData<ClientDetail>(`/clients/${clientId}`)
  const [tab, setTab] = useState<Tab>('notes')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [appt, setAppt] = useState<Appointment | null>(null)
  const [project, setProject] = useState<Project | null>(null)
  const [menuEl, setMenuEl] = useState<HTMLElement | null>(null)
  const [moreEl, setMoreEl] = useState<HTMLElement | null>(null)
  // הערה חדשה: על הלקוח, או על סשן מסוים (entry)
  const [note, setNote] = useState<{ el: HTMLElement; entry: string | null; title: string } | null>(null)
  const [editing, setEditing] = useState<{ charge?: Charge; payment?: Payment; entry?: TimeEntry } | null>(null)

  const del = async (path: string, msg: string) => {
    if (!confirm(msg)) return
    try { await api.del(path); S.bump(); S.toast('נמחק') } catch (e) {
      // חיוב שהופק עליו מסמך: מסבירים מה יקרה ושואלים שוב
      if (e instanceof ApiError && e.status === 409 && path.startsWith('/charges/') && confirm(`${e.message}\n\nלמחוק בכל זאת?`)) {
        try { await api.del(`${path}?force=1`); S.bump(); S.toast('נמחק') } catch (e2) { S.fail(e2) }
      } else S.fail(e)
    }
  }
  // סשן שנכנס לפרויקט הלא נכון (למשל כשיש ללקוח שני פרויקטים פעילים) עובר מכאן
  const retitle = async (id: string, title: string) => {
    try { await api.patch(`/time/${id}`, { title: title || null }); S.bump() } catch (e) { S.fail(e) }
  }
  const moveSession = async (t: TimeEntry, projectId: string | null) => {
    try { await api.patch(`/time/${t.id}`, { project_id: projectId }); S.bump(); S.toast(projectId ? 'הסשן הועבר לפרויקט' : 'הסשן הוצא מהפרויקט') } catch (e) { S.fail(e) }
  }
  const setStage = async (p: ProjectCard, stage: ProjectStage) => {
    try { await api.patch(`/projects/${p.id}`, { stage }); S.bump(); S.toast(`${p.title}: ${PROJECT_STAGES[stage]}`) } catch (e) { S.fail(e) }
  }
  const toggleTask = async (t: Reminder) => {
    try { await api.patch(`/reminders/${t.id}`, { done: !t.done_at }); S.bump() } catch (e) { S.fail(e) }
  }

  // חשבון: חיובים ותשלומים לפי סדר, עם יתרה מצטברת
  const ledger = useMemo(() => {
    if (!d) return []
    const rows = [
      ...d.charges.map(x => ({ id: x.id, at: x.charged_at, what: x.description, debit: x.amount, credit: 0, path: `/charges/${x.id}`, msg: 'למחוק את החיוב? שעות שחויבו בו יחזרו להיות פתוחות.', edit: () => setEditing({ charge: x }) })),
      ...d.payments.map(x => ({ id: x.id, at: x.paid_at, what: `תשלום · ${PAY_METHODS[x.method]}${x.notes ? ` · ${x.notes}` : ''}`, debit: 0, credit: x.amount, path: `/payments/${x.id}`, msg: 'למחוק את התשלום?', edit: () => setEditing({ payment: x }) })),
    ].sort((a, b) => a.at.localeCompare(b.at))
    let bal = 0
    return rows.map(r => ({ ...r, bal: (bal += r.debit - r.credit) })).reverse()
  }, [d])

  if (!d) return <div className="empty">טוען…</div>
  const c = d.client
  const img = avatar(c)
  const now = new Date().toISOString()
  const upcoming = d.all_appointments.filter(a => a.starts_at >= now && a.status === 'scheduled').sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  const open = d.projects.filter(p => p.stage !== 'closed')
  const finished = d.projects.filter(p => p.stage === 'closed')
  const working = S.clock && S.clock.client_id === c.id
  const owes = c.balance > 0

  const more: [string, () => void][] = [
    ['הפקת מסמך (הצעה, דרישה, קבלה)', () => setDialog('doc')],
    ['חיוב חדש', () => setDialog('charge')],
    ...(owes ? [] : [['רישום תשלום', () => setDialog('pay')] as [string, () => void]]),
    ['פרויקט חדש', () => setDialog('project')],
    ['הוספת סשן שהיה', () => setDialog('time')],
    ['תזכורת על הלקוח', () => setDialog('reminder')],
    ['עריכת פרטים', () => setDialog('edit')],
    ['מחיקת הלקוח…', () => setDialog('delete')],
  ]
  const openWork = d.unbilled?.by.filter(w => w.seconds > 0) ?? []
  const openTasks = d.tasks.filter(t => !t.done_at)
  const doneTasks = d.tasks.filter(t => t.done_at)
  // הערות שנכתבו בסשן מוצגות עם הסשן (לשונית סשנים). כאן נשארות רק ההערות הכלליות על הלקוח
  const sessionIds = new Set(d.time.map(t => t.id))
  const generalNotes = d.notes.filter(n => !n.time_entry_id || !sessionIds.has(n.time_entry_id))
  const notesOf = bySession(d.notes.filter(n => n.time_entry_id && sessionIds.has(n.time_entry_id)))
  const tasksOf = bySession(d.tasks)
  const sessionNoteCount = d.notes.length - generalNotes.length
  const tabs: [Tab, string, number][] = [['notes', 'הערות ומשימות', generalNotes.length + openTasks.length], ['appts', 'תורים', d.all_appointments.length], ['time', 'סשנים', d.time.length], ['ledger', 'חשבון', ledger.length], ['money', 'כרטסת', 0]]

  return (
    <div className="cp">
      <button className="btn small ghost cp-back" type="button" onClick={() => S.go({ page: 'clients' })}>→ כל הלקוחות</button>

      <header className="cp-head panel">
        {S.inRoom === c.id
          ? <div className="cp-ava ava-empty" style={{ background: `linear-gradient(160deg, ${c.color_a}22, ${c.color_b}22)` }}><span className="ava-out">באולפן</span></div>
          : img && <img className="cp-ava" src={img} alt="" style={{ background: avaBg(c) }} />}
        <div className="cp-id">
          <h1><LogoBadge c={c} size={34} />{c.name}{c.archived_at && <span className="pill" style={{ marginInlineStart: 8 }}>בארכיון</span>}</h1>
          <div className="mute">{[(c.type_label ?? CLIENT_KINDS[c.kind]), activeProjects(c.active_projects)].filter(Boolean).join(' · ')}</div>
          <div className="cp-contact">
            {c.phone && <a className="icon-btn" href={`tel:${c.phone}`} aria-label={`חיוג ל-${c.phone}`} title={c.phone}>{Ico.phone}</a>}
            {c.phone && <a className="icon-btn" href={waLink(c.phone)} target="_blank" rel="noopener noreferrer" aria-label="וואטסאפ" title="וואטסאפ">{Ico.wa}</a>}
            {c.email && <a className="icon-btn" href={`mailto:${c.email}`} aria-label={`מייל ל-${c.email}`} title={c.email}>{Ico.mail}</a>}
            {c.phone && <a className="cp-link num" dir="ltr" href={`tel:${c.phone}`}>{c.phone}</a>}
            {c.email && <a className="cp-link" dir="ltr" href={`mailto:${c.email}`}>{c.email}</a>}
            {!c.phone && !c.email && <button className="btn small ghost" type="button" onClick={() => setDialog('edit')}>+ טלפון ומייל</button>}
          </div>
        </div>
        <div className="cp-actions">
          {S.inRoom && S.inRoom !== c.id
            ? <button className="btn primary" type="button" disabled title="יש כבר לקוח באולפן. אפשר לרוקן את האולפן מהלחצן למעלה">האולפן תפוס</button>
            : <button className="btn primary" type="button" onClick={() => S.go({ page: 'control', clientId: c.id })}>לאולפן ←</button>}
          <button className="btn" type="button" onClick={() => setDialog('appt')}>קביעת תור</button>
          <button className={`btn ${working ? 'rec-on' : ''}`} type="button" onClick={e => working ? S.stopClock() : setMenuEl(e.currentTarget)}>{working ? `עצירת ${workKind(S.clock!.kind).label}` : 'שעון עבודה'}</button>
          <button className="icon-btn" type="button" aria-label="עוד פעולות" aria-haspopup="menu" aria-expanded={!!moreEl} onClick={e => setMoreEl(moreEl ? null : e.currentTarget)}>{Ico.more}</button>
        </div>
      </header>

      {S.inRoom && S.inRoom !== c.id && (
        <div className="room-busy" role="status">
          <span>יש כבר לקוח באולפן. כדי להכניס את {c.name}, קודם מרוקנים את האולפן.</span>
          <button className="btn small" type="button" onClick={() => S.go({ page: 'control' })}>לאולפן</button>
        </div>
      )}

      <div className={`cp-sum panel${openWork.length ? ' has-open' : ''}`}>
        <div className={owes ? 'due' : c.balance < 0 ? 'ok' : ''}>
          <span>{c.balance < 0 ? 'זכות' : 'יתרה לגבייה'}</span>
          <b className="num">{money(Math.abs(c.balance))}</b>
          {openWork.length > 0 && <small>רק מה שכבר חויב. עבודה שלא חויבה מופיעה בנפרד</small>}
          {owes && <button className="btn small" type="button" onClick={() => setDialog('pay')}>רישום תשלום</button>}
        </div>
        {openWork.length > 0 && <div className="cp-open">
          <span>עבודה שעוד לא חויבה</span>
          <b className="num">{hours(d.unbilled!.seconds)}</b>
          {d.unbilled!.amount > 0 && <small>שווי לפי התעריף: {money(d.unbilled!.amount)}</small>}
          <ul className="cp-open-rows">{openWork.map(w => <li key={w.project_id ?? 'none'}>
            <span className="grow" title={w.title ?? 'בלי פרויקט'}>{w.title ?? 'בלי פרויקט'} · <span className="num">{hours(w.seconds)}</span></span>
            <button className="btn small primary" type="button" onClick={() => S.openBilling(c.id, w.project_id)}>לחיוב</button>
          </li>)}</ul>
        </div>}
        <div><span>תור הבא</span><b className="txt">{upcoming[0] ? when(upcoming[0].starts_at) : '—'}</b>
          {upcoming[0] && <small className="num">{time(upcoming[0].starts_at)}–{time(upcoming[0].ends_at)}</small>}</div>
        <div><span>באולפן</span><b className="txt">{hours(c.seconds)}</b><small>{d.totals.sessions} סשנים{c.last_session ? ` · אחרון ${date(c.last_session)}` : ''}</small></div>
      </div>

      <section className="cp-projects" aria-labelledby="cp-proj-h">
        <div className="cp-projects-head">
          <h2 id="cp-proj-h">פרויקטים{open.length > 0 && <small className="mute"> {open.length} פתוחים</small>}</h2>
          <button className="btn small" type="button" onClick={() => setDialog('project')}>+ פרויקט חדש</button>
        </div>
        {open.length > 0 ? <div className="pcards">
          {open.map(p => <ProjectCardView key={p.id} p={p} onOpen={() => S.go({ page: 'project', projectId: p.id })} onEdit={() => setProject(p)} onStage={st => setStage(p, st)} />)}
        </div> : <div className="panel empty">{finished.length ? 'אין פרויקטים פתוחים.' : 'עוד אין פרויקטים. פרויקט מרכז את השעות, התורים והגבייה של עבודה אחת (אלבום, סינגל, פודקאסט).'}</div>}
        {finished.length > 0 && <details className="cp-done pcards-closed"><summary className="cp-sub">פרויקטים סגורים ({finished.length})</summary>
          <div className="pcards">{finished.map(p => <ProjectCardView key={p.id} p={p} onOpen={() => S.go({ page: 'project', projectId: p.id })} onEdit={() => setProject(p)} onStage={st => setStage(p, st)} />)}</div>
        </details>}
      </section>

      {c.notes && <section className="panel">
        <h4>הערות <button className="btn small ghost" type="button" onClick={() => setDialog('edit')}>עריכה</button></h4>
        <p className="cp-notes">{c.notes}</p>
      </section>}

      <section className="panel cp-hist">
        <div className="cp-hist-head">
          <h4>היסטוריה</h4>
          <div className="seg" role="tablist">
            {tabs.map(([k, l, n]) => <button key={k} type="button" role="tab" aria-selected={tab === k} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}{n ? <small> {n}</small> : null}</button>)}
          </div>
        </div>

        {tab === 'notes' && <div>
          <button className="btn small" type="button" aria-haspopup="dialog" onClick={e => setNote(note ? null : { el: e.currentTarget, entry: working ? S.clock!.id : null, title: working ? `הערה מהסשן של ${c.name}` : `הערה על ${c.name}` })}>+ הערה או משימה</button>
          {openTasks.length > 0 && <><div className="cp-sub">משימות פתוחות</div>
            {openTasks.map(t => <label key={t.id} className="cp-task"><input type="checkbox" checked={false} onChange={() => toggleTask(t)} />
              <span className="grow">{t.text}</span>{t.due_at && <span className="mute nowrap">עד {when(t.due_at)}</span>}</label>)}</>}
          {generalNotes.length > 0 && <><div className="cp-sub">הערות</div>
            <div className="cp-rows">{generalNotes.map(n => <div key={n.id} className="cp-row cp-note-row">
              <span className="nowrap mute">{date(n.created_at)} <span className="num">{time(n.created_at)}</span></span>
              <span className="grow">{n.text}{noteWhere(n) && <small className="note-at">{noteWhere(n)}</small>}</span>
              <button className="btn small ghost" type="button" onClick={() => del(`/notes/${n.id}`, 'למחוק את ההערה?')}>מחיקה</button>
            </div>)}</div></>}
          {doneTasks.length > 0 && <details className="cp-done"><summary className="cp-sub">משימות שבוצעו ({doneTasks.length})</summary>
            {doneTasks.map(t => <label key={t.id} className="cp-task done"><input type="checkbox" checked onChange={() => toggleTask(t)} /><span className="grow">{t.text}</span></label>)}</details>}
          {!generalNotes.length && !d.tasks.length && <div className="empty">{sessionNoteCount ? 'אין הערות כלליות או משימות.' : 'אין עדיין הערות או משימות. אפשר להוסיף גם מהאולפן, תוך כדי הקלטה.'}</div>}
          {sessionNoteCount > 0 && <div className="cp-hint mute">{sessionNoteCount === 1 ? 'הערה אחת שנכתבה בסשן מופיעה' : `${sessionNoteCount} הערות שנכתבו בסשנים מופיעות`} עם הסשן עצמו. <button className="linkish" type="button" onClick={() => setTab('time')}>לסשנים</button></div>}
        </div>}

        {tab === 'appts' && (d.all_appointments.length ? <div className="cp-rows">
          {d.all_appointments.map(a => {
            const past = a.starts_at < now
            return <button key={a.id} type="button" className={`cp-row ${past || a.status === 'cancelled' ? 'dim' : ''}`} onClick={() => setAppt(a)}>
              <span className="nowrap">{date(a.starts_at)} <span className="num mute">{time(a.starts_at)}</span></span>
              <span className="grow">{[a.title ?? workKind(a.kind as never)?.label, a.project_title].filter(Boolean).join(' · ')}</span>
              {a.status === 'cancelled' ? <span className="pill">בוטל</span> : !past ? <span className="pill gold">{a.invite_sent_at ? 'זומן' : STATUS.scheduled}</span> : null}
            </button>
          })}
        </div> : <div className="empty">עוד לא נקבעו תורים.</div>)}

        {tab === 'time' && <button className="btn small" type="button" aria-haspopup="dialog" onClick={() => setDialog('time')}>+ הוספת סשן שהיה</button>}
        {tab === 'time' && (d.time.length ? <div className="cp-rows">
          {d.time.map(t => { const tn = notesOf.get(t.id) ?? [], tt = tasksOf.get(t.id) ?? []; return <div key={t.id}><div className={`cp-row ${tn.length || tt.length ? 'has-notes' : ''}`}>
            <span className="nowrap">{date(t.started_at)}</span>
            <span className="grow"><span className="kind-dot" style={{ background: workKind(t.kind).color }} />{workKind(t.kind).label}{t.is_client_present ? ' · REC' : ''}
              <SessionTitle value={t.title} onSave={title => retitle(t.id, title)} /></span>
            <span className="nowrap">{t.ended_at ? spoken(entrySeconds(t)) : 'רץ עכשיו'}</span>
            <button className="btn small ghost" type="button" aria-haspopup="dialog" aria-label="הערה על הסשן" title="הערה על הסשן"
              onClick={e => setNote(note ? null : { el: e.currentTarget, entry: t.id, title: `הערה לסשן מ-${date(t.started_at)}` })}>+ הערה</button>
            {d.projects.length > 0 && (t.charge_id
              ? <span className="mute nowrap">{d.projects.find(p => p.id === t.project_id)?.title ?? 'בלי פרויקט'}</span>
              : <select className="cp-proj-pick" aria-label="פרויקט של הסשן" value={t.project_id ?? ''} onChange={e => moveSession(t, e.target.value || null)}>
                  <option value="">בלי פרויקט</option>
                  {d.projects.filter(p => p.status === 'active' || p.id === t.project_id).map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select>)}
            {t.charge_id ? <span className="pill ok">חויב</span> : t.ended_at
              ? <><span className="pill open-h">לא חויב</span><button className="btn small ghost" type="button" onClick={() => setEditing({ entry: t })}>עריכה</button>
                <button className="btn small ghost" type="button" aria-label="מחיקת הרישום" onClick={() => del(`/time/${t.id}`, 'למחוק את הרישום?')}>מחיקה</button></>
              : null}
          </div>
          <SessionNotes notes={tn} tasks={tt} onDelete={n => del(`/notes/${n.id}`, 'למחוק את ההערה?')} onToggle={toggleTask} /></div> })}
        </div> : <div className="empty">עוד לא נרשמו סשנים.</div>)}

        {tab === 'money' && <ClientFinance clientId={c.id} sumitId={c.sumit_customer_id ?? null} />}
        {tab === 'ledger' && (ledger.length ? <div className="cp-rows">
          {ledger.map(r => <div key={r.id} className="cp-row">
            <span className="nowrap mute">{date(r.at)}</span>
            <span className="grow">{r.what}</span>
            <b className={`num ${r.credit ? 'pos' : ''}`}>{r.credit ? '−' : ''}{money(r.debit || r.credit)}</b>
            <button className="btn small ghost" type="button" onClick={r.edit}>עריכה</button>
            <button className="btn small ghost" type="button" onClick={() => del(r.path, r.msg)}>מחיקה</button>
          </div>)}
        </div> : <div className="empty">עוד אין חיובים או תשלומים.</div>)}
      </section>

      {menuEl && <WorkMenu anchor={menuEl} title={`שעון עבודה ל${c.name}`} onClose={() => setMenuEl(null)} onPick={k => S.startClock(k, c.id)} />}
      {note && <QuickNote anchor={note.el} clientId={c.id} entryId={note.entry} title={note.title} onClose={() => setNote(null)} />}
      {moreEl && <ActionMenu anchor={moreEl} items={more} onClose={() => setMoreEl(null)} />}
      {dialog === 'pay' && <PaymentForm clientId={c.id} onClose={() => setDialog(null)} />}
      {dialog === 'doc' && <DocumentForm clientId={c.id} onClose={() => setDialog(null)} />}
      {dialog === 'charge' && <ChargeForm clientId={c.id} onClose={() => setDialog(null)} />}
      {dialog === 'appt' && <AppointmentForm clientId={c.id} onClose={() => setDialog(null)} />}
      {dialog === 'time' && <ManualTimeForm clientId={c.id} onClose={() => setDialog(null)} />}
      {dialog === 'edit' && <ClientForm client={c as Client} onClose={() => setDialog(null)} />}
      {dialog === 'project' && <ProjectForm clientId={c.id} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeleteClient client={c} onClose={() => setDialog(null)} />}
      {dialog === 'reminder' && <ReminderForm clientId={c.id} onClose={() => setDialog(null)} />}
      {appt && <AppointmentForm appt={{ ...appt, client_name: c.name, client_email: c.email }} onClose={() => setAppt(null)} />}
      {editing?.charge && <ChargeEditForm charge={editing.charge} onClose={() => setEditing(null)} />}
      {editing?.payment && <PaymentForm payment={editing.payment} onClose={() => setEditing(null)} />}
      {editing?.entry && <ManualTimeForm clientId={c.id} entry={editing.entry} onClose={() => setEditing(null)} />}
      {project && <ProjectForm clientId={c.id} project={project} onClose={() => setProject(null)} onDeleted={() => setProject(null)} />}
    </div>
  )
}

/** מצב גבייה של פרויקט, מתוך החיובים והתשלומים שלו */
function collection(p: ProjectCard): { label: string; tone: '' | 'ok' | 'due' | 'gold'; detail: string } {
  if (!p.charged && !p.paid) return { label: 'עוד לא חויב', tone: '', detail: 'אין חיובים' }
  const left = p.charged - p.paid
  if (left <= 0) return { label: 'שולם', tone: 'ok', detail: `שולם ${money(p.paid)}` }
  if (p.paid > 0) return { label: 'שולם חלקית', tone: 'due', detail: `נשאר ${money(left)} מתוך ${money(p.charged)}` }
  return { label: 'ממתין לתשלום', tone: 'due', detail: `חויב ${money(p.charged)}` }
}

const STAGE_TONE: Record<ProjectStage, string> = { not_started: 'new', in_progress: 'gold', closed: '' }

function ProjectCardView({ p, onOpen, onEdit, onStage }: { p: ProjectCard; onOpen(): void; onEdit(): void; onStage(s: ProjectStage): void }) {
  const [stageEl, setStageEl] = useState<HTMLElement | null>(null)
  const col = collection(p)
  const stages = (Object.keys(PROJECT_STAGES) as ProjectStage[]).filter(s => s !== p.stage)
  return (
    <article className={`pcard panel stage-${p.stage}`}>
      <header className="pcard-head">
        <button type="button" className="pcard-title" onClick={onOpen}><h3>{p.title}</h3></button>
        <button type="button" className={`pill ${STAGE_TONE[p.stage]} pcard-stage`} aria-haspopup="menu" aria-label={`מצב: ${PROJECT_STAGES[p.stage]}. לשינוי`}
          onClick={e => setStageEl(stageEl ? null : e.currentTarget)}>{PROJECT_STAGES[p.stage]} ▾</button>
      </header>
      <div className="pcard-hours">
        <div><span>הקלטה</span><b className="num">{hours(p.rec_seconds)}</b></div>
        <div><span>עריכה ומיקס</span><b className="num">{hours(p.edit_seconds)}</b>{p.mix_seconds > 0 && <small>מתוכן מיקס {hours(p.mix_seconds)}</small>}</div>
      </div>
      {p.tasks_total > 0 && <div className="pcard-prog" aria-label={`התקדמות: ${p.tasks_done} מתוך ${p.tasks_total} משימות`}>
        <div className="pcard-prog-t"><span>התקדמות</span><b className="num">{Math.round((p.tasks_done / p.tasks_total) * 100)}%</b>
          <small className="mute">{p.items_done}/{p.items_total} פריטים הושלמו</small></div>
        <div className="progress"><i style={{ width: `${(p.tasks_done / p.tasks_total) * 100}%` }} /></div>
      </div>}
      <dl className="pcard-facts">
        <div><dt>תורים</dt><dd>{p.upcoming ? <>{p.upcoming} מוזמנים · הבא {when(p.next_appt)}</> : <span className="mute">אין תורים מוזמנים</span>}</dd></div>
        <div><dt>גבייה</dt><dd><span className={`pill ${col.tone}`}>{col.label}</span> <span className="mute">{col.detail}</span></dd></div>
      </dl>
      <footer className="pcard-foot">
        <button className="btn small" type="button" onClick={onOpen}>לפרויקט</button>
        <button className="btn small ghost" type="button" onClick={onEdit}>עריכה</button>
      </footer>
      {stageEl && <ActionMenu anchor={stageEl} items={stages.map(s => [`סימון: ${PROJECT_STAGES[s]}`, () => onStage(s)] as [string, () => void])} onClose={() => setStageEl(null)} />}
    </article>
  )
}
