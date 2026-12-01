export interface Env {
  DB: D1Database
  ASSETS: Fetcher
  /** Cloudflare Access: משמש רק כדי לאשר את הגדרת הסיסמה הראשונה בזמן ש-Access עדיין פעיל */
  ACCESS_TEAM_DOMAIN?: string
  ACCESS_AUD?: string
  /** רשות (Secret): קוד חד־פעמי להגדרת סיסמה ראשונה כש-Access כבר כבוי, למשל אחרי איפוס */
  SETUP_CODE?: string
  /** רק ב-.dev.vars המקומי. אף פעם לא מוגדר בפרודקשן */
  DEV_BYPASS_AUTH?: string
  /** שליחת מייל דרך תיבת הדואר של שימי. מוגדרים כ-Secrets בלוח של Cloudflare */
  SMTP_HOST?: string
  SMTP_PORT?: string
  SMTP_USER?: string
  SMTP_PASS?: string
  /** כתובת השולח, אם שונה משם המשתמש */
  SMTP_FROM?: string
  /** off = בלי הצפנה. רק לבדיקות מקומיות */
  SMTP_TLS?: string
  /** סאמיט (הנהלת חשבונות). Secrets בלוח של Cloudflare */
  SUMIT_API_KEY?: string
  SUMIT_COMPANY_ID?: string
  /** רק ב-.dev.vars: שרת סאמיט מדומה לבדיקות */
  SUMIT_BASE?: string
}
export type AppEnv = { Bindings: Env }
