// כל הטפסים של המערכת. כל טופס: שדות עם תווית מעל, המרה משקלים לאגורות, ושמירה לשרת.
import { useEffect, useMemo, useState } from 'react'
import { Combo, type ComboItem } from './Combo'
import { ContactPicker } from './Tracks'
import { api, ApiError } from '../api'
import { useStore, useData } from '../store'
import { Modal, FormShell } from './Modal'
import { DeleteClient, DeleteProject } from './DangerDelete'
import { DocumentForm, type DocLineInput } from './Finance'
import { entrySeconds } from '../../../shared/time'
import { toAgorot, fromAgorot, toLocalInput, fromLocalInput, money, hours, avaBg } from '../format'
import { avatar, useLogoVersion } from '../three/overlay'
import { colorsFromName, CLOTHES_COLORS, ACCENT_COLORS } from '../../../shared/colors'
import {
  CLIENT_KINDS, PAY_METHODS, EXPENSE_CATEGORIES, BILLING_MODES, WORK_PICK, workKind,
  PRODUCT_UNITS, PROJECT_STAGES, type ProjectStage,
  type Client, type ClientType, type Project, type ClientSummary, type ChargePreview, type Appointment, type BillingMode, type Product,
  type Payment, type Expense, type Charge, type TimeEntry, type Track,
} from '../../../shared/types'

/** סוגי עבודה לבחירה: הקלטה, עריכה, מיקס. סשן ישן מסוג אחר ממשיך להציג את הסוג שלו */
function kindOptions(cur: string) {
  const ids = WORK_PICK.includes(cur as never) || !cur ? WORK_PICK : [...WORK_PICK, cur as never]
  return ids.map(id => <option key={id} value={id}>{workKind(id).label}</option>)
}

/** עזר קטן לטפסים: שדות, מצב שמירה ושגיאה */
function useForm<T extends Record<string, unknown>>(init: T) {
  const [v, setV] = useState(init)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof T>(k: K) => (e: { target: { value: string; type?: string; checked?: boolean } }) =>
    setV(s => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null)
    try { await fn() } catch (e) { setError(e instanceof ApiError ? e.message : 'משהו השתבש') } finally { setBusy(false) }
  }
  return { v, setV, set, busy, error, setError, run }
}

/** פריטים לרשימת הלקוחות: דמות, שם, סוג ושמות הפרויקטים (לחיפוש לפי פרויקט) */
export function clientItems(list: ClientSummary[] | null | undefined): ComboItem[] {
  return (list ?? []).map(c => ({
    id: c.id, label: c.name, search: `${c.project_titles ?? ''} ${c.phone ?? ''}`,
    sub: [c.type_label ?? CLIENT_KINDS[c.kind], c.project_title].filter(Boolean).join(' · '),
    lead: <ClientLead c={c} />,
  }))
}
function ClientLead({ c }: { c: ClientSummary }) {
  useLogoVersion()
  const img = avatar(c)
  return img ? <img src={img} alt="" style={{ background: avaBg(c) }} /> : <i className="combo-dot" style={{ background: c.color_a }} />
}

function ClientSelect({ value, onChange, allowNone }: { value: string; onChange(v: string): void; allowNone?: string }) {
  const { data } = useData<ClientSummary[]>('/clients')
  const items = useMemo(() => clientItems(data), [data])
  return (
    <div className="field"><span>לקוח</span>
      <Combo items={items} value={value} onChange={onChange} none={allowNone} placeholder="הקלידו שם לקוח או פרויקט…" ariaLabel="לקוח" />
    </div>
  )
}

/** פרויקט. עם לקוח: הפרויקטים הפתוחים שלו. בלי לקוח (כשמותר): כל הפרויקטים הפתוחים, ובחירה ממלאת גם את הלקוח */
function ProjectSelect({ clientId, value, onChange, any }: { clientId: string; value: string; onChange(v: string, clientId?: string): void; any?: boolean }) {
  const { data } = useData<{ projects: Project[] }>(clientId ? `/clients/${clientId}` : null)
  const all = useData<(Project & { client_name: string })[]>(!clientId && any ? '/projects' : null)
  const items: ComboItem[] = useMemo(() => clientId
    ? (data?.projects ?? []).filter(p => p.status === 'active' || p.id === value).map(p => ({ id: p.id, label: p.title }))
    : (all.data ?? []).map(p => ({ id: p.id, label: p.title, sub: p.client_name, search: p.client_name })),
  [clientId, data, all.data, value])
  if (!items.length) return null
  return (
    <div className="field"><span>{clientId ? 'פרויקט' : 'פרויקט (בחירה ממלאת גם את הלקוח)'}</span>
      <Combo items={items} value={value} ariaLabel="פרויקט" none="בלי פרויקט" placeholder="הקלידו שם פרויקט…"
        onChange={(id) => onChange(id, clientId ? undefined : all.data?.find(p => p.id === id)?.client_id)} />
    </div>
  )
}

/** ברירת מחדל לשדה הפרויקט: הפרויקט הפעיל החדש ביותר של הלקוח.
 *  ממלא רק אם השדה עוד ריק, כך שבחירה של המשתמש (גם "בלי פרויקט") נשמרת */
function useDefaultProject(clientId: string, onFound: (id: string) => void, purpose: 'session' | 'charge' = 'session') {
  // אותה המלצה כמו בשרת ובאולפן: התור של עכשיו / הפרויקט שעבדו עליו אחרון, ולחיוב: הפרויקט עם הכי הרבה שעות פתוחות
  const sug = useData<{ project_id: string | null }>(clientId ? `/clock/suggest?client_id=${clientId}&for=${purpose}` : null)
  const id = sug.data?.project_id
  useEffect(() => { if (id) onFound(id) }, [id, clientId]) // eslint-disable-line react-hooks/exhaustive-deps
  return sug.data != null || !clientId
}

/** מקטין תמונה בדפדפן ל-256 פיקסלים לכל היותר ומחזיר data URL (WebP, או PNG בדפדפן שלא תומך) */
async function shrinkLogo(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new ApiError('צריך לבחור קובץ תמונה', 400)
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => {
      const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new ApiError('לא הצלחנו לקרוא את התמונה', 400)); i.src = url
    })
    const MAX = 256
    const k = Math.min(1, MAX / Math.max(img.naturalWidth || MAX, img.naturalHeight || MAX))
    const cv = document.createElement('canvas')
    cv.width = Math.max(1, Math.round((img.naturalWidth || MAX) * k)); cv.height = Math.max(1, Math.round((img.naturalHeight || MAX) * k))
    cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height)
    let out = cv.toDataURL('image/webp', .85)
    if (!out.startsWith('data:image/webp')) out = cv.toDataURL('image/png')
    if (out.length > 400_000) out = cv.toDataURL('image/jpeg', .85)
    return out
  } finally { URL.revokeObjectURL(url) }
}

/** בחירת לוגו ללקוח, עם תצוגה של הדמות מעליו. value: undefined = בלי שינוי, null = להסיר, טקסט = לוגו חדש */
function LogoField({ client, value, onChange }: {
  client?: Client; value: string | null | undefined; onChange(v: string | null | undefined): void
}) {
  const [err, setErr] = useState<string | null>(null)
  const hasOld = !!client?.logo_at && value === undefined
  const shown = value ?? (hasOld ? `/api/clients/${client!.id}/logo?v=${encodeURIComponent(client!.logo_at!)}` : null)
  const pick = async (f: File | undefined) => {
    if (!f) return
    setErr(null)
    try { onChange(await shrinkLogo(f)) } catch (e) { setErr(e instanceof ApiError ? e.message : 'לא הצלחנו לקרוא את התמונה') }
  }
  return (
    <div className="field"><span>לוגו (מודפס על החולצה של הדמות ומופיע כתג ליד השם)</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        {shown && <img className="logo-badge" src={shown} alt="הלוגו" width={40} height={40} style={{ width: 40, height: 40 }} />}
        <label className="btn small" style={{ cursor: 'pointer' }}>
          {shown ? 'החלפת לוגו' : 'העלאת לוגו'}
          <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif" hidden onChange={e => { pick(e.target.files?.[0]); e.target.value = '' }} />
        </label>
        {shown && <button className="btn small ghost" type="button" onClick={() => onChange(client?.logo_at ? null : undefined)}>הסרה</button>}
      </div>
      {err && <span className="form-err" role="alert">{err}</span>}
    </div>
  )
}

/** צבע הבגדים של הדמות: דמות גדולה בתצוגה חיה, צבעים מוכנים בלחיצה, וכל צבע אחר מהבוחר */
function AvatarColors({ colors, name, logo, onChange }: {
  colors: { color_a: string; color_b: string; is_group: boolean }; name: string; logo: string | null; onChange(k: 'color_a' | 'color_b', v: string): void
}) {
  useLogoVersion()
  const img = avatar({ color_a: colors.color_a, color_b: colors.color_b, is_group: colors.is_group ? 1 : 0, name, logo })
  const row = (k: 'color_a' | 'color_b', label: string, list: string[]) => {
    const cur = colors[k].toLowerCase()
    const custom = !list.includes(cur)
    return (
      <div className="ac-row" role="radiogroup" aria-label={label}>
        <span className="ac-label">{label}</span>
        <div className="ac-sw">
          {list.map(c => <button key={c} type="button" role="radio" aria-checked={cur === c} aria-label={c} className={`ac-dot ${cur === c ? 'on' : ''}`}
            style={{ background: c }} onClick={() => onChange(k, c)} />)}
          <label className={`ac-dot ac-custom ${custom ? 'on' : ''}`} title="צבע אחר" style={custom ? { background: colors[k] } : undefined}>
            <span aria-hidden="true">{custom ? '' : '+'}</span>
            <input type="color" value={colors[k]} aria-label={`${label}: צבע אחר`} onChange={e => onChange(k, e.target.value)} />
          </label>
        </div>
      </div>
    )
  }
  return (
    <div className="field avacolors"><span>הדמות (המראה נקבע לפי השם)</span>
      <div className="ac-box">
        <div className="ac-prev" style={{ background: `linear-gradient(160deg, ${colors.color_a}33, ${colors.color_b}44)` }}>
          {img && <img src={img} alt="תצוגה של הדמות" width={112} height={112} />}
        </div>
        <div className="ac-rows">
          {row('color_a', 'בגדים', CLOTHES_COLORS)}
          {row('color_b', 'נעליים ואוזניות', ACCENT_COLORS)}
        </div>
      </div>
    </div>
  )
}

/** סוג לקוח: שבבים לבחירה בלחיצה אחת, ו"+ סוג חדש" שמוסיף במקום בלי לצאת מהטופס */
function TypePicker({ value, onChange }: { value: string; onChange(t: ClientType): void }) {
  const { fail } = useStore()
  const types = useData<ClientType[]>('/client-types')
  const [adding, setAdding] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const add = async () => {
    const label = adding?.trim(); if (!label || busy) return
    setBusy(true)
    try { const t = await api.post<ClientType>('/client-types', { label }); types.setData([...(types.data ?? []).filter(x => x.id !== t.id), t]); onChange(t); setAdding(null) } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const list = types.data ?? []
  return (
    <div className="field"><span id="ctype-l">סוג</span>
      <div className="chips" role="radiogroup" aria-labelledby="ctype-l">
        {list.map(t => <button key={t.id} type="button" className="chip" role="radio" aria-checked={t.id === value} onClick={() => onChange(t)}>{t.label}</button>)}
        {adding == null
          ? <button type="button" className="chip add" onClick={() => setAdding('')}>+ סוג חדש</button>
          : <span className="chip-new">
              <input autoFocus value={adding} maxLength={40} placeholder="למשל: הפקת שיר" aria-label="שם הסוג החדש" onChange={e => setAdding(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAdding(null) } }} />
              <button type="button" className="btn small primary" disabled={!adding.trim() || busy} onClick={add}>הוספה</button>
              <button type="button" className="btn small ghost" onClick={() => setAdding(null)}>ביטול</button>
            </span>}
      </div>
    </div>
  )
}

// ---------------- לקוח ----------------
export function ClientForm({ client, onClose, onSaved }: { client?: Client; onClose(): void; onSaved?(c: Client): void }) {
  const { bump, toast } = useStore()
  const f = useForm({
    name: client?.name ?? '', type_id: client?.type_id ?? (client ? '' : 'artist'), is_group: !!client?.is_group,
    phone: client?.phone ?? '', email: client?.email ?? '', hourly_rate: fromAgorot(client?.hourly_rate),
    notes: client?.notes ?? '', project_title: '', color_a: client?.color_a ?? '', color_b: client?.color_b ?? '',
  })
  const [logo, setLogo] = useState<string | null | undefined>(undefined)
  // לקוח חדש בלי בחירה: הצבעים נגזרים מהשם (כמו בשרת), כך שהתצוגה היא מה שיישמר
  const [nameA, nameB] = colorsFromName(f.v.name.trim() || '?')
  const colors = { color_a: f.v.color_a || nameA, color_b: f.v.color_b || nameB, is_group: f.v.is_group }
  const save = () => f.run(async () => {
    if (!f.v.name.trim()) throw new ApiError('צריך שם', 400)
    const payload = {
      name: f.v.name, type_id: f.v.type_id || null, is_group: f.v.is_group, phone: f.v.phone || null, email: f.v.email || null,
      hourly_rate: toAgorot(f.v.hourly_rate), notes: f.v.notes || null,
      ...(client ? { color_a: f.v.color_a, color_b: f.v.color_b } : {
        project_title: f.v.project_title || null,
        ...(f.v.color_a ? { color_a: f.v.color_a } : {}), ...(f.v.color_b ? { color_b: f.v.color_b } : {}),
      }),
    }
    const c = client ? await api.patch<Client>(`/clients/${client.id}`, payload) : await api.post<Client>('/clients', payload)
    let logoFailed = false
    if (logo !== undefined) {
      try {
        const r = logo ? await api.put<{ logo_at: string }>(`/clients/${c.id}/logo`, { data: logo }) : await api.del<{ logo_at: null }>(`/clients/${c.id}/logo`)
        c.logo_at = r.logo_at
      } catch (e) { logoFailed = true; toast(`הפרטים נשמרו, אבל הלוגו לא: ${e instanceof ApiError ? e.message : 'משהו השתבש'}`, true) }
    }
    if (c.sumit_error) toast(`נשמר במערכת, אבל סאמיט לא עודכן: ${c.sumit_error}`, true)
    bump(); if (!logoFailed && !c.sumit_error) toast(client ? 'נשמר' : `${c.name} נוסף/ה`); onSaved?.(c); onClose()
  })
  const archive = () => f.run(async () => {
    await api.patch(`/clients/${client!.id}`, { archived: !client!.archived_at })
    bump(); toast(client!.archived_at ? 'הלקוח חזר לרשימה' : 'הלקוח הועבר לארכיון'); onClose()
  })
  const [del, setDel] = useState(false)
  if (del && client) return <DeleteClient client={client} onClose={onClose} />
  return (
    <Modal title={client ? `עריכת ${client.name}` : 'לקוח חדש'} onClose={onClose}>
      <FormShell onSubmit={save} busy={f.busy} error={f.error} onCancel={onClose}
        extra={client && <>
          <button className="btn small danger" type="button" onClick={archive}>{client.archived_at ? 'החזרה מהארכיון' : 'העברה לארכיון'}</button>
          <button className="btn small danger" type="button" onClick={() => setDel(true)}>מחיקה</button>
        </>}>
        <label className="field"><span>שם</span><input value={f.v.name} onChange={f.set('name')} autoComplete="off" required /></label>
        <div className="fields2">
          <label className="field"><span>טלפון</span><input type="tel" dir="ltr" autoComplete="off" value={f.v.phone} onChange={f.set('phone')} placeholder="050-0000000" /></label>
          <label className="field"><span>מייל</span><input type="email" dir="ltr" autoComplete="off" value={f.v.email} onChange={f.set('email')} placeholder="name@mail.com" /></label>
        </div>
        <TypePicker value={f.v.type_id} onChange={t => f.setV(s => ({ ...s, type_id: t.id, is_group: client ? s.is_group : !!t.is_group }))} />
        <label className="field"><span>תעריף לשעה (₪)</span><input inputMode="decimal" value={f.v.hourly_rate} onChange={f.set('hourly_rate')} placeholder="לפי ההגדרות" /></label>
        <label className="check"><input type="checkbox" checked={f.v.is_group} onChange={f.set('is_group')} />הרכב (שלוש דמויות בחלון)</label>
        <AvatarColors colors={colors} name={f.v.name.trim()} onChange={(k, v) => f.setV(s => ({ ...s, [k]: v }))}
          logo={logo !== undefined ? logo : client?.logo_at ? `/api/clients/${client.id}/logo?v=${encodeURIComponent(client.logo_at)}` : null} />
        <LogoField client={client} value={logo} onChange={setLogo} />
        {!client && <label className="field"><span>פרויקט ראשון (לא חובה)</span><input value={f.v.project_title} onChange={f.set('project_title')} placeholder="למשל: אלבום בכורה" /></label>}
        <label className="field"><span>הערות</span><textarea value={f.v.notes} onChange={f.set('notes')} /></label>
      </FormShell>
    </Modal>
  )
}

// ---------------- פרויקט ----------------
export function ProjectForm({ clientId, project, onClose, onDeleted }: { clientId: string; project?: Project; onClose(): void; onDeleted?(): void }) {
  const { bump, toast } = useStore()
  const f = useForm({
    title: project?.title ?? '', billing_mode: (project?.billing_mode ?? '') as BillingMode | '',
    unit_price: fromAgorot(project?.unit_price), quote_amount: fromAgorot(project?.quote_amount),
    quoted_hours: project?.quoted_hours?.toString() ?? '', stage: (project?.stage ?? 'not_started') as ProjectStage, notes: project?.notes ?? '',
  })
  const prods = useData<Product[]>('/products')
  const basis = (prods.data ?? []).filter(p => p.unit === 'hour' || p.unit === 'song' || p.unit === 'project')
  const fromProduct = (id: string) => {
    const p = basis.find(x => x.id === id); if (!p) return
    const mode: BillingMode = p.unit === 'hour' ? 'hourly' : p.unit === 'song' ? 'per_song' : 'fixed'
    f.setV(s => ({ ...s, billing_mode: mode, unit_price: fromAgorot(p.price), quote_amount: mode === 'fixed' ? fromAgorot(p.price) : s.quote_amount, title: s.title || p.name }))
  }
  const priceLabel = f.v.billing_mode === 'per_song' ? 'מחיר לשיר (₪)' : f.v.billing_mode === 'fixed' ? 'מחיר כולל (₪)' : 'מחיר לשעה (₪)'
  const save = () => f.run(async () => {
    const payload = {
      title: f.v.title, billing_mode: f.v.billing_mode || null, unit_price: toAgorot(f.v.unit_price),
      quote_amount: toAgorot(f.v.quote_amount), quoted_hours: f.v.quoted_hours ? Number(f.v.quoted_hours) : null,
      stage: f.v.stage, notes: f.v.notes || null,
    }
    if (project) await api.patch(`/projects/${project.id}`, payload)
    else await api.post('/projects', { ...payload, client_id: clientId })
    bump(); toast('הפרויקט נשמר'); onClose()
  })
  const [del, setDel] = useState(false)
  if (del && project) return <DeleteProject project={project} onClose={onClose} onDone={onDeleted} />
  return (
    <Modal title={project ? 'עריכת פרויקט' : 'פרויקט חדש'} onClose={onClose}>
      <FormShell onSubmit={save} busy={f.busy} error={f.error} onCancel={onClose}
        extra={project && <button className="btn small danger" type="button" onClick={() => setDel(true)}>מחיקת הפרויקט</button>}>
        <label className="field"><span>שם הפרויקט</span><input value={f.v.title} onChange={f.set('title')} /></label>
        {basis.length > 0 && (
          <label className="field"><span>תמחור לפי פריט מהמחירון (לא חובה)</span>
            <select value="" onChange={e => fromProduct(e.target.value)}>
              <option value="">בחירה ממלאת את השיטה והמחיר</option>
              {basis.map(p => <option key={p.id} value={p.id}>{p.name} · {money(p.price)} {PRODUCT_UNITS[p.unit].label}</option>)}
            </select>
          </label>
        )}
        <label className="field"><span>שיטת תמחור</span>
          <select value={f.v.billing_mode} onChange={f.set('billing_mode')}>
            <option value="">לפי ההגדרות הכלליות</option>
            {Object.entries(BILLING_MODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <div className="fields2">
          <label className="field"><span>{priceLabel}</span><input inputMode="decimal" value={f.v.unit_price} onChange={f.set('unit_price')} placeholder="לפי ההגדרות" /></label>
          <label className="field"><span>הצעת מחיר כוללת (₪)</span><input inputMode="decimal" value={f.v.quote_amount} onChange={f.set('quote_amount')} /></label>
          <label className="field"><span>שעות בהצעה</span><input inputMode="decimal" value={f.v.quoted_hours} onChange={f.set('quoted_hours')} /></label>
        </div>
        <div className="field"><span id="pstage-l">מצב</span>
          <div className="chips" role="radiogroup" aria-labelledby="pstage-l">
            {(Object.keys(PROJECT_STAGES) as ProjectStage[]).map(k => <button key={k} type="button" className="chip" role="radio" aria-checked={f.v.stage === k} onClick={() => f.setV(s => ({ ...s, stage: k }))}>{PROJECT_STAGES[k]}</button>)}
          </div>
        </div>
        <label className="field"><span>הערות לפרויקט</span><textarea value={f.v.notes} onChange={f.set('notes')} placeholder="למשל: 9 שירים, דדליין להפצה בפברואר" /></label>
      </FormShell>
    </Modal>
  )
}

// ---------------- תשלום ----------------
export function PaymentForm({ clientId, projectId, payment, onClose }: { clientId?: string; projectId?: string; payment?: Payment; onClose(): void }) {
  const { bump, toast } = useStore()
  const f = useForm(payment
    ? { client_id: payment.client_id ?? '', project_id: payment.project_id ?? '', amount: fromAgorot(payment.amount), method: payment.method as string, paid_at: toLocalInput(payment.paid_at), notes: payment.notes ?? '' }
    : { client_id: clientId ?? '', project_id: projectId ?? '', amount: '', method: 'transfer', paid_at: toLocalInput(new Date()), notes: '' })
  // תשלום בלי פרויקט לא נספר ב"שולם" של סיכום הפרויקט. לכן ממלאים את הפרויקט הפעיל, כמו בחיוב
  const [picked, setPicked] = useState(!!projectId || !!payment)
  useDefaultProject(f.v.client_id, id => { if (!picked) f.setV(s => (s.project_id ? s : { ...s, project_id: id })) })
  const save = () => f.run(async () => {
    const amount = toAgorot(f.v.amount)
    if (!amount || amount <= 0) throw new ApiError('צריך סכום', 400)
    const body = { client_id: f.v.client_id || null, project_id: f.v.project_id || null, amount, method: f.v.method, paid_at: fromLocalInput(f.v.paid_at), notes: f.v.notes || null }
    if (payment) await api.patch(`/payments/${payment.id}`, body); else await api.post('/payments', body)
    bump(); toast(payment ? 'התשלום עודכן' : `נרשם תשלום של ${money(amount)}`); onClose()
  })
  return (
    <Modal title={payment ? 'עריכת תשלום' : 'רישום תשלום'} onClose={onClose}>
      <FormShell onSubmit={save} busy={f.busy} error={f.error} onCancel={onClose}>
        <ClientSelect value={f.v.client_id} onChange={v => { setPicked(false); f.setV(s => ({ ...s, client_id: v, project_id: '' })) }} allowNone="בלי לקוח" />
        <ProjectSelect clientId={f.v.client_id} value={f.v.project_id} onChange={v => { setPicked(true); f.setV(s => ({ ...s, project_id: v })) }} />
        <div className="fields2">
          <label className="field"><span>סכום (₪)</span><input inputMode="decimal" value={f.v.amount} onChange={f.set('amount')} /></label>
          <label className="field"><span>אמצעי תשלום</span>
            <select value={f.v.method} onChange={f.set('method')}>{Object.entries(PAY_METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
        </div>
        <label className="field"><span>מתי</span><input type="datetime-local" value={f.v.paid_at} onChange={f.set('paid_at')} /></label>
        <label className="field"><span>הערה</span><input value={f.v.notes} onChange={f.set('notes')} /></label>
      </FormShell>
    </Modal>
  )
}

// ---------------- חיוב (ידני או מתוך שעות) ----------------
export function ChargeForm({ clientId, projectId, noProject, onClose }: { clientId: string; projectId?: string; noProject?: boolean; onClose(): void }) {
  const { bump, toast } = useStore()
  // אחרי החיוב: מציעים להפיק עליו דרישת תשלום, עם אותן שורות
  const [charged, setCharged] = useState<{ id: string; amount: number; projectId: string | null; lines: DocLineInput[] } | null>(null)
  const [issue, setIssue] = useState(false)
  const f = useForm({ project_id: projectId ?? '', mode: 'time' as 'time' | 'product' | 'manual', songs: '1', amount: '', description: '', product_id: '', qty: '1', price: '' })
  const [pv, setPv] = useState<ChargePreview | null>(null)
  const prods = useData<Product[]>('/products')
  // ברירת מחדל: הפרויקט הפעיל הראשון של הלקוח
  const [picked, setPicked] = useState(!!projectId || !!noProject)
  const ready = useDefaultProject(clientId, id => { if (!picked) f.setV(s => (s.project_id ? s : { ...s, project_id: id })) }, 'charge')
  useEffect(() => {
    // מחכים לפרויקט ברירת המחדל, ומתעלמים מתשובה ישנה: אחרת הסכום של "בלי פרויקט"
    // יכול להגיע אחרון ולהישלח יחד עם השעות של הפרויקט
    if (f.v.mode !== 'time' || !ready) return
    let live = true
    setPv(null)
    const q = new URLSearchParams({ client_id: clientId, ...(f.v.project_id ? { project_id: f.v.project_id } : {}), songs: f.v.songs || '0' })
    api.get<ChargePreview>(`/charges/preview?${q}`).then(p => { if (!live) return; setPv(p); f.setV(s => ({ ...s, amount: fromAgorot(p.amount), description: p.description })) }).catch(() => live && setPv(null))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, f.v.project_id, f.v.mode, f.v.songs, ready])
  // מהמחירון: כמות × מחיר
  const prod = prods.data?.find(p => p.id === f.v.product_id)
  useEffect(() => {
    if (f.v.mode !== 'product' || !prod) return
    const q = Number(f.v.qty) || 0, price = toAgorot(f.v.price) ?? prod.price
    f.setV(s => ({ ...s, amount: fromAgorot(Math.round(q * price)), description: q === 1 ? prod.name : `${prod.name} × ${q}` }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.v.mode, f.v.product_id, f.v.qty, f.v.price])
  const save = () => f.run(async () => {
    const amount = toAgorot(f.v.amount)
    if (amount == null) throw new ApiError('צריך סכום', 400)
    if (f.v.mode === 'time' && !pv) throw new ApiError('השעות עוד נטענות. נסו שוב בעוד רגע', 400)
    const created = await api.post<{ id: string }>('/charges', {
      client_id: clientId, project_id: f.v.project_id || null, amount, description: f.v.description,
      ...(f.v.mode === 'time' ? { from_time: true, songs: Number(f.v.songs) || 0, entry_ids: pv!.entry_ids } : {}),
      ...(f.v.mode === 'product' && prod ? { product_id: prod.id, quantity: Number(f.v.qty) || 1, unit_price: toAgorot(f.v.price) ?? prod.price } : {}),
    })
    bump(); toast(`נרשם חיוב של ${money(amount)}`)
    if (amount <= 0) { onClose(); return }
    // שורה למסמך: שעות × תעריף כשזה יוצא בדיוק אותו סכום, אחרת שורה אחת בסכום החיוב
    const h = pv ? Math.round(pv.billed_seconds / 36) / 100 : 0
    const line: DocLineInput = f.v.mode === 'time' && pv?.mode === 'hourly' && h > 0 && Math.round(h * pv.rate) === amount
      ? { description: f.v.description, quantity: h, unit_price: pv.rate }
      : f.v.mode === 'product' && prod && Math.round((Number(f.v.qty) || 1) * (toAgorot(f.v.price) ?? prod.price)) === amount
        ? { description: prod.name, quantity: Number(f.v.qty) || 1, unit_price: toAgorot(f.v.price) ?? prod.price }
        : { description: f.v.description, quantity: 1, unit_price: amount }
    setCharged({ id: created.id, amount, projectId: f.v.project_id || null, lines: [line] })
  })
  if (charged && issue) return <DocumentForm clientId={clientId} projectId={charged.projectId} type="payment_request" lines={charged.lines} chargeIds={[charged.id]} onClose={onClose} onDone={onClose} />
  if (charged) return (
    <Modal title="החיוב נרשם" onClose={onClose}>
      <p style={{ marginTop: 0 }}>נרשם חיוב של <b className="num">{money(charged.amount)}</b>. הוא כבר מופיע ביתרה לגבייה.</p>
      <p className="mute">להפיק עליו דרישת תשלום בסאמיט ולשלוח ללקוח?</p>
      <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn ghost" type="button" onClick={onClose}>לא עכשיו</button>
        <button className="btn primary" type="button" onClick={() => setIssue(true)}>הפקת דרישת תשלום</button>
      </div>
    </Modal>
  )
  const setMode = (mode: 'time' | 'product' | 'manual') => f.setV(s => ({ ...s, mode, amount: '', description: '' }))
  return (
    <Modal title="חיוב לקוח" onClose={onClose}>
      <FormShell onSubmit={save} busy={f.busy} error={f.error} onCancel={onClose} submit="חיוב">
        <ProjectSelect clientId={clientId} value={f.v.project_id} onChange={v => { setPicked(true); f.setV(s => ({ ...s, project_id: v })) }} />
        <div className="seg" style={{ marginBottom: 12 }}>
          <button type="button" aria-pressed={f.v.mode === 'time'} onClick={() => setMode('time')}>מתוך השעות שנרשמו</button>
          <button type="button" aria-pressed={f.v.mode === 'product'} onClick={() => setMode('product')}>מהמחירון</button>
          <button type="button" aria-pressed={f.v.mode === 'manual'} onClick={() => setMode('manual')}>חיוב ידני</button>
        </div>
        {f.v.mode === 'time' && pv && (
          <p className="mute" style={{ marginTop: 0 }}>
            {BILLING_MODES[pv.mode]} · שעות פתוחות לחיוב: <b>{hours(pv.seconds)}</b>
            {pv.mode === 'hourly' && pv.billed_seconds !== pv.seconds && <> (אחרי עיגול: <b>{hours(pv.billed_seconds)}</b>)</>}
            {pv.mode === 'hourly' && <> · תעריף {money(pv.rate)}</>}
          </p>
        )}
        {f.v.mode === 'time' && pv?.mode === 'per_song' && (
          <label className="field"><span>כמה שירים</span><input inputMode="numeric" value={f.v.songs} onChange={f.set('songs')} /></label>
        )}
        {f.v.mode === 'time' && pv?.mode === 'per_song' && !pv.rate && (
          <p className="form-err" style={{ marginTop: 0 }}>לא נקבע מחיר לשיר. קובעים אותו בעריכת הפרויקט או בהגדרות, או כותבים כאן את הסכום.</p>
        )}
        {f.v.mode === 'product' && (prods.data?.length ? (
          <>
            <label className="field"><span>פריט</span>
              <select value={f.v.product_id} onChange={e => { const p = prods.data!.find(x => x.id === e.target.value); f.setV(s => ({ ...s, product_id: e.target.value, price: fromAgorot(p?.price) })) }}>
                <option value="" disabled>בחרו מהמחירון</option>
                {prods.data.map(p => <option key={p.id} value={p.id}>{p.name} · {money(p.price)} {PRODUCT_UNITS[p.unit].label}</option>)}
              </select>
            </label>
            {prod && <div className="fields2">
              <label className="field"><span>כמות ({PRODUCT_UNITS[prod.unit].per})</span><input inputMode="decimal" value={f.v.qty} onChange={f.set('qty')} /></label>
              <label className="field"><span>מחיר ליחידה (₪)</span><input inputMode="decimal" value={f.v.price} onChange={f.set('price')} /></label>
            </div>}
          </>
        ) : <p className="mute" style={{ marginTop: 0 }}>המחירון ריק. מוסיפים פריטים במסך ההגדרות.</p>)}
        <div className="fields2">
          <label className="field"><span>סכום (₪)</span><input inputMode="decimal" value={f.v.amount} onChange={f.set('amount')} /></label>
          <label className="field"><span>תיאור</span><input value={f.v.description} onChange={f.set('description')} /></label>
        </div>
      </FormShell>
    </Modal>
  )
}

// ---------------- עריכת חיוב קיים ----------------
export function ChargeEditForm({ charge, onClose }: { charge: Charge; onClose(): void }) {
  const { bump, toast } = useStore()
  const f = useForm({ project_id: charge.project_id ?? '', amount: fromAgorot(charge.amount), description: charge.description, charged_at: toLocalInput(charge.charged_at) })
  const save = () => f.run(async () => {
    const amount = toAgorot(f.v.amount)
    if (amount == null) throw new ApiError('צריך סכום', 400)
    if (!f.v.description.trim()) throw new ApiError('צריך תיאור', 400)
    await api.patch(`/charges/${charge.id}`, { project_id: f.v.project_id || null, amount, description: f.v.description, charged_at: fromLocalInput(f.v.charged_at) })
    bump(); toast('החיוב עודכן'); onClose()
  })
  return (
    <Modal title="עריכת חיוב" onClose={onClose}>
      <FormShell onSubmit={save} busy={f.busy} error={f.error} onCancel={onClose}>
        <ProjectSelect clientId={charge.client_id} value={f.v.project_id} onChange={v => f.setV(s => ({ ...s, project_id: v }))} />
        <div className="fields2">
          <label className="field"><span>סכום (₪)</span><input inputMode="decimal" value={f.v.amount} onChange={f.set('amount')} /></label>
          <label className="field"><span>תיאור</span><input value={f.v.description} onChange={f.set('description')} /></label>
        </div>
        <label className="field"><span>מתי</span><input type="datetime-local" value={f.v.charged_at} onChange={f.set('charged_at')} /></label>
      </FormShell>
    </Modal>
  )
}

// ---------------- תור ----------------
type Guest = { id: string; name: string; email: string | null; sent?: boolean }
/** "id|שם|מייל|נשלח;..." מהשרת → רשימה */
const parseGuests = (g: string | null | undefined): Guest[] => (g ?? '').split(';').filter(Boolean).map(x => { const [id, name, email, sent] = x.split('|'); return { id, name, email: email || null, sent: !!sent } })

export function AppointmentForm({ appt, clientId, projectId, trackId, guests: guests0, title: title0, start, end, onClose }: {
  appt?: Appointment; clientId?: string; projectId?: string; trackId?: string; guests?: Guest[]; title?: string; start?: Date; end?: Date; onClose(): void
}) {
  const { bump, toast } = useStore()
  const mail = useData<{ configured: boolean }>('/email')
  const s0 = appt ? new Date(appt.starts_at) : (start ?? nextHour())
  const dur = appt ? (Date.parse(appt.ends_at) - Date.parse(appt.starts_at)) / 60000 : start && end ? Math.round((end.getTime() - start.getTime()) / 60000) : 180
  const f = useForm({ client_id: appt?.client_id ?? clientId ?? '', project_id: appt?.project_id ?? projectId ?? '', track_id: appt?.track_id ?? trackId ?? '', title: appt?.title ?? title0 ?? '', kind: appt?.kind ?? 'recording', starts: toLocalInput(s0), minutes: String(dur), notes: appt?.notes ?? '', send: true })
  const clients = useData<ClientSummary[]>('/clients')
  const client = clients.data?.find(c => c.id === f.v.client_id)
  // תור חדש: ברירת המחדל היא הפרויקט הפעיל של הלקוח. בעריכה נשאר מה שנשמר
  const [picked, setPicked] = useState(!!appt || !!projectId)
  // מוזמנים מאנשי הקשר (אמני הרצועה ועוד). מקבלים זימון ליומן כמו הלקוח
  const [guests, setGuests] = useState<Guest[]>(appt ? parseGuests(appt.guests) : guests0 ?? [])
  const proj = useData<{ tracks: Track[] }>(f.v.project_id ? `/projects/${f.v.project_id}` : null)
  const trackList = proj.data?.tracks ?? []
  const pickTrack = (id: string) => {
    const t = trackList.find(x => x.id === id)
    f.setV(s => ({ ...s, track_id: id, title: !s.title || trackList.some(x => x.title === s.title) ? (t?.title ?? '') : s.title }))
    // האמנים של הרצועה נכנסים למוזמנים
    if (t) setGuests(g => [...g, ...t.artists.filter(a => !g.some(x => x.id === a.id)).map(a => ({ id: a.id, name: a.name, email: a.email }))])
  }
  useDefaultProject(f.v.client_id, id => { if (!picked) f.setV(s => (s.project_id ? s : { ...s, project_id: id })) })
  // לקוח שהתחלף בתור מקבל זימון חדש לכתובת שלו, לא לכתובת של הלקוח הקודם
  const sameClient = !appt || f.v.client_id === (appt.client_id ?? '')
  const email = (sameClient ? appt?.invite_email : null) ?? client?.email ?? null
  const guestMails = guests.filter(g => g.email)
  const recipients = [...(email ? [email] : []), ...guestMails.map(g => g.name)]
  const canMail = !!mail.data?.configured && recipients.length > 0
  const invited = (!!appt?.invite_sent_at && sameClient) || guests.some(g => g.sent)
  let mailFailed = false
  const send = async (id: string, kind: 'invite' | 'update' | 'cancel', only_new = false) => {
    try { const r = await api.post<{ to: string }>(`/appointments/${id}/send`, { kind, only_new }); return r.to }
    catch (e) { mailFailed = true; toast(e instanceof ApiError ? `התור נשמר, אבל המייל לא נשלח: ${e.message}` : 'המייל לא נשלח', true); return null }
  }
  const save = () => f.run(async () => {
    const starts = fromLocalInput(f.v.starts), mins = Number(f.v.minutes)
    if (!(mins > 0)) throw new ApiError('משך לא תקין', 400)
    const pid = (f.v.client_id && f.v.project_id) || null
    const body = { client_id: f.v.client_id || null, project_id: pid, track_id: (pid && f.v.track_id) || null, contact_ids: guests.map(g => g.id), title: f.v.title || null, kind: f.v.kind, starts_at: starts, ends_at: new Date(Date.parse(starts) + mins * 60000).toISOString(), notes: f.v.notes || null }
    if (appt) {
      await api.patch(`/appointments/${appt.id}`, body)
      const moved = body.starts_at !== new Date(appt.starts_at).toISOString() || body.ends_at !== new Date(appt.ends_at).toISOString()
      // מועד שזז: עדכון לכולם. מוזמן חדש בלי שינוי מועד: זימון רק לו
      const fresh = guests.some(g => g.email && !g.sent) && invited
      const to = invited && moved && f.v.send && canMail ? await send(appt.id, 'update')
        : fresh && f.v.send && canMail ? await send(appt.id, 'invite', true) : null
      if (!mailFailed) toast(to ? `התור עודכן ונשלח עדכון ל-${to}` : 'התור עודכן')
    } else {
      const r = await api.post<{ id: string }>('/appointments', body)
      const to = f.v.send && canMail ? await send(r.id, 'invite') : null
      if (!mailFailed) toast(['התור נקבע', to ? `זימון נשלח ל-${to}` : ''].filter(Boolean).join('. '))
    }
    bump(); onClose()
  })
  const cancel = () => f.run(async () => {
    await api.patch(`/appointments/${appt!.id}`, { status: 'cancelled' })
    const to = invited && f.v.send && canMail ? await send(appt!.id, 'cancel') : null
    if (!mailFailed) toast(to ? `התור בוטל והודעה נשלחה ל-${to}` : 'התור בוטל'); bump(); onClose()
  })
  const remove = () => {
    if (!confirm('למחוק את התור לגמרי? אי אפשר לשחזר אותו.')) return
    f.run(async () => {
      // אם ללקוח נשלח זימון, קודם מודיעים לו שהתור בוטל (כדי שלא יישאר אצלו ביומן)
      const to = invited && appt!.status === 'scheduled' && f.v.send && canMail ? await send(appt!.id, 'cancel') : null
      await api.del(`/appointments/${appt!.id}`)
      if (!mailFailed) toast(to ? `התור נמחק והודעת ביטול נשלחה ל-${to}` : 'התור נמחק'); bump(); onClose()
    })
  }
  const restore = () => f.run(async () => {
    await api.patch(`/appointments/${appt!.id}`, { status: 'scheduled' })
    toast('התור הוחזר'); bump(); onClose()
  })
  const sendNow = () => f.run(async () => {
    const r = await api.post<{ to: string }>(`/appointments/${appt!.id}/send`, { kind: invited ? 'update' : 'invite' })
    toast(`${invited ? 'עדכון' : 'זימון'} נשלח ל-${r.to}`); bump(); onClose()
  })
  return (
    <Modal title={appt ? 'עריכת תור' : 'תור חדש'} onClose={onClose}>
      <FormShell onSubmit={save} busy={f.busy} error={f.error} onCancel={onClose}
        extra={appt && <>
          {appt.status === 'scheduled' ? <button className="btn small danger" type="button" onClick={cancel}>ביטול התור</button>
            : appt.status === 'cancelled' ? <button className="btn small" type="button" onClick={restore}>החזרת התור</button> : null}
          <button className="btn small danger" type="button" disabled={f.busy} onClick={remove}>מחיקה</button>
        </>}>
        <ClientSelect value={f.v.client_id} onChange={v => { setPicked(false); f.setV(s => ({ ...s, client_id: v, project_id: '' })) }} allowNone="בלי לקוח (תור אישי)" />
        <ProjectSelect clientId={f.v.client_id} any value={f.v.project_id} onChange={(v, cid) => { setPicked(true); f.setV(s => ({ ...s, project_id: v, track_id: '', client_id: cid ?? s.client_id })) }} />
        {f.v.project_id && trackList.length > 0 && <div className="field"><span>פריט (שיר, פרק)</span>
          <Combo items={trackList.map((t, i) => ({ id: t.id, label: `${i + 1}. ${t.title}`, sub: t.artists.map(a => a.name).join(', ') || null }))} value={f.v.track_id}
            onChange={id => id ? pickTrack(id) : f.setV(s => ({ ...s, track_id: '' }))} none="בלי פריט מסוים" placeholder="הקלידו שם פריט…" ariaLabel="פריט" />
        </div>}
        <div className="field"><span>מוזמנים (מקבלים זימון ליומן)</span>
          <div className="chips">
            {guests.map(g => <span key={g.id} className="achip"><span className="achip-main static"><span>{g.name}</span>{!g.email && <span className="achip-warn">בלי מייל</span>}</span>
              <button type="button" className="achip-x" aria-label={`הסרת ${g.name}`} onClick={() => setGuests(x => x.filter(y => y.id !== g.id))}>×</button></span>)}
            <div className="track-add-artist"><ContactPicker skip={guests.map(g => g.id)} placeholder="+ אמן או איש קשר" ariaLabel="הוספת מוזמן"
              onPick={c => setGuests(x => [...x, { id: c.id, name: c.name, email: c.email }])} /></div>
          </div>
        </div>
        <div className="fields2">
          <label className="field"><span>מתי</span><input type="datetime-local" value={f.v.starts} onChange={f.set('starts')} /></label>
          <label className="field"><span>משך (דקות)</span>
            <select value={f.v.minutes} onChange={f.set('minutes')}>
              {[30, 60, 90, 120, 180, 240, 300, 360, 480].map(m => <option key={m} value={m}>{m < 60 ? `${m} דק׳` : `${m / 60} שעות`}</option>)}
              {![30, 60, 90, 120, 180, 240, 300, 360, 480].includes(Number(f.v.minutes)) && <option value={f.v.minutes}>{f.v.minutes} דק׳</option>}
            </select>
          </label>
          <label className="field"><span>סוג</span>
            <select value={f.v.kind} onChange={f.set('kind')}>{kindOptions(f.v.kind)}</select>
          </label>
          <label className="field"><span>כותרת (לא חובה)</span><input value={f.v.title} onChange={f.set('title')} placeholder="למשל: ווקאל לסינגל" /></label>
        </div>
        <label className="field"><span>הערות</span><textarea value={f.v.notes} onChange={f.set('notes')} /></label>
        {(f.v.client_id || guests.length > 0) && (
          <div className="invite-box">
            {!mail.data?.configured ? <span className="mute">זימון במייל: צריך לחבר את תיבת המייל במסך ההגדרות.</span>
              : !recipients.length ? <span className="mute">{guests.length ? 'למוזמנים וללקוח אין מייל. לחיצה על שם איש קשר בפרויקט מאפשרת להוסיף מייל.' : 'ללקוח אין מייל. מוסיפים אותו בכרטיס הלקוח ואז אפשר לשלוח זימון.'}</span>
                : <>
                  {invited && <span className="pill ok">זימון נשלח{appt?.invite_email ? ` ל-${appt.invite_email}` : ''}{guests.some(g => g.sent) ? ` · ${guests.filter(g => g.sent).map(g => g.name).join(', ')}` : ''}</span>}
                  {appt?.reminder_sent_at && <span className="pill">תזכורת נשלחה</span>}
                  <label className="check"><input type="checkbox" checked={f.v.send} onChange={f.set('send')} />
                    {!appt ? `לשלוח זימון ליומן ל: ${recipients.join(', ')}` : invited ? 'לשלוח עדכון למוזמנים אם המועד משתנה או מתבטל' : `לשלוח זימון ל: ${recipients.join(', ')}`}</label>
                  {appt && appt.status === 'scheduled' && <button className="btn small" type="button" disabled={f.busy} onClick={sendNow}>{invited ? 'שליחה חוזרת עכשיו' : 'שליחת זימון עכשיו'}</button>}
                </>}
          </div>
        )}
      </FormShell>
    </Modal>
  )
}
function nextHour() { const d = new Date(); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1); return d }

// ---------------- הוצאה ----------------
export function ExpenseForm({ expense, onClose }: { expense?: Expense; onClose(): void }) {
  const { bump, toast } = useStore()
  const f = useForm(expense
    ? { category: expense.category as string, vendor: expense.vendor ?? '', amount: fromAgorot(expense.amount), vat_amount: fromAgorot(expense.vat_amount), spent_at: toLocalInput(expense.spent_at), notes: expense.notes ?? '' }
    : { category: 'equipment', vendor: '', amount: '', vat_amount: '', spent_at: toLocalInput(new Date()), notes: '' })
  const save = () => f.run(async () => {
    const amount = toAgorot(f.v.amount)
    if (!amount) throw new ApiError('צריך סכום', 400)
    const body = { category: f.v.category, vendor: f.v.vendor || null, amount, vat_amount: toAgorot(f.v.vat_amount), spent_at: fromLocalInput(f.v.spent_at), notes: f.v.notes || null }
    if (expense) await api.patch(`/expenses/${expense.id}`, body); else await api.post('/expenses', body)
    bump(); toast(expense ? 'ההוצאה עודכנה' : `נרשמה הוצאה של ${money(amount)}`); onClose()
  })
  return (
    <Modal title={expense ? 'עריכת הוצאה' : 'הוצאה חדשה'} onClose={onClose}>
      <FormShell onSubmit={save} busy={f.busy} error={f.error} onCancel={onClose}>
        <div className="fields2">
          <label className="field"><span>קטגוריה</span>
            <select value={f.v.category} onChange={f.set('category')}>{Object.entries(EXPENSE_CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
          <label className="field"><span>ספק</span><input value={f.v.vendor} onChange={f.set('vendor')} /></label>
          <label className="field"><span>סכום כולל (₪)</span><input inputMode="decimal" value={f.v.amount} onChange={f.set('amount')} /></label>
          <label className="field"><span>מתוכו מע״מ (₪)</span><input inputMode="decimal" value={f.v.vat_amount} onChange={f.set('vat_amount')} /></label>
        </div>
        <label className="field"><span>מתי</span><input type="datetime-local" value={f.v.spent_at} onChange={f.set('spent_at')} /></label>
        <label className="field"><span>הערה</span><input value={f.v.notes} onChange={f.set('notes')} /></label>
      </FormShell>
    </Modal>
  )
}

// ---------------- סשן שהיה (בלי שעון) ----------------
/** הוספה או עריכה של סשן ביד: שם, תאריך, שעה, משך וסוג. גם לסשן שכבר היה ולא הפעילו בו שעון */
export function ManualTimeForm({ clientId, entry, onClose }: { clientId: string; entry?: TimeEntry; onClose(): void }) {
  const { bump, toast } = useStore()
  const mins0 = entry ? Math.max(1, Math.round(entrySeconds(entry) / 60)) : 60
  const [d0, t0] = toLocalInput(entry ? entry.started_at : new Date(Date.now() - 3600e3)).split('T')
  const f = useForm({
    project_id: entry?.project_id ?? '', track_id: entry?.track_id ?? '', kind: (entry?.kind ?? 'recording') as string,
    day: d0, at: entry ? t0 : t0.slice(0, 3) + '00', hrs: String(Math.floor(mins0 / 60)), mins: String(mins0 % 60), notes: entry?.notes ?? '', title: entry?.title ?? '',
  })
  // מציגים מראש לאיזה פרויקט הסשן ייכנס. "בלי פרויקט" שנבחר במפורש נשמר כך
  const [picked, setPicked] = useState(!!entry)
  useDefaultProject(clientId, id => { if (!picked) f.setV(s => (s.project_id ? s : { ...s, project_id: id })) })
  const proj = useData<{ tracks: Track[] }>(f.v.project_id ? `/projects/${f.v.project_id}` : null)
  const trackList = proj.data?.tracks ?? []
  const kinds = WORK_PICK.includes(f.v.kind as never) ? WORK_PICK : [...WORK_PICK, f.v.kind as never]
  const save = () => f.run(async () => {
    const h = Number(f.v.hrs || 0), m = Number(f.v.mins || 0)
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0) throw new ApiError('משך: שעות ודקות במספרים שלמים', 400)
    const minutes = h * 60 + m
    if (minutes < 1) throw new ApiError('כמה זמן נמשך הסשן?', 400)
    if (minutes > 24 * 60) throw new ApiError('סשן אחד עד 24 שעות', 400)
    const pid = f.v.project_id || null
    const body = { project_id: pid, track_id: (pid && f.v.track_id) || null, kind: f.v.kind, started_at: fromLocalInput(`${f.v.day}T${f.v.at}`), minutes, notes: f.v.notes || null, title: f.v.title.trim() || null }
    if (entry) {
      // בעריכה שולחים רק מה שהשתנה: בסשן שכבר חויב אפשר לשנות כותרת ופריט בלי לגעת בזמנים
      const ch: Record<string, unknown> = {}
      if (body.project_id !== (entry.project_id ?? null)) ch.project_id = body.project_id
      if (body.track_id !== (entry.track_id ?? null)) ch.track_id = body.track_id
      if (body.kind !== entry.kind) ch.kind = body.kind
      if (f.v.day !== d0 || f.v.at !== t0) ch.started_at = body.started_at
      if (minutes !== mins0) ch.minutes = minutes
      if (body.notes !== (entry.notes ?? null)) ch.notes = body.notes
      if (body.title !== (entry.title ?? null)) ch.title = body.title
      if (Object.keys(ch).length) await api.patch(`/time/${entry.id}`, ch)
    } else await api.post('/time', { ...body, client_id: clientId })
    bump(); toast(entry ? 'הסשן עודכן' : `הסשן נוסף: ${workKind(f.v.kind as never).label}, ${h ? `${h} שע׳ ` : ''}${m ? `${m} דק׳` : ''}`.trim()); onClose()
  })
  return (
    <Modal title={entry ? 'עריכת סשן' : 'הוספת סשן שהיה'} onClose={onClose}>
      <FormShell onSubmit={save} busy={f.busy} error={f.error} onCancel={onClose}>
        {entry?.charge_id && <p className="mute" style={{ margin: 0 }}>הסשן כבר חויב: אפשר לשנות כותרת ופריט. כדי לשנות זמנים, סוג או פרויקט, מוחקים קודם את החיוב.</p>}
        {!entry && <p className="mute" style={{ margin: 0 }}>לסשן שכבר היה ולא הפעלתם בו שעון. הוא נכנס לרשימת הסשנים של הלקוח כמו סשן שנרשם בשעון.</p>}
        <div className="field"><span>סוג</span>
          <div className="seg" role="group" aria-label="סוג הסשן">
            {kinds.map(k => <button key={k} type="button" aria-pressed={f.v.kind === k} onClick={() => f.setV(s => ({ ...s, kind: k }))}>{workKind(k).label}</button>)}
          </div>
        </div>
        <label className="field"><span>שם הסשן</span><input value={f.v.title} maxLength={160} onChange={f.set('title')} placeholder="למשל: עריכת ווקאל לשיר 3" /></label>
        <div className="fields2">
          <label className="field"><span>תאריך</span><input type="date" required value={f.v.day} onChange={f.set('day')} /></label>
          <label className="field"><span>שעת התחלה</span><input type="time" required value={f.v.at} onChange={f.set('at')} /></label>
          <label className="field"><span>משך: שעות</span><input type="number" min={0} max={24} inputMode="numeric" value={f.v.hrs} onChange={f.set('hrs')} /></label>
          <label className="field"><span>ודקות</span><input type="number" min={0} max={59} step={5} inputMode="numeric" value={f.v.mins} onChange={f.set('mins')} /></label>
        </div>
        <ProjectSelect clientId={clientId} value={f.v.project_id} onChange={v => { setPicked(true); f.setV(s => ({ ...s, project_id: v, track_id: '' })) }} />
        {trackList.length > 0 && <label className="field"><span>פריט</span>
          <select value={f.v.track_id} onChange={f.set('track_id')}>
            <option value="">בלי פריט</option>
            {trackList.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </label>}
        <label className="field"><span>הערה</span><input value={f.v.notes} onChange={f.set('notes')} /></label>
      </FormShell>
    </Modal>
  )
}

// ---------------- תזכורת ----------------
export function ReminderForm({ clientId, onClose }: { clientId?: string; onClose(): void }) {
  const { bump, toast } = useStore()
  const f = useForm({ text: '', client_id: clientId ?? '', due: '' })
  const save = () => f.run(async () => {
    if (!f.v.text.trim()) throw new ApiError('מה להזכיר?', 400)
    await api.post('/reminders', { text: f.v.text, client_id: f.v.client_id || null, due_at: f.v.due ? fromLocalInput(f.v.due) : null })
    bump(); toast('התזכורת נשמרה'); onClose()
  })
  return (
    <Modal title="תזכורת חדשה" onClose={onClose}>
      <FormShell onSubmit={save} busy={f.busy} error={f.error} onCancel={onClose}>
        <label className="field"><span>מה להזכיר</span><input value={f.v.text} onChange={f.set('text')} /></label>
        <ClientSelect value={f.v.client_id} onChange={v => f.setV(s => ({ ...s, client_id: v }))} allowNone="כללי" />
        <label className="field"><span>עד מתי (לא חובה)</span><input type="datetime-local" value={f.v.due} onChange={f.set('due')} /></label>
      </FormShell>
    </Modal>
  )
}
