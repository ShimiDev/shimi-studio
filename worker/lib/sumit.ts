// חיבור ל-API של סאמיט. כל קריאה היא POST עם JSON, והמפתחות נשלחים בגוף הבקשה.
// המפתחות שמורים כ-Secrets ב-Cloudflare ולא מגיעים לדפדפן.
import { HTTPException } from 'hono/http-exception'
import type { Env } from '../env'

const BASE_URL = 'https://api.sumit.co.il'
/** כתובת ה-API. SUMIT_BASE רק לבדיקות מקומיות מול שרת מדומה */
const base = (env: Env) => env.SUMIT_BASE || BASE_URL

/** סוגי מסמכים בסאמיט (Accounting_Typed_DocumentType) */
export const SUMIT_TYPE = {
  invoice: 0, invoice_receipt: 1, receipt: 2, proforma: 3, credit_invoice: 5, credit_invoice_receipt: 6,
  credit_receipt: 7, quote: 12, payment_request: 13,
} as const
/** מסמכי הכנסה: נספרים כהכנסה. זיכויים יורדים מההכנסה */
export const INCOME_TYPES = [SUMIT_TYPE.receipt, SUMIT_TYPE.invoice_receipt]
export const CREDIT_TYPES = [SUMIT_TYPE.credit_receipt, SUMIT_TYPE.credit_invoice_receipt]
/** כל הסוגים שמסונכרנים אצלנו (בלי מסמכי הוצאה) */
export const SYNC_TYPES = [0, 1, 2, 3, 5, 6, 7, 12, 13]

/** סוג המסמך בעברית */
export const TYPE_LABEL: Record<number, string> = {
  0: 'חשבונית מס', 1: 'חשבונית מס קבלה', 2: 'קבלה', 3: 'חשבון עסקה', 5: 'חשבונית זיכוי', 6: 'חשבונית מס קבלה זיכוי',
  7: 'קבלת זיכוי', 12: 'הצעת מחיר', 13: 'דרישת תשלום',
}

/** אמצעי תשלום במערכת → פרטי תשלום בסאמיט (Accounting_Typed_DocumentPayment) */
export function sumitPayment(method: string, amountAgorot: number, date: string) {
  const Amount = amountAgorot / 100
  switch (method) {
    case 'cash': return { Amount, Type: 2, Details_Cash: {} }
    case 'transfer': return { Amount, Type: 3, Details_BankTransfer: { DueDate: date } }
    case 'check': return { Amount, Type: 4, Details_Cheque: { DueDate: date } }
    case 'credit': return { Amount, Type: 5, Details_CreditCard: { Payments: 1 } }
    case 'bit': return { Amount, Type: 6, Details_Digital: { Type: 'ביט', Description: 'ביט' } }
    default: return { Amount, Type: 8, Details_Other: { Type: 'אחר', Description: 'אחר', DueDate: date } }
  }
}

export function sumitConfigured(env: Env) {
  return !!(env.SUMIT_API_KEY && env.SUMIT_COMPANY_ID)
}

interface SumitResponse<T> { Status: number; UserErrorMessage: string | null; TechnicalErrorDetails: string | null; Data: T }

/** קריאה לסאמיט. שגיאה מסאמיט חוזרת למשתמש כהודעה בעברית */
export async function sumit<T>(env: Env, path: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!sumitConfigured(env)) throw new HTTPException(409, { message: 'סאמיט עוד לא מחובר: חסרים המפתחות SUMIT_API_KEY ו-SUMIT_COMPANY_ID' })
  let res: Response
  try {
    res = await fetch(base(env) + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Language': 'he' },
      body: JSON.stringify({ ...payload, Credentials: { CompanyID: Number(env.SUMIT_COMPANY_ID), APIKey: env.SUMIT_API_KEY } }),
    })
  } catch {
    throw new HTTPException(409, { message: 'אין חיבור לסאמיט כרגע. נסו שוב בעוד רגע' })
  }
  const json = await res.json().catch(() => null) as SumitResponse<T> | null
  if (!json) throw new HTTPException(409, { message: `סאמיט החזיר תשובה לא צפויה (${res.status})` })
  if (json.Status !== 0) {
    console.error('sumit', path, json.Status, json.TechnicalErrorDetails)
    throw new HTTPException(409, { message: `סאמיט: ${json.UserErrorMessage || 'הפעולה נכשלה'}` })
  }
  return json.Data
}

/** PDF של מסמך, כפי שהוא (בינארי) */
export async function sumitPdf(env: Env, documentId: number): Promise<Response> {
  if (!sumitConfigured(env)) throw new HTTPException(409, { message: 'סאמיט עוד לא מחובר' })
  const res = await fetch(base(env) + '/accounting/documents/getpdf/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Language': 'he' },
    body: JSON.stringify({ DocumentID: documentId, Original: false, Credentials: { CompanyID: Number(env.SUMIT_COMPANY_ID), APIKey: env.SUMIT_API_KEY } }),
  })
  const type = res.headers.get('Content-Type') ?? ''
  if (!res.ok || !type.includes('pdf')) {
    const j = await res.json().catch(() => null) as SumitResponse<unknown> | null
    throw new HTTPException(409, { message: `סאמיט: ${j?.UserErrorMessage || 'לא הצלחנו להביא את המסמך'}` })
  }
  return res
}

/** "2026-12-01T00:00:00" → "2026-12-01" */
export const ymd = (s: string | null | undefined) => (s ? s.slice(0, 10) : null)
/** שקלים (מספר עשרוני) → אגורות */
export const agorot = (n: number | null | undefined) => Math.round((n ?? 0) * 100)
