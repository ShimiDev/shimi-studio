// טיפוסים משותפים לשרת ולממשק. כסף תמיד באגורות (מספר שלם).

export type ClientKind = 'artist' | 'band' | 'choir' | 'podcast' | 'other'
export type WorkKind = 'recording' | 'mix' | 'master' | 'edit' | 'production'
export type BillingMode = 'hourly' | 'per_song' | 'fixed'
export type PayMethod = 'cash' | 'bit' | 'transfer' | 'credit' | 'check' | 'other'
export type ExpenseCategory = 'equipment' | 'software' | 'rent' | 'utilities' | 'other'

export interface Client {
  id: string
  name: string
  kind: ClientKind
  is_group: 0 | 1
  phone: string | null
  email: string | null
  color_a: string
  color_b: string
  hourly_rate: number | null
  notes: string | null
  created_at: string
  archived_at: string | null
  logo_at: string | null   // מתי הועלה הלוגו. ריק = אין לוגו
  type_id: string | null   // סוג הלקוח מתוך client_types
  sumit_customer_id?: number | null   // מספר הלקוח בסאמיט
  /** רק בתשובה לשמירה: למה סאמיט לא עודכן */
  sumit_error?: string | null
}

/** סוג לקוח: אמן, מקהלה, קריינות, פודקאסט, או סוג שנוסף */
export interface ClientType {
  id: string
  label: string
  is_group: 0 | 1
  sort: number
  archived_at: string | null
  used?: number
}

/** לקוח ברשימה, עם נתונים מחושבים */
export interface ClientSummary extends Client {
  balance: number          // חיובים פחות תשלומים
  seconds: number          // סך זמן עבודה שנרשם
  last_session: string | null
  next_appt: string | null
  today: 0 | 1             // יש תור היום
  project_title: string | null
  active_projects: number  // כמה פרויקטים פעילים
  project_titles: string | null // כל שמות הפרויקטים, לחיפוש
  type_label: string | null     // שם סוג הלקוח
}

export interface Project {
  id: string
  client_id: string
  title: string
  billing_mode: BillingMode | null
  unit_price: number | null
  quote_amount: number | null
  quoted_hours: number | null
  status: 'active' | 'done'   // נגזר מ-stage: סגור = done, אחרת active
  stage: ProjectStage
  closed_at: string | null
  notes: string | null
  created_at: string
}

export type ProjectStage = 'not_started' | 'in_progress' | 'closed'
export const PROJECT_STAGES: Record<ProjectStage, string> = { not_started: 'לא החל', in_progress: 'בעבודה', closed: 'סגור' }

/** פרויקט בכרטיס הלקוח, עם הנתונים לכרטיס */
export interface ProjectCard extends Project {
  seconds: number       // כל השעות
  rec_seconds: number   // הקלטה
  edit_seconds: number  // כל מה שאינו הקלטה (עריכה, מיקס, וסשנים ישנים)
  mix_seconds: number   // מתוכן מיקס
  charged: number
  paid: number
  next_appt: string | null
  upcoming: number      // תורים מוזמנים מהיום והלאה
  sessions: number
  items_total: number   // פריטים (שירים, פרקים) בפרויקט
  items_done: number    // פריטים שכל המשימות שלהם בוצעו
  tasks_total: number
  tasks_done: number
}

/** איש קשר: מי שמקליט או עובד בפרויקט (זמרת, נגן, מפיק). רשימה אחת לכל המערכת */
export interface Contact {
  id: string
  name: string
  phone: string | null
  email: string | null
  role: string | null
  notes: string | null
  created_at: string
  archived_at: string | null
  used?: number
}

export type TrackStatus = 'todo' | 'recorded' | 'editing' | 'done'
export const TRACK_STATUS: Record<TrackStatus, string> = { todo: 'להקליט', recorded: 'הוקלט', editing: 'בעריכה', done: 'מוכן' }

export interface TrackArtist { id: string; name: string; phone: string | null; email: string | null; role: string | null }

/** רצועה בפרויקט, עם האמנים שלה, השעות והתור הבא */
export interface Track {
  id: string
  project_id: string
  title: string
  sort: number
  status: TrackStatus
  notes: string | null
  rec_seconds: number
  edit_seconds: number
  next_appt: string | null
  next_appt_id: string | null
  artists: TrackArtist[]
  tasks: TrackTask[]
}

/** משימה בתוך פריט. פריט הושלם כשכל המשימות שלו בוצעו */
export interface TrackTask { id: string; track_id: string; title: string; done_at: string | null; sort: number }

/** איש קשר של פרויקט: מוצמד לפרויקט ו/או אמן של רצועות בו */
export interface ProjectContact extends Contact { project_role: string | null; tracks: string | null; pinned: number }

export interface TimeEntry {
  id: string
  client_id: string | null
  project_id: string | null
  kind: WorkKind
  is_client_present: 0 | 1
  started_at: string
  ended_at: string | null
  paused_at: string | null
  paused_seconds: number
  source: 'clock' | 'manual'
  charge_id: string | null
  notes: string | null
  track_id?: string | null
  title?: string | null   // כותרת הסשן: "ווקאל לשיר 3"
}

/** השעון שרץ עכשיו, עם שם הלקוח לנוחות */
export interface RunningClock extends TimeEntry {
  client_name: string | null
  project_title: string | null
  track_title?: string | null
  color_a: string | null
  color_b: string | null
  is_group: 0 | 1 | null
}

export interface Appointment {
  id: string
  client_id: string | null
  project_id: string | null
  title: string | null
  kind: string
  starts_at: string
  ends_at: string
  status: 'scheduled' | 'done' | 'cancelled'
  notes: string | null
  client_name?: string | null
  color_a?: string | null
  client_email?: string | null
  project_title?: string | null
  track_id?: string | null
  track_title?: string | null
  /** מוזמנים מאנשי הקשר: "id|שם|מייל|נשלח" מופרדים ב-; */
  guests?: string | null
  invite_sent_at?: string | null
  invite_email?: string | null
  reminder_sent_at?: string | null
}

export type ProductUnit = 'hour' | 'song' | 'project' | 'day' | 'unit'
export const PRODUCT_UNITS: Record<ProductUnit, { label: string; per: string }> = {
  hour: { label: 'לשעה', per: 'שעות' }, song: { label: 'לשיר', per: 'שירים' }, project: { label: 'לפרויקט', per: 'פרויקטים' },
  day: { label: 'ליום', per: 'ימים' }, unit: { label: 'ליחידה', per: 'יחידות' },
}
export interface Product {
  id: string
  name: string
  category: string | null
  unit: ProductUnit
  price: number
  description: string | null
  active: number
  sort: number
  used?: number
}

export interface Charge {
  id: string
  client_id: string
  project_id: string | null
  description: string
  amount: number
  charged_at: string
  client_name?: string
  product_id?: string | null
  quantity?: number | null
  unit_price?: number | null
  billed_seconds?: number | null   // שעות אחרי עיגול (מה שהלקוח רואה)
  real_seconds?: number | null     // השעות האמיתיות (פנימי)
}

/** מוצר בפרויקט: מחיר וכמות של הפרויקט הזה */
export interface ProjectProduct {
  id: string
  project_id: string
  product_id: string | null
  name: string
  unit: ProductUnit
  quantity: number
  unit_price: number
  notes: string | null
  sort: number
  charge_id: string | null
  created_at: string
}

/** עיגול שעות לחיוב: בלי, לרבע, לחצי או לשעה, כלפי מעלה או לקרוב */
export type RoundStep = 0 | 15 | 30 | 60
export type RoundDir = 'up' | 'nearest'
export function roundSeconds(seconds: number, step: RoundStep, dir: RoundDir): number {
  if (!step || seconds <= 0) return Math.max(0, seconds)
  const unit = step * 60
  const n = dir === 'up' ? Math.ceil(seconds / unit - 1e-9) : Math.round(seconds / unit)
  return Math.max(dir === 'up' ? unit : 0, n * unit)
}

/** מה פתוח לחיוב בפרויקט: שעות לפי סוג (עם הסשנים), מוצרים, ותעריפים מוצעים */
export interface ProjectBilling {
  project_id: string
  client_id: string
  mode: BillingMode
  hourly_rate: number          // אגורות לשעה: פרויקט → לקוח → הגדרות
  song_price: number | null
  project_price: number | null // מחיר כולל (fixed)
  charged: number              // כבר חויב בפרויקט
  /** מה כבר חויב מתוך המחיר הכולל (בלי שעות ומוצרים) */
  fixed_charged: number
  paid: number
  round_step: RoundStep
  round_dir: RoundDir
  /** פריטים שהסתיימו ועוד לא חויבו (לחיוב לפי שיר) */
  songs_open: { id: string; title: string }[]
  hours: { kind: WorkKind; seconds: number; sessions: number; entry_ids: string[] }[]
  products: ProjectProduct[]   // רק מה שעוד לא חויב
}

/** שורת חיוב בסגירת פרויקט */
export type BillLine =
  | { type: 'hours'; kinds: WorkKind[]; entry_ids: string[]; real_seconds: number; billed_seconds: number; rate: number; description: string; amount: number }
  | { type: 'custom'; songs: true; track_ids: string[]; description: string; quantity: number; unit_price: number; amount: number }
  | { type: 'product'; project_product_id: string; description: string; quantity: number; unit_price: number; amount: number }
  | { type: 'custom'; description: string; amount: number; quantity?: number; unit_price?: number }

export interface Payment {
  id: string
  client_id: string | null
  project_id: string | null
  amount: number
  method: PayMethod
  paid_at: string
  notes: string | null
  client_name?: string | null
  invoice_ref?: string | null
}

export interface Expense {
  /** הוצאה שיובאה מסאמיט */
  sumit_id?: number | null
  id: string
  category: ExpenseCategory
  vendor: string | null
  amount: number
  vat_amount: number | null
  spent_at: string
  notes: string | null
  project_id?: string | null
  project_title?: string | null
  client_id?: string | null
  client_name?: string | null
  file_name?: string | null
  has_file?: 0 | 1
}

/** מסמך מסאמיט (הצעת מחיר, דרישת תשלום, קבלה...). סכום באגורות, תמיד חיובי */
export interface Doc {
  id: string
  sumit_id: number | null
  sumit_type: number
  number: number | null
  sumit_customer_id: number | null
  customer_name: string | null
  client_id: string | null
  project_id: string | null
  doc_date: string
  due_date: string | null
  amount: number
  description: string | null
  method: PayMethod | null
  is_draft: 0 | 1
  is_closed: 0 | 1
  closed_at: string | null
  cancelled_at: string | null
  request_id: string | null
  cancel_of: string | null
  payment_id: string | null
  download_url: string | null
  payment_url: string | null
  source: 'system' | 'sumit'
  created_at: string
  client_name?: string | null
  project_title?: string | null
}
export interface DocLine { id: string; document_id: string; description: string; quantity: number; unit_price: number; sort: number }

/** סוגי מסמכים בסאמיט */
export const DOC_TYPES: Record<number, string> = {
  0: 'חשבונית מס', 1: 'קבלה', 2: 'קבלה', 3: 'חשבון עסקה', 5: 'חשבונית זיכוי', 6: 'קבלת זיכוי',
  7: 'קבלת זיכוי', 12: 'הצעת מחיר', 13: 'דרישת תשלום',
}
export type DocIssueType = 'quote' | 'payment_request' | 'receipt'
export const ISSUE_TYPES: Record<DocIssueType, string> = { quote: 'הצעת מחיר', payment_request: 'דרישת תשלום', receipt: 'קבלה' }
/** סכום ההכנסה של מסמך: קבלה פלוס, זיכוי מינוס, אחרים אפס */
export const docIncome = (d: Pick<Doc, 'sumit_type' | 'amount' | 'is_draft'>) =>
  d.is_draft ? 0 : d.sumit_type === 1 || d.sumit_type === 2 ? d.amount : d.sumit_type === 6 || d.sumit_type === 7 ? -d.amount : 0
/** דרישת תשלום פתוחה */
export const docOpen = (d: Doc) => d.sumit_type === 13 && !d.is_draft && !d.is_closed && !d.closed_at && !d.cancelled_at
/** מצב המסמך במילים */
export function docStatus(d: Doc): string {
  if (d.cancelled_at) return 'בוטל'
  if (d.sumit_type === 13) return docOpen(d) ? 'פתוחה' : 'נסגרה'
  if (d.sumit_type === 6 || d.sumit_type === 7) return 'זיכוי'
  return ''
}

export interface OwnerDraw { id: string; amount: number; drawn_at: string; notes: string | null; created_at: string }

export interface SumitCustomerRow {
  sumit_id: number
  name: string | null
  phone: string | null
  email: string | null
  company_number: string | null
  status: 'pending' | 'linked' | 'created' | 'skipped'
  client_id: string | null
  docs?: number
  suggest_client_id?: string | null
  suggest_reason?: string | null
}

export interface SumitStatus { configured: boolean; last_sync: string | null; docs: number; pending: number; unassigned: number; linked: number }

export interface FinanceSummary {
  from: string
  to: string
  income: number
  expenses: number
  profit: number
  /** null כשיש סינון לפי לקוח או פרויקט */
  draws: number | null
  future: { amount: number; count: number }
  quotes: { amount: number; count: number }
  monthly: { month: string; income: number; expenses: number }[]
  bank: { balance: number; opening: number; since: string; income: number; expenses: number; draws: number } | null
  unreceipted: number
  unassigned: number
  monthly_draw: number
}

export interface WorkReport {
  client: { id: string; name: string; phone: string | null; email: string | null }
  project: { id: string; title: string } | null
  from: string | null
  to: string | null
  sessions: { id: string; kind: WorkKind; started_at: string; ended_at: string; seconds: number; notes: string | null; project_title: string | null }[]
  documents: Doc[]
  generated_at: string
}

export interface Reminder {
  id: string
  client_id: string | null
  text: string
  due_at: string | null
  done_at: string | null
  client_name?: string | null
  time_entry_id?: string | null
  created_at?: string
}

export interface Note {
  id: string
  client_id: string | null
  time_entry_id: string | null
  text: string
  created_at: string
  at_seconds?: number | null      // באיזו שנייה של הסשן נכתבה
  entry_kind?: string | null      // סוג הסשן (הקלטה, עריכה, מיקס)
  entry_title?: string | null     // כותרת הסשן
  entry_started_at?: string | null
}

export interface Settings {
  billing_mode: BillingMode
  default_rate: number
  /** עיגול שעות לחיוב, אחד לכל המסלולים: 0/15/30/60 דקות, כלפי מעלה או לקרוב */
  round_step: RoundStep
  round_dir: RoundDir
  /** מחיר ברירת מחדל לשיר, באגורות. 0 = לא נקבע */
  default_song_price: number
  vat_status: 'exempt' | 'licensed'
  vat_rate: number
  studio_name: string
  studio_address: string
  studio_phone: string
  email_signature: string
  reminders_enabled: boolean
  /** כמה שעות לפני התור לשלוח תזכורת */
  reminder_hours: number
  /** יתרת פתיחה בחשבון העסק (אגורות) והתאריך שלה. null = לא הוזנה */
  bank_opening_balance: number | null
  bank_opening_date: string | null
  /** משיכת שכר חודשית קבועה (אגורות). 0 = לא נקבע */
  monthly_draw: number
  /** משימות שנוספות לכל פריט חדש בפרויקט (למשל הקלטה, עריכה) */
  item_tasks: string[]
}

export interface Dashboard {
  today: Appointment[]
  reminders: Reminder[]
  month: { income: number; expenses: number; open_balance: number; seconds: number }
  next_up: Appointment | null
}

export interface ChargePreview {
  mode: BillingMode
  seconds: number
  /** השעות אחרי העיגול שבהגדרות */
  billed_seconds: number
  rate: number          // לשעה / לשיר / מחיר כולל
  songs: number | null
  amount: number
  entry_ids: string[]
  description: string
}

export interface MonthReport {
  month: string
  income: number
  expenses: number
  profit: number
  by_method: { method: PayMethod; amount: number }[]
  by_kind: { kind: WorkKind; seconds: number }[]
  by_client: { client_id: string; name: string; income: number; seconds: number }[]
  by_category: { category: ExpenseCategory; amount: number }[]
}

export const WORK_KINDS: { id: WorkKind; label: string; color: string }[] = [
  { id: 'recording', label: 'הקלטה', color: '#ff3b5c' },
  { id: 'mix', label: 'מיקס', color: '#4df2c3' },
  { id: 'master', label: 'מאסטרינג', color: '#ffb84d' },
  { id: 'edit', label: 'עריכה', color: '#8bd3ff' },
  { id: 'production', label: 'הפקה', color: '#ff8ac0' },
]
export const workKind = (k: WorkKind) => WORK_KINDS.find(w => w.id === k) ?? WORK_KINDS[0]
/** מה שאפשר לבחור היום: הקלטה, ומחוץ להקלטה רק עריכה או מיקס. מאסטרינג והפקה נשארים רק לסשנים ישנים */
export const WORK_PICK: WorkKind[] = ['recording', 'edit', 'mix']

export const CLIENT_KINDS: Record<ClientKind, string> = {
  artist: 'אמן', band: 'להקה', choir: 'מקהלה', podcast: 'פודקאסט', other: 'אחר',
}
export const PAY_METHODS: Record<PayMethod, string> = {
  cash: 'מזומן', bit: 'ביט', transfer: 'העברה', credit: 'אשראי', check: "צ'ק", other: 'אחר',
}
export const EXPENSE_CATEGORIES: Record<ExpenseCategory, string> = {
  equipment: 'ציוד', software: 'תוכנות ומנויים', rent: 'שכירות', utilities: 'חשמל ושוטף', other: 'אחר',
}
export const BILLING_MODES: Record<BillingMode, string> = {
  hourly: 'לפי שעה', per_song: 'לפי שיר', fixed: 'מחיר כולל לפרויקט',
}
