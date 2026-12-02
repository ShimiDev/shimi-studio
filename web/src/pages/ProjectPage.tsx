// סיכום פרויקט: כל הסשנים, שעות לפי סוג עבודה, שווי לפי התמחור, מה חויב ומה שולם.
// מוכן לחיוב, ואפשר להדפיס או לשמור כ-PDF ולשלוח ללקוח.
import { Fragment, useState } from 'react'
import { api, ApiError } from '../api'
import { useStore, useData } from '../store'
import { money, hours, time, date, when } from '../format'
import { SessionNotes, bySession } from '../components/SessionNotes'
import { ActionMenu } from '../components/WorkMenu'
import { ChargeForm, PaymentForm, ProjectForm, AppointmentForm } from '../components/Forms'
import { TracksPanel, PeoplePanel } from '../components/Tracks'
import { SessionTitle } from '../components/SessionTitle'
import { DeleteProject } from '../components/DangerDelete'
import { ProductsPanel, BillDialog } from '../components/ProjectBilling'
import {
  BILLING_MODES, PAY_METHODS, PROJECT_STAGES, workKind, type ProjectStage,
  type BillingMode, type Charge, type Client, type Note, type Track, type ProjectContact, type Appointment, type Payment, type Project, type TimeEntry,
} from '../../../shared/types'

interface Summary {
  project: Project
  client: Client
  mode: BillingMode
  rate: number
  sessions: (TimeEntry & { seconds: number | null })[]
  charges: Charge[]
  payments: Payment[]
  notes: Note[]
  tracks: Track[]
  contacts: ProjectContact[]
  appointments: Appointment[]
  by_kind: { kind: string; sessions: number; seconds: number; open_seconds: number }[]
  unassigned: { n: number; seconds: number }
  running: boolean
  totals: { sessions: number; seconds: number; open_seconds: number; value: number | null; open_value: number | null; charged: number; paid: number; balance: number }
}

/** שעות עשרוניות לטבלה: 2.25 */
const hh = (s: number) => (Math.round(s / 36) / 100).toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function ProjectPage({ projectId }: { projectId: string }) {
  const S = useStore()
  const { data: d } = useData<Summary>(`/projects/${projectId}`)
  const [dialog, setDialog] = useState<null | 'charge' | 'pay' | 'edit' | 'appt' | 'bill' | 'close' | 'delete'>(null)
  const [book, setBook] = useState<Track | null>(null)
  const [openAppt, setOpenAppt] = useState<Appointment | null>(null)
  const [moreEl, setMoreEl] = useState<HTMLElement | null>(null)

  if (!d) return <div className="empty">טוען…</div>
  const { project: p, client: c, totals: t } = d
  const hourly = d.mode === 'hourly'
  const sessionIds = new Set(d.sessions.map(x => x.id))
  const notesOf = bySession(d.notes.filter(n => n.time_entry_id && sessionIds.has(n.time_entry_id)))
  const generalNotes = d.notes.filter(n => !n.time_entry_id || !sessionIds.has(n.time_entry_id))
  const priceLine = hourly ? `${money(d.rate)} לשעה` : d.mode === 'per_song' ? (d.rate ? `${money(d.rate)} לשיר` : 'לא נקבע מחיר לשיר') : `${money(d.rate)} מחיר כולל`
  const quote = p.quote_amount ? { now: t.charged, of: p.quote_amount, label: `${money(t.charged)} מתוך ${money(p.quote_amount)}` }
    : p.quoted_hours ? { now: t.seconds / 3600, of: p.quoted_hours, label: `${hh(t.seconds)} מתוך ${p.quoted_hours} ש׳` } : null

  const assign = async () => {
    try { const r = await api.post<{ assigned: number }>('/time/assign', { project_id: p.id }); S.bump(); S.toast(`${r.assigned} סשנים שויכו ל${p.title}`) } catch (e) { S.fail(e) }
  }
  const setStage = async (stage: ProjectStage) => {
    try { await api.patch(`/projects/${p.id}`, { stage }); S.bump(); S.toast(`הפרויקט סומן: ${PROJECT_STAGES[stage]}`) } catch (e) { S.fail(e) }
  }
  const more: [string, () => void][] = [
    ['חיוב מהיר (בלי עיגול)', () => setDialog('charge')],
    ['רישום תשלום', () => setDialog('pay')],
    ['עריכת פרויקט ותמחור', () => setDialog('edit')],
    ...(Object.keys(PROJECT_STAGES) as ProjectStage[]).filter(s => s !== p.stage).map(s => [s === 'closed' ? 'סגירת הפרויקט…' : `סימון: ${PROJECT_STAGES[s]}`, () => s === 'closed' ? setDialog('close') : setStage(s)] as [string, () => void]),
    ['מחיקת הפרויקט…', () => setDialog('delete')],
  ]
  const del = async (path: string, msg: string) => {
    if (!confirm(msg)) return
    try { await api.del(path); S.bump(); S.toast('נמחק') } catch (e) {
      // חיוב שהופק עליו מסמך: מסבירים מה יקרה ושואלים שוב
      if (e instanceof ApiError && e.status === 409 && path.startsWith('/charges/') && confirm(`${e.message}\n\nלמחוק בכל זאת?`)) {
        try { await api.del(`${path}?force=1`); S.bump(); S.toast('נמחק') } catch (e2) { S.fail(e2) }
      } else S.fail(e)
    }
  }

  return (
    <div className="cp pj">
      <button className="btn small ghost cp-back no-print" type="button" onClick={() => S.go({ page: 'client', clientId: c.id })}>→ {c.name}</button>

      <div className="print-only mute">האולפן של שימי · הופק ב-{date(new Date().toISOString())}</div>
      <header className="cp-head panel">
        <div className="cp-id">
          <div className="mute pj-kicker">סיכום פרויקט · {c.name}</div>
          <h1>{p.title}<span className={`pill ${p.stage === 'in_progress' ? 'gold' : p.stage === 'not_started' ? 'new' : ''}`} style={{ marginInlineStart: 8 }}>{PROJECT_STAGES[p.stage]}</span></h1>
          {p.notes && <p className="mute no-print" style={{ margin: '4px 0 0' }}>{p.notes}</p>}
          <div className="mute">{BILLING_MODES[d.mode]} · {priceLine}{!p.billing_mode && ' (לפי ההגדרות)'}</div>
        </div>
        <div className="cp-actions no-print">
          <button className="btn primary" type="button" onClick={() => setDialog('bill')}
            title="בוחרים שעות, עיגול ותעריף, מוצרים ושורות, ומשם חיוב, הצעת מחיר או דרישת תשלום">תמחור, חיוב ומסמכים</button>
          <button className="btn" type="button" onClick={() => print()}>הדפסה / PDF</button>
          <button className="icon-btn" type="button" aria-label="עוד פעולות" aria-haspopup="menu" onClick={e => setMoreEl(moreEl ? null : e.currentTarget)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
          </button>
        </div>
      </header>

      {d.running && <div className="room-busy no-print" role="status">יש עכשיו סשן פעיל בפרויקט. הוא ייכנס לסיכום ברגע שהשעון ייעצר.</div>}
      {d.unassigned.n > 0 && (
        <div className="room-busy no-print" role="status">
          <span>ל{c.name} יש {d.unassigned.n} סשנים בלי פרויקט ({hours(d.unassigned.seconds)}), שלא נכללים בסיכום הזה.</span>
          <button className="btn small" type="button" onClick={assign}>שיוך ל{p.title}</button>
        </div>
      )}

      <div className="cp-sum panel pj-sum">
        <div><span>שעות עבודה</span><b className="txt">{hh(t.seconds)} ש׳</b><small>{t.sessions} סשנים</small></div>
        <div><span>{hourly ? 'שווי העבודה' : d.mode === 'fixed' ? 'מחיר הפרויקט' : 'מחיר לשיר'}</span><b className="num">{money(t.value ?? d.rate)}</b>
          {hourly && <small>{hh(t.seconds)} × {money(d.rate)}</small>}</div>
        <div><span>חויב</span><b className="num">{money(t.charged)}</b>
          {t.open_value ? <small className="due-txt">עוד לא חויב: {money(t.open_value)}</small> : <small>הכל חויב</small>}</div>
        <div className={t.balance > 0 ? 'due' : ''}><span>שולם</span><b className="num">{money(t.paid)}</b>
          <small>{t.balance > 0 ? `נשאר לגבות ${money(t.balance)}` : 'אין חוב על הפרויקט'}</small></div>
      </div>
      {quote && <div className="panel pj-quote"><div className="row" style={{ justifyContent: 'space-between' }}><span className="mute">התקדמות מול ההצעה</span><b>{quote.label}</b></div>
        <div className="progress"><i style={{ width: `${Math.min(100, (quote.now / quote.of) * 100)}%` }} /></div></div>}

      <div className="pj-work no-print">
        <TracksPanel projectId={p.id} tracks={d.tracks} onBook={t => setBook(t)} />
        <div className="pj-side">
          <section className="panel">
            <div className="tracks-head"><h4>תורים מוזמנים{d.appointments.length > 0 && <small className="mute"> {d.appointments.length}</small>}</h4>
              <button className="btn small" type="button" onClick={() => setDialog('appt')}>+ תור</button></div>
            {d.appointments.length ? <div className="cp-rows">{d.appointments.map(a => {
              const guests = (a.guests ?? '').split(';').filter(Boolean).map(g => g.split('|')[1]).join(', ')
              return <button key={a.id} type="button" className="cp-row" onClick={() => setOpenAppt(a)}>
                <span className="nowrap">{when(a.starts_at)}</span>
                <span className="grow">{[a.track_title ?? a.title, guests].filter(Boolean).join(' · ') || workKind(a.kind as never).label}</span>
                {(a.invite_sent_at || (a.guests ?? '').includes('|20')) && <span className="pill ok">זומן</span>}
              </button>
            })}</div> : <div className="empty">אין תורים מוזמנים לפרויקט.</div>}
          </section>
          <ProductsPanel projectId={p.id} />
          <PeoplePanel projectId={p.id} people={d.contacts} />
        </div>
      </div>

      <section className="panel">
        <h4>לפי סוג עבודה</h4>
        {d.by_kind.length ? <div className="scroll-x"><table className="list pj-table">
          <thead><tr><th>סוג</th><th>סשנים</th><th>שעות</th>{hourly && <><th>עוד לא חויב</th><th>שווי</th></>}</tr></thead>
          <tbody>
            {d.by_kind.map(k => <tr key={k.kind}>
              <td><span className="kind-dot" style={{ background: workKind(k.kind as never).color }} />{workKind(k.kind as never).label}</td>
              <td className="num">{k.sessions}</td><td className="num">{hh(k.seconds)}</td>
              {hourly && <><td className="num">{k.open_seconds ? hh(k.open_seconds) : '—'}</td>
                <td className="amt">{money(Math.round(k.seconds / 3600 * d.rate))}</td></>}
            </tr>)}
          </tbody>
          <tfoot><tr><td>סה״כ</td><td className="num">{t.sessions}</td><td className="num">{hh(t.seconds)}</td>{hourly && <><td className="num">{hh(t.open_seconds)}</td><td className="amt">{money(t.value)}</td></>}</tr></tfoot>
        </table></div> : <div className="empty">עוד אין סשנים בפרויקט.</div>}
      </section>

      {d.sessions.length > 0 && <section className="panel">
        <h4>כל הסשנים</h4>
        <div className="scroll-x"><table className="list pj-table">
          <thead><tr><th>תאריך</th><th>סוג</th><th>כותרת</th><th>פריט</th><th>שעות</th><th>משך</th><th>מצב</th><th className="no-print" /></tr></thead>
          <tbody>{d.sessions.map(s => <Fragment key={s.id}><tr className={notesOf.has(s.id) ? 'has-notes' : ''}>
            <td className="nowrap">{date(s.started_at)}</td>
            <td><span className="kind-dot" style={{ background: workKind(s.kind).color }} />{workKind(s.kind).label}{s.source === 'manual' ? ' · ידני' : ''}</td>
            <td><SessionTitle value={s.title} onSave={async title => { try { await api.patch(`/time/${s.id}`, { title: title || null }); S.bump() } catch (e) { S.fail(e) } }} /></td>
            <td>{d.tracks.length ? <select className="cell-pick" aria-label="פריט של הסשן" value={s.track_id ?? ''}
                onChange={async e => { try { await api.patch(`/time/${s.id}`, { track_id: e.target.value || null }); S.bump() } catch (er) { S.fail(er) } }}>
                <option value="">—</option>{d.tracks.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}
              </select> : <span className="mute">—</span>}</td>
            <td className="nowrap num">{time(s.started_at)}–{s.ended_at ? time(s.ended_at) : 'עכשיו'}</td>
            <td className="num">{s.seconds != null ? hh(s.seconds) : 'רץ'}</td>
            <td>{!s.ended_at ? <span className="pill">רץ</span> : !hourly ? <span className="mute">במחיר הפרויקט</span> : s.charge_id ? <span className="pill ok">חויב</span> : <span className="pill gold">לא חויב</span>}</td>
            <td className="no-print">{s.ended_at && !s.charge_id && <button className="btn small ghost" type="button" aria-label="מחיקת הסשן"
              onClick={() => del(`/time/${s.id}`, 'למחוק את הסשן? ההערות שנרשמו בו יישארו.')}>מחיקה</button>}</td>
          </tr>
          {notesOf.has(s.id) && <tr className="sn-row no-print"><td colSpan={8}><SessionNotes notes={notesOf.get(s.id)!} /></td></tr>}
          </Fragment>)}</tbody>
        </table></div>
      </section>}

      {(d.charges.length > 0 || d.payments.length > 0) && <section className="panel">
        <h4>חיובים ותשלומים</h4>
        <div className="cp-rows">
          {[...d.charges.map(x => ({ id: x.id, at: x.charged_at, what: x.description, amt: x.amount, pay: false })),
            ...d.payments.map(x => ({ id: x.id, at: x.paid_at, what: `תשלום · ${PAY_METHODS[x.method]}`, amt: x.amount, pay: true }))]
            .sort((a, b) => a.at.localeCompare(b.at)).map(r => <div key={r.id} className="cp-row">
              <span className="nowrap mute">{date(r.at)}</span><span className="grow">{r.what}</span>
              <b className={`num ${r.pay ? 'pos' : ''}`}>{r.pay ? '−' : ''}{money(r.amt)}</b>
              <button className="btn small ghost no-print" type="button" aria-label={r.pay ? 'מחיקת התשלום' : 'מחיקת החיוב'}
                onClick={() => del(r.pay ? `/payments/${r.id}` : `/charges/${r.id}`, r.pay ? 'למחוק את התשלום? (מסמך שהופק בסאמיט לא נמחק)' : 'למחוק את החיוב? השעות והמוצרים שחויבו בו יחזרו להיות פתוחים לחיוב.')}>מחיקה</button></div>)}
        </div>
      </section>}

      {/* הערות פנימיות: לא מודפסות, כי הסיכום נשלח ללקוח */}
      {/* הערות מסשנים מופיעות מתחת לסשן בטבלה. כאן רק הערות כלליות על הלקוח מאז שהפרויקט נפתח */}
      {generalNotes.length > 0 && <section className="panel no-print">
        <h4>הערות על הלקוח</h4>
        <div className="cp-rows">{generalNotes.map(n => <div key={n.id} className="cp-row cp-note-row"><span className="nowrap mute">{date(n.created_at)} <span className="num">{time(n.created_at)}</span></span><span className="grow">{n.text}</span></div>)}</div>
      </section>}

      {moreEl && <ActionMenu anchor={moreEl} items={more} onClose={() => setMoreEl(null)} />}
      {dialog === 'delete' && <DeleteProject project={p} onClose={() => setDialog(null)} />}
      {dialog === 'charge' && <ChargeForm clientId={c.id} projectId={p.id} onClose={() => setDialog(null)} />}
      {dialog === 'pay' && <PaymentForm clientId={c.id} projectId={p.id} onClose={() => setDialog(null)} />}
      {dialog === 'edit' && <ProjectForm clientId={c.id} project={p} onClose={() => setDialog(null)} />}
      {dialog === 'appt' && <AppointmentForm clientId={c.id} projectId={p.id} onClose={() => setDialog(null)} />}
      {book && <AppointmentForm clientId={c.id} projectId={p.id} trackId={book.id} title={book.title}
        guests={book.artists.map(a => ({ id: a.id, name: a.name, email: a.email }))} onClose={() => setBook(null)} />}
      {openAppt && <AppointmentForm appt={openAppt} onClose={() => setOpenAppt(null)} />}
      {(dialog === 'bill' || dialog === 'close') && <BillDialog projectId={p.id} projectTitle={p.title} clientId={c.id} closeDefault={dialog === 'close'}
        itemsDone={d.tracks.filter(x => x.status === 'done').length} onClose={() => setDialog(null)} />}
    </div>
  )
}
