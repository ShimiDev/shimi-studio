// רצועות ואנשי קשר בפרויקט: הוספה מהירה של רצועות (גם הדבקה של כמה שורות),
// אמן לכל רצועה מתוך חיפוש או יצירה במקום, וקביעת תור לרצועה שמזמינה את האמן שלה.
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError } from '../api'
import { useStore, useData } from '../store'
import { Modal, FormShell } from './Modal'
import { Combo, type ComboItem } from './Combo'
import { ActionMenu } from './WorkMenu'
import { hours, when } from '../format'
import { type Contact, type ProjectContact, type Settings, type Track, type TrackArtist, type TrackTask } from '../../../shared/types'

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('')
const waLink = (phone: string) => { const d = phone.replace(/\D/g, ''); return `https://wa.me/${d.startsWith('0') ? '972' + d.slice(1) : d}` }

/** פריטים לרשימת אנשי הקשר: שם, תפקיד וטלפון/מייל לחיפוש */
export function contactItems(list: Contact[] | null | undefined, skip: string[] = []): ComboItem[] {
  return (list ?? []).filter(c => !skip.includes(c.id)).map(c => ({
    id: c.id, label: c.name, sub: [c.role, c.email ?? c.phone].filter(Boolean).join(' · ') || null,
    search: `${c.phone ?? ''} ${c.email ?? ''}`, lead: <span className="ava-i" aria-hidden="true">{initials(c.name)}</span>,
  }))
}

/** בחירת איש קשר עם חיפוש, ו"+ הוספת <שם>" שיוצר איש קשר חדש במקום */
export function ContactPicker({ onPick, skip, placeholder = 'אמן: הקלידו שם…', ariaLabel = 'איש קשר', autoFocus }: {
  onPick(c: Contact): void; skip?: string[]; placeholder?: string; ariaLabel?: string; autoFocus?: boolean
}) {
  const { fail } = useStore()
  const list = useData<Contact[]>('/contacts')
  const items = useMemo(() => contactItems(list.data, skip), [list.data, skip])
  const create = async (name: string) => {
    try { const c = await api.post<Contact>('/contacts', { name }); list.setData([...(list.data ?? []), c]); onPick(c) } catch (e) { fail(e) }
  }
  return <Combo items={items} value="" ariaLabel={ariaLabel} placeholder={placeholder} autoFocus={autoFocus} empty="אין עדיין אנשי קשר"
    onChange={id => { const c = list.data?.find(x => x.id === id); if (c) onPick(c) }}
    onCreate={create} createLabel={t => `+ איש קשר חדש: ${t}`} />
}

/** עריכת איש קשר: שם, טלפון, מייל (לזימונים), תפקיד */
export function ContactForm({ contact, onClose }: { contact: Pick<Contact, 'id' | 'name' | 'phone' | 'email' | 'role'> & { notes?: string | null }; onClose(): void }) {
  const { bump, toast } = useStore()
  const [v, setV] = useState({ name: contact.name, phone: contact.phone ?? '', email: contact.email ?? '', role: contact.role ?? '', notes: contact.notes ?? '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV(s => ({ ...s, [k]: e.target.value }))
  const save = async () => {
    setBusy(true); setError(null)
    try {
      await api.patch(`/contacts/${contact.id}`, { name: v.name, phone: v.phone || null, email: v.email || null, role: v.role || null, notes: v.notes || null })
      bump(); toast('איש הקשר נשמר'); onClose()
    } catch (e) { setError(e instanceof ApiError ? e.message : 'משהו השתבש') } finally { setBusy(false) }
  }
  return (
    <Modal title={`איש קשר: ${contact.name}`} onClose={onClose}>
      <FormShell onSubmit={save} busy={busy} error={error} onCancel={onClose}>
        <div className="fields2">
          <label className="field"><span>שם</span><input value={v.name} onChange={set('name')} required /></label>
          <label className="field"><span>תפקיד</span><input value={v.role} onChange={set('role')} placeholder="זמרת, גיטריסט, מפיק…" /></label>
          <label className="field"><span>טלפון</span><input type="tel" dir="ltr" value={v.phone} onChange={set('phone')} /></label>
          <label className="field"><span>מייל (לזימונים ליומן)</span><input type="email" dir="ltr" value={v.email} onChange={set('email')} autoFocus={!contact.email} /></label>
        </div>
        <label className="field"><span>הערות</span><textarea value={v.notes} onChange={set('notes')} /></label>
      </FormShell>
    </Modal>
  )
}

/** שבב של אמן: שם, ואזהרה קטנה אם אין לו מייל לזימון */
function ArtistChip({ a, onEdit, onRemove }: { a: TrackArtist; onEdit(): void; onRemove?(): void }) {
  return (
    <span className="achip">
      <button type="button" className="achip-main" onClick={onEdit} title={[a.role, a.phone, a.email].filter(Boolean).join(' · ') || 'עריכת איש הקשר'}>
        <span className="ava-i" aria-hidden="true">{initials(a.name)}</span>
        <span>{a.name}</span>
        {!a.email && <span className="achip-warn" title="אין מייל, אז לא יקבל זימון">בלי מייל</span>}
      </button>
      {onRemove && <button type="button" className="achip-x" aria-label={`הסרת ${a.name} מהפריט`} onClick={onRemove}>×</button>}
    </span>
  )
}

export function TracksPanel({ projectId, tracks, onBook }: { projectId: string; tracks: Track[]; onBook(t: Track): void }) {
  const S = useStore()
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState<Contact | null>(null)
  const [busy, setBusy] = useState(false)
  const [addingTo, setAddingTo] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [contact, setContact] = useState<TrackArtist | null>(null)
  const [menu, setMenu] = useState<{ el: HTMLElement; t: Track; kind: 'more' } | null>(null)
  const [taskFor, setTaskFor] = useState<string | null>(null)   // פריט שמוסיפים לו משימה עכשיו
  const [allTask, setAllTask] = useState<string | null>(null)   // משימה לכל הפריטים
  const [defaultsEdit, setDefaultsEdit] = useState<string | null>(null)
  const settings = useData<Settings>('/settings')
  const defaults = settings.data?.item_tasks ?? []
  const titleRef = useRef<HTMLInputElement>(null)

  const call = async (fn: () => Promise<unknown>, msg?: string) => {
    try { await fn(); S.bump(); if (msg) S.toast(msg) } catch (e) { S.fail(e) }
  }
  const add = async (titles: string[]) => {
    const list = titles.map(t => t.trim()).filter(Boolean)
    if (!list.length || busy) return
    setBusy(true)
    await call(() => api.post('/tracks', { project_id: projectId, titles: list, contact_id: artist?.id ?? null }),
      list.length > 1 ? `נוספו ${list.length} פריטים` : undefined)
    setBusy(false); setTitle(''); titleRef.current?.focus()
  }
  // התקדמות הפרויקט: משימות שבוצעו מתוך כל המשימות בכל הפריטים
  // וי מופיע מיד, לפני שהשרת עונה (ונמחק כשהנתונים החדשים מגיעים)
  const [over, setOver] = useState<Record<string, boolean>>({})
  useEffect(() => { setOver({}) }, [tracks])
  const isDone = (k: TrackTask) => (k.id in over ? over[k.id] : !!k.done_at)
  const allTasks = tracks.flatMap(t => t.tasks ?? [])
  const tasksDone = allTasks.filter(isDone).length
  const itemDone = (t: Track) => (t.tasks?.length ? t.tasks.every(isDone) : t.status === 'done')
  const done = tracks.filter(itemDone).length
  const pct = allTasks.length ? Math.round((tasksDone / allTasks.length) * 100) : 0
  const toggle = (k: TrackTask) => {
    const v = !isDone(k)
    setOver(o => ({ ...o, [k.id]: v }))
    api.patch(`/tracks/tasks/${k.id}`, { done: v }).then(() => S.bump(), e => { S.fail(e); setOver(o => { const n = { ...o }; delete n[k.id]; return n }) })
  }
  const addTask = (t: Track, title: string) => { setTaskFor(null); if (title.trim()) call(() => api.post(`/tracks/${t.id}/tasks`, { title: title.trim() })) }
  const addTaskAll = (title: string) => {
    setAllTask(null)
    if (title.trim()) call(() => api.post('/tracks/tasks/all', { project_id: projectId, title: title.trim() }), `"${title.trim()}" נוספה לכל הפריטים`)
  }
  const saveDefaults = async (text: string) => {
    setDefaultsEdit(null)
    try { await api.put('/settings', { item_tasks: text.split(/[,،\n]/).map(x => x.trim()).filter(Boolean) }); settings.reload(); S.toast('המשימות הקבועות נשמרו') } catch (e) { S.fail(e) }
  }

  return (
    <section className="panel tracks" aria-labelledby="tracks-h">
      <div className="tracks-head">
        <h4 id="tracks-h">פריטים{tracks.length > 0 && <small className="mute"> {tracks.length}</small>}</h4>
        {allTasks.length > 0 && <div className="tracks-prog" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
          aria-label={`התקדמות הפרויקט: ${tasksDone} מתוך ${allTasks.length} משימות`}>
          <span><b className="num">{pct}%</b> <span className="mute">· {tasksDone}/{allTasks.length} משימות · {done}/{tracks.length} פריטים הושלמו</span></span>
          <div className="progress"><i style={{ width: `${pct}%` }} /></div>
        </div>}
      </div>

      {/* משימות קבועות: כל פריט חדש מקבל אותן. ומשימה חדשה לכל הפריטים שכבר קיימים */}
      <div className="tasks-defaults">
        {defaultsEdit != null
          ? <input className="input" autoFocus value={defaultsEdit} aria-label="משימות קבועות לכל פריט חדש, מופרדות בפסיק"
              onChange={e => setDefaultsEdit(e.target.value)} onBlur={e => saveDefaults(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.stopPropagation(); setDefaultsEdit(null) } }} />
          : <span className="mute">כל פריט חדש מקבל: {defaults.length ? defaults.join(' · ') : 'בלי משימות'}
              <button type="button" className="linkbtn" onClick={() => setDefaultsEdit(defaults.join(', '))}>שינוי</button></span>}
        {tracks.length > 0 && (allTask != null
          ? <input className="input small" autoFocus value={allTask} placeholder="למשל: מיקס" aria-label="משימה חדשה לכל הפריטים"
              onChange={e => setAllTask(e.target.value)} onBlur={e => addTaskAll(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.stopPropagation(); setAllTask(null) } }} />
          : <button type="button" className="btn small ghost" onClick={() => setAllTask('')}>+ משימה לכל הפריטים</button>)}
      </div>

      {/* הוספה מהירה: Enter מוסיף ומשאיר את הסמן להוספת הבאה. הדבקה של כמה שורות = כמה רצועות */}
      <div className="track-add">
        <input ref={titleRef} className="input" value={title} placeholder="פריט חדש: שיר, פרק... (אפשר להדביק רשימה)" aria-label="שם פריט חדש"
          onChange={e => setTitle(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add([title]) } }}
          onPaste={e => { const t = e.clipboardData.getData('text'); if (/\r?\n/.test(t.trim())) { e.preventDefault(); add(t.split(/\r?\n/)) } }} />
        {artist
          ? <span className="achip"><span className="achip-main static"><span className="ava-i" aria-hidden="true">{initials(artist.name)}</span>{artist.name}</span>
              <button type="button" className="achip-x" aria-label="בלי אמן" onClick={() => setArtist(null)}>×</button></span>
          : <div className="track-add-artist"><ContactPicker onPick={c => { setArtist(c); titleRef.current?.focus() }} placeholder="אמן (לא חובה)" ariaLabel="אמן לפריטים החדשים" /></div>}
        <button className="btn primary small" type="button" disabled={!title.trim() || busy} onClick={() => add([title])}>+ הוספה</button>
      </div>

      {tracks.length === 0 ? <div className="empty">אין עדיין פריטים. מוסיפים פריט לכל שיר או פרק, ולכל אחד את האמן שמקליט אותו. לכל פריט יש משימות (למשל הקלטה ועריכה), ומסמנים וי כשמשימה בוצעה.</div>
        : <ol className="track-list">
          {tracks.map((t, i) => (
            <li key={t.id} className={`track ${itemDone(t) ? 'is-done' : ''}`}>
              <span className="track-n num">{i + 1}</span>
              <div className="track-main">
                {editing === t.id
                  ? <input className="input" autoFocus defaultValue={t.title} aria-label="שם הפריט"
                      onBlur={e => { const v = e.target.value.trim(); setEditing(null); if (v && v !== t.title) call(() => api.patch(`/tracks/${t.id}`, { title: v })) }}
                      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.stopPropagation(); setEditing(null) } }} />
                  : <button type="button" className="track-title" onClick={() => setEditing(t.id)} title="לחיצה לשינוי השם">{t.title}</button>}
                <div className="track-artists">
                  {t.artists.map(a => <ArtistChip key={a.id} a={a} onEdit={() => setContact(a)}
                    onRemove={() => call(() => api.del(`/tracks/${t.id}/contacts/${a.id}`))} />)}
                  {addingTo === t.id
                    ? <div className="track-add-artist"><ContactPicker autoFocus skip={t.artists.map(a => a.id)} ariaLabel={`אמן לפריט ${t.title}`}
                        onPick={c => { setAddingTo(null); call(() => api.post(`/tracks/${t.id}/contacts`, { contact_id: c.id })) }} /></div>
                    : <button type="button" className="chip add small" onClick={() => setAddingTo(t.id)}>{t.artists.length ? '+ עוד אמן' : '+ אמן'}</button>}
                </div>
                <div className="track-tasks" role="group" aria-label={`משימות של ${t.title}`}>
                  {(t.tasks ?? []).map(k => (
                    <span key={k.id} className={`ttask ${isDone(k) ? 'on' : ''}`}>
                      <label><input type="checkbox" checked={isDone(k)} onChange={() => toggle(k)} /><span>{k.title}</span></label>
                      <button type="button" className="ttask-x" aria-label={`הסרת המשימה ${k.title}`}
                        onClick={() => { if (confirm(`להסיר את המשימה "${k.title}" מהפריט?`)) call(() => api.del(`/tracks/tasks/${k.id}`)) }}>×</button>
                    </span>
                  ))}
                  {taskFor === t.id
                    ? <input className="input small ttask-in" autoFocus placeholder="משימה" aria-label={`משימה חדשה ל${t.title}`}
                        onBlur={e => addTask(t, e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.stopPropagation(); setTaskFor(null) } }} />
                    : <button type="button" className="chip add small" onClick={() => setTaskFor(t.id)}>+ משימה</button>}
                </div>
              </div>
              <div className={`track-prog ${itemDone(t) ? 'ok' : ''}`} title="משימות שבוצעו">
                {t.tasks?.length ? <>{itemDone(t) ? '✓ הושלם' : `${t.tasks.filter(isDone).length}/${t.tasks.length}`}</> : <span className="mute">—</span>}
              </div>
              <div className="track-hours mute num">{t.rec_seconds || t.edit_seconds ? <>הקלטה {hours(t.rec_seconds)}<br />עריכה {hours(t.edit_seconds)}</> : '—'}</div>
              <div className="track-appt">
                {t.next_appt ? <span className="pill gold" title="התור הבא של הפריט">{when(t.next_appt)}</span>
                  : <button className="btn small" type="button" onClick={() => onBook(t)}>קביעת תור</button>}
              </div>
              <button type="button" className="icon-btn" aria-label={`עוד פעולות לפריט ${t.title}`} aria-haspopup="menu" onClick={e => setMenu({ el: e.currentTarget, t, kind: 'more' })}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
              </button>
            </li>
          ))}
        </ol>}

      {menu?.kind === 'more' && <ActionMenu anchor={menu.el} onClose={() => setMenu(null)} items={[
        ['קביעת תור לפריט', () => onBook(menu.t)],
        ['שינוי שם', () => setEditing(menu.t.id)],
        ...(i2(tracks, menu.t) > 0 ? [['הזזה למעלה', () => move(menu.t, -1)] as [string, () => void]] : []),
        ...(i2(tracks, menu.t) < tracks.length - 1 ? [['הזזה למטה', () => move(menu.t, 1)] as [string, () => void]] : []),
        ['מחיקת הפריט', () => { if (confirm(`למחוק את הפריט "${menu.t.title}"? הסשנים והתורים שלו יישארו, בלי פריט.`)) call(() => api.del(`/tracks/${menu.t.id}`), 'הפריט נמחק') }],
      ]} />}
      {contact && <ContactForm contact={contact} onClose={() => setContact(null)} />}
    </section>
  )

  function move(t: Track, d: number) {
    const ids = tracks.map(x => x.id); const i = ids.indexOf(t.id); const j = i + d
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    call(() => api.post('/tracks/order', { project_id: projectId, ids }))
  }
}
const i2 = (list: Track[], t: Track) => list.findIndex(x => x.id === t.id)

/** כל האנשים של הפרויקט: מי שהוצמד (מפיק, מנהל) וכל אמני הרצועות */
export function PeoplePanel({ projectId, people }: { projectId: string; people: ProjectContact[] }) {
  const S = useStore()
  const [adding, setAdding] = useState(false)
  const [edit, setEdit] = useState<ProjectContact | null>(null)
  const call = async (fn: () => Promise<unknown>, msg?: string) => { try { await fn(); S.bump(); if (msg) S.toast(msg) } catch (e) { S.fail(e) } }
  return (
    <section className="panel people" aria-labelledby="people-h">
      <div className="tracks-head">
        <h4 id="people-h">אנשי קשר בפרויקט{people.length > 0 && <small className="mute"> {people.length}</small>}</h4>
        {!adding && <button className="btn small" type="button" onClick={() => setAdding(true)}>+ איש קשר</button>}
      </div>
      {adding && <div className="track-add-artist" style={{ marginBottom: 10 }}>
        <ContactPicker autoFocus skip={people.filter(p => p.pinned).map(p => p.id)} placeholder="הקלידו שם: מפיק, מנהל, נגן…" ariaLabel="איש קשר לפרויקט"
          onPick={c => { setAdding(false); call(() => api.post(`/projects/${projectId}/contacts`, { contact_id: c.id }), `${c.name} נוסף/ה לפרויקט`) }} />
      </div>}
      {people.length === 0 ? <div className="empty">אמנים שמוסיפים לפריטים מופיעים כאן לבד. אפשר להוסיף גם מפיק, מנהל או כל מי שצריך להיות בקשר.</div>
        : <ul className="people-list">
          {people.map(p => <li key={p.id}>
            <button type="button" className="people-name" onClick={() => setEdit(p)}>
              <span className="ava-i" aria-hidden="true">{initials(p.name)}</span>
              <span><b>{p.name}</b><small className="mute">{[p.project_role ?? p.role, p.tracks].filter(Boolean).join(' · ') || 'בלי תפקיד'}</small></span>
            </button>
            <span className="people-acts">
              {p.phone && <a className="icon-btn" href={waLink(p.phone)} target="_blank" rel="noopener noreferrer" aria-label={`וואטסאפ ל${p.name}`} title={p.phone}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21l1.7-5A8.5 8.5 0 1 1 8 19.3z" /><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 1a4 4 0 0 1-2-2l1-1-1-2z" /></svg></a>}
              {p.email ? <a className="icon-btn" href={`mailto:${p.email}`} aria-label={`מייל ל${p.name}`} title={p.email}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg></a>
                : <button className="btn small ghost" type="button" onClick={() => setEdit(p)}>+ מייל</button>}
              {!!p.pinned && <button className="btn small ghost" type="button" aria-label={`הסרת ${p.name} מהפרויקט`}
                onClick={() => call(() => api.del(`/projects/${projectId}/contacts/${p.id}`))}>הסרה</button>}
            </span>
          </li>)}
        </ul>}
      {edit && <ContactForm contact={edit} onClose={() => setEdit(null)} />}
    </section>
  )
}
