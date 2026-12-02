// נקודת הכניסה של ה-Worker. כל מה שמתחת ל-/api (חוץ מ-/api/auth) דורש כניסה עם סיסמה,
// וכל השאר (האתר עצמו) מוגש מקבצים סטטיים על ידי Cloudflare.
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from './env'
import { requireLogin, authRoutes } from './lib/auth'
import { clients, projects } from './routes/clients'
import { clock, time } from './routes/clock'
import { charges, payments, expenses } from './routes/money'
import { appointments, reminders } from './routes/calendar'
import { settings } from './routes/settings'
import { overview } from './routes/overview'
import { demo } from './routes/demo'
import { email } from './routes/email'
import { products } from './routes/products'
import { notes } from './routes/notes'
import { clientTypes } from './routes/clientTypes'
import { contacts, tracks, projectPeople } from './routes/tracks'
import { documents, syncRecent } from './routes/documents'
import { sumitRoutes } from './routes/sumit'
import { finance, draws } from './routes/finance'
import { projectProducts, projectBilling } from './routes/projectBilling'
import { runReminders } from './lib/apptmail'
import type { Env } from './env'

const app = new Hono<AppEnv>().basePath('/api')

app.use('*', requireLogin)
// הנתונים פרטיים: לא שומרים אותם בשום מטמון בדרך
app.use('*', async (c, next) => { await next(); if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store') })

app.get('/health', c => c.json({ ok: true }))
app.route('/auth', authRoutes)
app.route('/clients', clients)
app.route('/projects', projects)
app.route('/clock', clock)
app.route('/time', time)
app.route('/charges', charges)
app.route('/payments', payments)
app.route('/expenses', expenses)
app.route('/appointments', appointments)
app.route('/reminders', reminders)
app.route('/settings', settings)
app.route('/demo', demo)
app.route('/email', email)
app.route('/products', products)
app.route('/notes', notes)
app.route('/client-types', clientTypes)
app.route('/contacts', contacts)
app.route('/tracks', tracks)
app.route('/projects', projectPeople)
app.route('/documents', documents)
app.route('/sumit', sumitRoutes)
app.route('/finance', finance)
app.route('/draws', draws)
app.route('/projects', projectBilling)
app.route('/project-products', projectProducts)
app.route('/', overview)

app.notFound(c => c.json({ error: 'לא נמצא' }, 404))
app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
  console.error(err)
  return c.json({ error: 'משהו השתבש בשרת. נסו שוב' }, 500)
})

export default {
  fetch: app.fetch,
  // כל רבע שעה: תזכורות לתורים שמתקרבים (אם הופעל בהגדרות)
  async scheduled(e: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runReminders(env).then(r => console.log('reminders', r)))
    // סנכרון מסאמיט פעם ביום, בהרצה של 19:00 שעון ישראל (גם בשעון קיץ וגם בחורף)
    if (israelHourMinute(e.scheduledTime) === '19:00')
      ctx.waitUntil(syncRecent(env).then(r => console.log('sumit sync', r)).catch(err => console.error('sumit sync', err)))
  },
} satisfies ExportedHandler<Env>

/** "HH:MM" בשעון ישראל, מעוגל לרבע שעה (ההרצה המתוזמנת יכולה לאחר בכמה שניות) */
function israelHourMinute(ms: number) {
  const t = new Date(Math.floor(ms / 900_000) * 900_000)
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t)
}
