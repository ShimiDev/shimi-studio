// כניסה למערכת: שם משתמש וסיסמה, ועוגיית חיבור מאובטחת.
// הסיסמה נשמרת כגיבוב PBKDF2 (WebCrypto) עם מלח אקראי. החיבור הוא אסימון אקראי
// בעוגייה HttpOnly + Secure + SameSite=Strict, ובמסד נשמר רק הגיבוב שלו.
import { Hono, type MiddlewareHandler, type Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import type { AppEnv } from '../env'
import { first, run, nowIso } from './db'
import { body, str } from './validate'

const COOKIE = '__Host-shimi_session'
const SESSION_DAYS = 30
// מגבלת Cloudflare Workers ל-PBKDF2 היא 100,000 סבבים
const ITERATIONS = 100_000
// הגבלת קצב: עד 5 ניסיונות שגויים מאותה כתובת ב-15 דקות, ועד 50 בסך הכל בשעה
const IP_LIMIT = 5, IP_WINDOW = 15 * 60_000
const GLOBAL_LIMIT = 50, GLOBAL_WINDOW = 60 * 60_000

const enc = new TextEncoder()
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)))
const unb64 = (s: string) => Uint8Array.from(atob(s), ch => ch.charCodeAt(0))

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256)
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return `pbkdf2-sha256$${ITERATIONS}$${b64(salt)}$${b64(await pbkdf2(password, salt, ITERATIONS))}`
}

/** השוואה בזמן קבוע, כדי שזמן התגובה לא ירמוז כמה תווים נכונים */
function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]
  return d === 0
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, it, salt, hash] = stored.split('$')
  if (alg !== 'pbkdf2-sha256' || !it || !salt || !hash) return false
  const got = new Uint8Array(await pbkdf2(password, unb64(salt), Number(it)))
  return sameBytes(got, unb64(hash))
}

async function sha256(s: string) { return b64(await crypto.subtle.digest('SHA-256', enc.encode(s))) }

function randomToken() {
  return b64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const clientIp = (c: Context<AppEnv>) => c.req.header('CF-Connecting-IP') ?? 'unknown'

function isDevBypass(c: Context<AppEnv>) {
  const host = new URL(c.req.url).hostname
  return c.env.DEV_BYPASS_AUTH === 'true' && (host === 'localhost' || host === '127.0.0.1')
}

async function currentUser(c: Context<AppEnv>): Promise<string | null> {
  const token = getCookie(c, COOKIE)
  if (!token || token.length > 100) return null
  const row = await first<{ username: string }>(c.env.DB,
    `SELECT username FROM auth_sessions WHERE token_hash = ? AND expires_at > ?`, await sha256(token), nowIso())
  return row?.username ?? null
}

async function startSession(c: Context<AppEnv>, username: string) {
  const token = randomToken()
  const exp = new Date(Date.now() + SESSION_DAYS * 86_400_000)
  await run(c.env.DB, `INSERT INTO auth_sessions (token_hash, username, created_at, expires_at) VALUES (?, ?, ?, ?)`,
    await sha256(token), username, nowIso(), exp.toISOString())
  // ניקוי חיבורים שפגו
  await run(c.env.DB, `DELETE FROM auth_sessions WHERE expires_at <= ?`, nowIso())
  setCookie(c, COOKIE, token, { httpOnly: true, secure: true, sameSite: 'Strict', path: '/', expires: exp })
}

const hasUser = async (db: D1Database) => !!(await first(db, `SELECT 1 AS x FROM auth_users LIMIT 1`))

/**
 * יצירת המשתמש הראשון מותרת רק כשעוד אין משתמש, וגם רק אם הבקשה עברה דרך Cloudflare Access
 * (כלומר עדיין מוגן), או עם קוד הקמה שהוגדר כ-Secret בשם SETUP_CODE. כך אף זר לא יכול
 * "לתפוס" את המערכת בחלון שבין העלייה לבין הגדרת הסיסמה.
 */
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null
async function passedAccess(c: Context<AppEnv>): Promise<boolean> {
  const team = c.env.ACCESS_TEAM_DOMAIN
  const token = c.req.header('Cf-Access-Jwt-Assertion')
  if (!team || !token) return false
  jwks ??= createRemoteJWKSet(new URL(`https://${team}/cdn-cgi/access/certs`))
  const aud = c.env.ACCESS_AUD
  try {
    await jwtVerify(token, jwks, { issuer: `https://${team}`, ...(aud ? { audience: aud.split(',').map(a => a.trim()) } : {}) })
    return true
  } catch { return false }
}

async function canSetup(c: Context<AppEnv>, code?: string | null) {
  if (await hasUser(c.env.DB)) return false
  if (isDevBypass(c)) return true
  if (code && c.env.SETUP_CODE && code.length === c.env.SETUP_CODE.length && sameBytes(enc.encode(code), enc.encode(c.env.SETUP_CODE))) return true
  return passedAccess(c)
}

function checkNewCredentials(b: Record<string, unknown>) {
  const username = str(b, 'username', { required: true, max: 40 })!.trim()
  const password = typeof b.password === 'string' ? b.password : ''
  if (username.length < 2) return { error: 'שם המשתמש קצר מדי' }
  if (password.length < 8) return { error: 'הסיסמה צריכה להיות באורך 8 תווים לפחות' }
  if (password.length > 200) return { error: 'הסיסמה ארוכה מדי' }
  return { username, password }
}

async function tooManyFailures(db: D1Database, ip: string) {
  const now = Date.now()
  const mine = await first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM auth_failures WHERE ip = ? AND at > ?`, ip, now - IP_WINDOW)
  const all = await first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM auth_failures WHERE at > ?`, now - GLOBAL_WINDOW)
  return (mine?.n ?? 0) >= IP_LIMIT || (all?.n ?? 0) >= GLOBAL_LIMIT
}

export const authRoutes = new Hono<AppEnv>()

authRoutes.get('/status', async c => {
  if (isDevBypass(c)) return c.json({ loggedIn: true, username: 'dev', needsSetup: false, canSetup: false })
  const username = await currentUser(c)
  const needsSetup = !(await hasUser(c.env.DB))
  return c.json({ loggedIn: !!username, username, needsSetup, canSetup: needsSetup && (await canSetup(c)), setupCodeAvailable: !!c.env.SETUP_CODE })
})

authRoutes.post('/setup', async c => {
  const b = await body(c.req.raw)
  if (!(await canSetup(c, typeof b.setupCode === 'string' ? b.setupCode : null)))
    return c.json({ error: 'אי אפשר להגדיר כניסה מכאן. אם כבר הוגדרה סיסמה, היכנסו איתה' }, 403)
  const v = checkNewCredentials(b)
  if ('error' in v) return c.json({ error: v.error }, 400)
  const now = nowIso()
  // INSERT רגיל: אם שתי בקשות מגיעות יחד, רק אחת תצליח
  const r = await c.env.DB.prepare(`INSERT INTO auth_users (username, pass_hash, created_at, updated_at)
    SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM auth_users)`).bind(v.username, await hashPassword(v.password), now, now).run()
  if (!r.meta.changes) return c.json({ error: 'כבר הוגדרה סיסמה' }, 409)
  await startSession(c, v.username)
  return c.json({ ok: true, username: v.username })
})

authRoutes.post('/login', async c => {
  const ip = clientIp(c)
  if (await tooManyFailures(c.env.DB, ip))
    return c.json({ error: 'יותר מדי ניסיונות שגויים. נסו שוב בעוד רבע שעה' }, 429)
  const b = await body(c.req.raw)
  const username = (typeof b.username === 'string' ? b.username : '').trim().slice(0, 40)
  const password = typeof b.password === 'string' ? b.password.slice(0, 200) : ''
  const user = await first<{ username: string; pass_hash: string }>(c.env.DB,
    `SELECT username, pass_hash FROM auth_users WHERE username = ?`, username)
  // גם כשהמשתמש לא קיים מחשבים גיבוב, כדי שזמן התגובה יהיה זהה
  const ok = user ? await verifyPassword(password, user.pass_hash) : (await hashPassword(password), false)
  if (!ok || !user) {
    await run(c.env.DB, `INSERT INTO auth_failures (ip, at) VALUES (?, ?)`, ip, Date.now())
    await run(c.env.DB, `DELETE FROM auth_failures WHERE at < ?`, Date.now() - 24 * 3_600_000)
    return c.json({ error: 'שם משתמש או סיסמה שגויים' }, 401)
  }
  await run(c.env.DB, `DELETE FROM auth_failures WHERE ip = ?`, ip)
  await startSession(c, user.username)
  return c.json({ ok: true, username: user.username })
})

authRoutes.post('/logout', async c => {
  const token = getCookie(c, COOKIE)
  if (token) await run(c.env.DB, `DELETE FROM auth_sessions WHERE token_hash = ?`, await sha256(token))
  deleteCookie(c, COOKIE, { path: '/', secure: true })
  return c.json({ ok: true })
})

/** החלפת סיסמה (ושם משתמש) מתוך ההגדרות. דורשת את הסיסמה הנוכחית, ומנתקת את כל שאר החיבורים */
authRoutes.post('/change', async c => {
  const me = await currentUser(c)
  if (!me) return c.json({ error: 'נדרשת כניסה' }, 401)
  const ip = clientIp(c)
  if (await tooManyFailures(c.env.DB, ip)) return c.json({ error: 'יותר מדי ניסיונות שגויים. נסו שוב בעוד רבע שעה' }, 429)
  const b = await body(c.req.raw)
  const user = await first<{ pass_hash: string }>(c.env.DB, `SELECT pass_hash FROM auth_users WHERE username = ?`, me)
  if (!user || !(await verifyPassword(typeof b.current === 'string' ? b.current : '', user.pass_hash))) {
    await run(c.env.DB, `INSERT INTO auth_failures (ip, at) VALUES (?, ?)`, ip, Date.now())
    return c.json({ error: 'הסיסמה הנוכחית שגויה' }, 400)
  }
  const v = checkNewCredentials({ username: typeof b.username === 'string' && b.username.trim() ? b.username : me, password: b.password })
  if ('error' in v) return c.json({ error: v.error }, 400)
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE auth_users SET username = ?, pass_hash = ?, updated_at = ? WHERE username = ?`).bind(v.username, await hashPassword(v.password), nowIso(), me),
    c.env.DB.prepare(`DELETE FROM auth_sessions`),
  ])
  await startSession(c, v.username)
  return c.json({ ok: true, username: v.username })
})

/** כל שאר ה-API: רק עם עוגיית חיבור תקפה */
export const requireLogin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.path.startsWith('/api/auth/')) return next()
  if (isDevBypass(c)) return next()
  if (!(await currentUser(c))) return c.json({ error: 'נדרשת כניסה', login: true }, 401)
  return next()
}
