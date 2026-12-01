// כותרת לסשן (הקלטה, עריכה, מיקס): לוחצים, כותבים, Enter. אפשר לשנות בכל זמן, גם אחרי חיוב.
import { useEffect, useRef, useState } from 'react'

export function SessionTitle({ value, onSave, placeholder = '+ כותרת', className, label = 'כותרת הסשן' }: {
  value: string | null | undefined
  onSave(title: string): Promise<void> | void
  placeholder?: string
  className?: string
  label?: string
}) {
  const [edit, setEdit] = useState(false)
  const [text, setText] = useState(value ?? '')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!edit) setText(value ?? '') }, [value, edit])
  useEffect(() => { if (edit) { input.current?.focus(); input.current?.select() } }, [edit])

  const save = async () => {
    const t = text.trim()
    if (t === (value ?? '').trim()) { setEdit(false); return }
    setBusy(true)
    try { await onSave(t) } finally { setBusy(false); setEdit(false) }
  }

  if (!edit) return (
    <button type="button" className={`stitle ${value ? '' : 'empty'} ${className ?? ''}`} onClick={() => setEdit(true)}
      aria-label={value ? `${label}: ${value}. לחצו לשינוי` : `הוספת ${label}`} title={value ? 'לחצו לשינוי הכותרת' : undefined}>
      {value || placeholder}
    </button>
  )
  return (
    <input ref={input} className={`stitle-in ${className ?? ''}`} value={text} maxLength={160} disabled={busy} aria-label={label}
      placeholder="למשל: ווקאל לשיר 3"
      onChange={e => setText(e.target.value)} onBlur={save}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); save() }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setText(value ?? ''); setEdit(false) }
      }} />
  )
}
