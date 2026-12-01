// רשימה נפתחת עם הקלדה לחיפוש מהיר (לקוחות, פרויקטים, סוגים).
// מקלדת: חצים לבחירה, Enter לאישור, Escape לסגירה. עובד גם במגע.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'

export interface ComboItem {
  id: string
  label: string
  /** שורה קטנה מתחת לשם, למשל שם הלקוח של פרויקט */
  sub?: string | null
  /** טקסט נוסף לחיפוש שלא מוצג (למשל שמות הפרויקטים של לקוח) */
  search?: string | null
  /** תמונה או נקודת צבע בתחילת השורה */
  lead?: ReactNode
  /** כותרת קבוצה: פריטים עם אותה קבוצה מוצגים יחד */
  group?: string
}

const norm = (s: string) => s.toLowerCase().replace(/["'׳״]/g, '').trim()

export function Combo({
  items, value, onChange, placeholder = 'הקלידו לחיפוש…', none, autoFocus, openOnFocus = false, empty = 'לא נמצא', onCreate, createLabel, ariaLabel, className,
}: {
  items: ComboItem[]
  value: string
  onChange(id: string, item: ComboItem | null): void
  placeholder?: string
  /** שורת "בלי" בראש הרשימה (ערך ריק) */
  none?: string
  autoFocus?: boolean
  openOnFocus?: boolean
  empty?: string
  /** הוספת פריט חדש מהטקסט שהוקלד */
  onCreate?(text: string): void
  createLabel?(text: string): string
  ariaLabel?: string
  className?: string
}) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const selected = items.find(i => i.id === value) ?? null
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(0)

  const shown = useMemo(() => {
    const n = norm(q)
    const words = n.split(/\s+/).filter(Boolean)
    const hit = (i: ComboItem) => { const hay = norm(`${i.label} ${i.sub ?? ''} ${i.search ?? ''}`); return words.every(w => hay.includes(w)) }
    const xs = words.length ? items.filter(hit) : items
    // שם שמתחיל במה שהוקלד עולה לראש
    if (words.length) xs.sort((a, b) => Number(norm(b.label).startsWith(n)) - Number(norm(a.label).startsWith(n)))
    return xs.slice(0, 80)
  }, [items, q])

  type Row = { kind: 'none' } | { kind: 'item'; item: ComboItem } | { kind: 'create' }
  const rows: Row[] = [
    ...(none != null && !q ? [{ kind: 'none' } as Row] : []),
    ...shown.map(item => ({ kind: 'item', item } as Row)),
    ...(onCreate && q.trim() && !items.some(i => norm(i.label) === norm(q)) ? [{ kind: 'create' } as Row] : []),
  ]

  useEffect(() => { setHi(0) }, [q, open])
  useEffect(() => { if (autoFocus) input.current?.focus() }, [autoFocus])
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) close() }
    addEventListener('pointerdown', out)
    return () => removeEventListener('pointerdown', out)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' }) }, [hi])

  const close = () => { setOpen(false); setQ('') }
  const choose = (r: Row) => {
    if (r.kind === 'none') onChange('', null)
    else if (r.kind === 'item') onChange(r.item.id, r.item)
    else onCreate?.(q.trim())
    close(); input.current?.blur()
  }
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); else setHi(h => Math.min(rows.length - 1, h + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(0, h - 1)) }
    else if (e.key === 'Enter') { if (open && rows[hi]) { e.preventDefault(); choose(rows[hi]) } }
    else if (e.key === 'Escape') { if (open) { e.preventDefault(); e.stopPropagation(); close() } }
  }

  let lastGroup: string | undefined
  return (
    <div className={`combo ${open ? 'open' : ''} ${className ?? ''}`} ref={box}>
      {selected?.lead && !open && <span className="combo-lead" aria-hidden="true">{selected.lead}</span>}
      <input
        ref={input}
        role="combobox" aria-expanded={open} aria-controls={`${id}-l`} aria-autocomplete="list" aria-label={ariaLabel}
        aria-activedescendant={open && rows[hi] ? `${id}-${hi}` : undefined}
        className={selected?.lead && !open ? 'has-lead' : ''}
        value={open ? q : selected?.label ?? ''}
        placeholder={open && selected ? selected.label : (none && !selected ? none : placeholder)}
        onChange={e => { setQ(e.target.value); setOpen(true) }}
        onFocus={() => openOnFocus && setOpen(true)}
        onClick={() => setOpen(true)}
        onKeyDown={key}
        autoComplete="off" spellCheck={false}
      />
      <span className="combo-caret" aria-hidden="true">▾</span>
      {open && (
        <ul className="combo-list" id={`${id}-l`} role="listbox" ref={list}>
          {rows.map((r, i) => {
            const head = r.kind === 'item' && r.item.group && r.item.group !== lastGroup ? r.item.group : null
            if (r.kind === 'item') lastGroup = r.item.group
            return [
              head && <li key={`g-${head}`} className="combo-group" role="presentation">{head}</li>,
              <li key={r.kind === 'item' ? r.item.id : r.kind} id={`${id}-${i}`} data-i={i} role="option"
                aria-selected={r.kind === 'item' ? r.item.id === value : r.kind === 'none' ? !value : false}
                className={`${i === hi ? 'hi' : ''} ${r.kind !== 'item' ? 'combo-extra' : ''}`}
                onPointerDown={e => e.preventDefault()} onPointerEnter={() => setHi(i)} onClick={() => choose(r)}>
                {r.kind === 'none' && <span className="mute">{none}</span>}
                {r.kind === 'create' && <span>{createLabel ? createLabel(q.trim()) : `+ הוספת "${q.trim()}"`}</span>}
                {r.kind === 'item' && <>
                  {r.item.lead && <span className="combo-lead-i">{r.item.lead}</span>}
                  <span className="combo-t"><b>{r.item.label}</b>{r.item.sub && <small>{r.item.sub}</small>}</span>
                </>}
              </li>,
            ]
          })}
          {!rows.length && <li className="combo-empty" role="presentation">{empty}</li>}
        </ul>
      )}
    </div>
  )
}
