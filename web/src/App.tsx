import { useEffect, useState } from 'react'
import { useStore, type Route } from './store'
import { api } from './api'
import { ClientsPage } from './pages/Clients'
import { ControlRoom } from './pages/ControlRoom'
import { ClientPage } from './pages/ClientPage'
import { ProjectPage } from './pages/ProjectPage'
import { CalendarPage } from './pages/Calendar'
import { MoneyPage } from './pages/Money'
import { SettingsPage } from './pages/Settings'
import { MiniPlayer } from './components/MiniPlayer'
import { ThemeToggle } from './components/ThemeToggle'
import { AutoUpdate } from './components/AutoUpdate'
import { SessionDoneCard, BillingHost } from './components/BillFlow'
import { logout } from './Login'
import { dayLong, time } from './format'
import { workKind } from '../../shared/types'

const TABS: { page: Route['page']; label: string }[] = [
  { page: 'clients', label: 'לקוחות' },
  { page: 'control', label: 'אולפן' },
  { page: 'calendar', label: 'יומן' },
  { page: 'money', label: 'ניהול כספים' },
  { page: 'settings', label: 'הגדרות' },
]

function Now() {
  const [d, setD] = useState(new Date())
  useEffect(() => { const i = setInterval(() => setD(new Date()), 30000); return () => clearInterval(i) }, [])
  return <span className="today">{dayLong(d)} · <span className="num">{time(d.toISOString())}</span></span>
}

/** "לרוקן את האולפן": מופיע למעלה בכל עמוד כשיש מישהו באולפן */
function EmptyStudio() {
  const { inRoom, emptyStudio, clock } = useStore()
  const [room, setRoom] = useState<{ client_id: string | null; name: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  // השם של מי שבאולפן. מיד אחרי כניסה השרת אולי עוד לא עודכן, אז מנסים שוב
  useEffect(() => {
    if (!inRoom) return
    let live = true, tries = 0
    const load = () => api.get<{ client_id: string | null; name: string | null }>('/clock/room').then(r => {
      if (!live) return
      if (r.client_id === inRoom) setRoom(r); else if (++tries < 4) setTimeout(load, 700)
    }).catch(() => {})
    load()
    return () => { live = false }
  }, [inRoom])
  if (!inRoom) return null
  const name = room?.client_id === inRoom ? room.name : null
  const stops = clock && clock.client_id === inRoom
  return (
    <button className="btn small empty-studio" type="button" disabled={busy}
      title={`${name ?? 'הלקוח'} יוצא מהאולפן${stops ? ' והשעון שרץ לו נעצר ונשמר' : ''}, ואפשר להכניס לקוח אחר`}
      onClick={async () => { setBusy(true); try { await emptyStudio() } finally { setBusy(false) } }}>
      {busy ? 'מרוקנים…' : <>לרוקן את האולפן{name && <small> · {name}</small>}</>}
    </button>
  )
}

export function App() {
  const { route, go, clock, isRec, isSolo, revealed } = useStore()
  const work = !!clock && clock.kind !== 'recording'
  const cls = ['app', isRec && 'rec', isSolo && 'solo', isRec && revealed && 'reveal-on', work && 'work'].filter(Boolean).join(' ')
  return (
    <div className={cls} data-page={route.page} style={work ? { ['--wc' as string]: workKind(clock!.kind).color } : undefined}>
      <header className="topbar">
        <a className="brand" href="#/clients" aria-label="Shimon Leibowitz Studio">
          <img src="/logo.png" alt="" width={38} height={38} />
          <span><b>האולפן של שימי</b><small>SHIMON LEIBOWITZ STUDIO</small></span>
        </a>
        <nav className="tabs" aria-label="ניווט ראשי">
          {TABS.map(t => (
            <button key={t.page} className="tab" type="button" aria-current={route.page === t.page || ((route.page === 'client' || route.page === 'project') && t.page === 'clients') ? 'page' : undefined}
              onClick={() => go(t.page === 'control' ? { page: 'control', clientId: route.page === 'control' ? route.clientId : clock?.client_id ?? undefined } : { page: t.page } as Route)}>
              {t.label}
            </button>
          ))}
        </nav>
        <span className="spacer" />
        <EmptyStudio />
        <Now />
        <ThemeToggle />
        <button className="btn small logout-btn" type="button" onClick={logout} title="יציאה מהמערכת">יציאה</button>
      </header>
      <main>
        {route.page === 'clients' && <ClientsPage />}
        {route.page === 'client' && <ClientPage key={route.clientId} clientId={route.clientId} />}
        {route.page === 'project' && <ProjectPage key={route.projectId} projectId={route.projectId} />}
        {route.page === 'control' && <ControlRoom clientId={route.clientId} />}
        {route.page === 'calendar' && <CalendarPage />}
        {route.page === 'money' && <MoneyPage />}
        {route.page === 'settings' && <SettingsPage />}
      </main>
      <MiniPlayer />
      <SessionDoneCard />
      <BillingHost />
      <AutoUpdate />
      <div className="door" id="door"><span>האולפן</span></div>
      <div className="flash" id="flash" />
    </div>
  )
}
