// מסך הלקוחות: רשת כרטיסים. לחיצה על כרטיס פותחת את כרטיס הלקוח, ו"לחדר" מוציא את הדמות לחדר ההקלטה.
import { useEffect, useMemo, useState } from 'react'
import { useStore, useData } from '../store'
import { avatar, walkOut, walkBack, useLogoVersion } from '../three/overlay'
import { LogoBadge } from '../components/LogoBadge'
import { money, hours, when, avaBg, activeProjects } from '../format'
import { ClientForm } from '../components/Forms'
import { WorkMenu } from '../components/WorkMenu'
import { CLIENT_KINDS, workKind, type ClientSummary } from '../../../shared/types'

type Filter = 'all' | 'today' | 'due' | 'new' | 'archived'
const NEW_DAYS = 21

export function ClientsPage() {
  const { go, toast, clock, startClock, stopClock, inRoom, returning, doneReturning } = useStore()
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [menu, setMenu] = useState<{ el: HTMLElement; c: ClientSummary } | null>(null)
  const [leaving, setLeaving] = useState<string | null>(null)
  const { data, loading } = useData<ClientSummary[]>(filter === 'archived' ? '/clients?archived=1' : '/clients')
  useLogoVersion()

  const isNew = (c: ClientSummary) => Date.now() - Date.parse(c.created_at) < NEW_DAYS * 864e5 && !c.last_session
  const term = q.trim()
  const list = useMemo(() => (data ?? []).filter(c => {
    const q = term
    if (q && !c.name.includes(q) && !(c.project_titles ?? '').includes(q) && !(c.phone ?? '').includes(q)) return false
    if (filter === 'today') return !!c.today
    if (filter === 'due') return c.balance > 0
    if (filter === 'new') return isNew(c)
    return true
  }), [data, term, filter])

  // סוף סשן: הדמות חוזרת מהדלת אל הכרטיס שלה
  const [back, setBack] = useState<string | null>(null)
  useEffect(() => {
    if (!returning || !data) return
    const c = data.find(x => x.id === returning)
    const card = document.querySelector<HTMLElement>(`[data-client="${returning}"]`)
    doneReturning()
    if (!c || !card) return
    setBack(c.id)
    card.scrollIntoView({ block: 'nearest' })
    requestAnimationFrame(() => walkBack(card.querySelector<HTMLElement>('.ava')!, c, () => setBack(null), card))
  }, [returning, data, doneReturning])

  const roomName = inRoom ? data?.find(x => x.id === inRoom)?.name ?? (clock?.client_id === inRoom ? clock.client_name : null) : null
  const enter = (c: ClientSummary, card: HTMLElement) => {
    if (leaving) return
    if (inRoom && inRoom !== c.id) return
    // כבר בחדר? פשוט עוברים לשם, בלי ההליכה
    if (inRoom === c.id) { go({ page: 'control', clientId: c.id }); return }
    setLeaving(c.id)
    const ava = card.querySelector<HTMLElement>('.ava')!
    card.classList.add('lifted')
    walkOut(ava, c, () => { setLeaving(null); go({ page: 'control', clientId: c.id }) }, card)
  }

  return (
    <>
      <div className="ctools">
        <input className="search" type="search" placeholder="חיפוש לפי שם, פרויקט או טלפון" aria-label="חיפוש לקוח" value={q} onChange={e => setQ(e.target.value)} />
        <div className="seg" role="group" aria-label="סינון">
          {([['all', 'כולם'], ['today', 'מגיעים היום'], ['due', 'חוב פתוח'], ['new', 'חדשים'], ['archived', 'ארכיון']] as const).map(([k, l]) =>
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>)}
        </div>
        <span className="spacer" />
        <button className="btn primary" type="button" onClick={() => setAdding(true)}>+ לקוח חדש</button>
      </div>

      <div className={`cgrid-cards${leaving ? ' leaving' : ''}`}>
        {list.map(c => {
          const working = clock && clock.kind !== 'recording' && clock.client_id === c.id
          const wk = working ? workKind(clock!.kind) : null
          const img = avatar(c)
          return (
            <div key={c.id} data-client={c.id} className={`card${working ? ' working' : ''}${back === c.id ? ' lifted' : ''}`} style={{ ['--ca' as string]: c.color_a, ['--cb' as string]: c.color_b, ...(wk ? { ['--wc' as string]: wk.color } : {}) }}
              role="button" tabIndex={0} aria-label={`כרטיס הלקוח של ${c.name}`}
              onClick={e => !(e.target as HTMLElement).closest('.quick, .go') && go({ page: 'client', clientId: c.id })}
              onKeyDown={e => e.key === 'Enter' && e.target === e.currentTarget && go({ page: 'client', clientId: c.id })}>
              <div className={`ava${inRoom === c.id ? ' empty' : ''}`} style={{ background: avaBg(c) }}
                title={inRoom === c.id ? `${c.name} באולפן עכשיו` : undefined}>
                {inRoom === c.id ? <span className="ava-out">באולפן</span> : img && <img src={img} alt="" />}
                <div className="eq"><span /><span /><span /><span /></div>
              </div>
              <div>
                <div className="card-top">
                  <LogoBadge c={c} />
                  <h3>{c.name}</h3>
                  {inRoom && inRoom !== c.id
                  ? <button className="go busy" type="button" aria-disabled="true" title={`${roomName ?? 'לקוח אחר'} באולפן עכשיו. כדי להכניס את ${c.name}, קודם מרוקנים את האולפן`}
                      onClick={e => { e.stopPropagation(); toast(`${roomName ?? 'לקוח אחר'} באולפן עכשיו. קודם לוחצים "לרוקן את האולפן" למעלה`, true) }}>תפוס</button>
                  : <button className="go" type="button" aria-label={`כניסה לאולפן עם ${c.name}`}
                      onClick={e => { e.stopPropagation(); enter(c, e.currentTarget.closest('.card') as HTMLElement) }}>לאולפן ←</button>}
                </div>
                <div className="sub">{[(c.type_label ?? CLIENT_KINDS[c.kind]), activeProjects(c.active_projects)].filter(Boolean).join(' · ')}</div>
                <div className="sub">תור הבא: {when(c.next_appt)}</div>
              </div>
              <div className="meta">
                {c.balance > 0 ? <span className="pill due">{money(c.balance)} פתוח</span>
                  : c.balance < 0 ? <span className="pill ok">זכות {money(-c.balance)}</span>
                  : <span className="pill ok">אין חוב</span>}
                <span className="pill">{hours(c.seconds)}</span>
                {isNew(c) && <span className="pill new">חדש</span>}
                <button className="quick" type="button"
                  onClick={e => { e.stopPropagation(); if (working) stopClock(); else setMenu({ el: e.currentTarget, c }) }}>
                  {working ? `${wk!.label} · רץ` : '⏱ שעון עבודה'}
                </button>
              </div>
            </div>
          )
        })}
      </div>
      {!loading && data && !list.length && (
        <div className="empty">
          {data.length ? 'אין לקוחות שמתאימים לחיפוש.' : filter === 'archived' ? 'הארכיון ריק.' : <>עוד אין לקוחות. <button className="btn small" type="button" onClick={() => setAdding(true)}>הוספת הלקוח הראשון</button></>}
        </div>
      )}

      {menu && <WorkMenu anchor={menu.el} title={`שעון עבודה ל${menu.c.name}`} onClose={() => setMenu(null)}
        onPick={k => startClock(k, menu.c.id)} />}
      {adding && <ClientForm onClose={() => setAdding(false)} />}
    </>
  )
}
