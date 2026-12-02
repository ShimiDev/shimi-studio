// ההערות והמשימות שנכתבו בתוך סשן, מוצגות מתחת לשורה של הסשן עצמו (ולא ברשימה נפרדת)
import { stamp, time, date } from '../format'
import type { Note, Reminder } from '../../../shared/types'

/** מקבץ לפי סשן: מזהה סשן → פריטים לפי סדר הכתיבה */
export function bySession<T extends { time_entry_id?: string | null; created_at?: string }>(xs: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const x of xs) {
    if (!x.time_entry_id) continue
    const a = m.get(x.time_entry_id) ?? []
    a.push(x); m.set(x.time_entry_id, a)
  }
  for (const a of m.values()) a.sort((p, q) => (p.created_at ?? '').localeCompare(q.created_at ?? ''))
  return m
}

export function SessionNotes({ notes, tasks = [], onDelete, onToggle }: {
  notes: Note[]; tasks?: Reminder[]; onDelete?(n: Note): void; onToggle?(t: Reminder): void
}) {
  if (!notes.length && !tasks.length) return null
  return (
    <ul className="sn" aria-label="הערות מהסשן">
      {notes.map(n => <li key={n.id}>
        <span className="sn-at num" title={`${date(n.created_at)} ${time(n.created_at)}`}>{n.at_seconds != null ? stamp(n.at_seconds) : date(n.created_at)}</span>
        <span className="grow">{n.text}</span>
        {onDelete && <button className="btn small ghost" type="button" onClick={() => onDelete(n)}>מחיקה</button>}
      </li>)}
      {tasks.map(t => <li key={t.id} className={t.done_at ? 'done' : ''}>
        <span className="sn-at"><span className="pill gold">משימה</span></span>
        {onToggle
          ? <label className="grow sn-task"><input type="checkbox" checked={!!t.done_at} onChange={() => onToggle(t)} /><span>{t.text}</span></label>
          : <span className="grow">{t.text}</span>}
      </li>)}
    </ul>
  )
}
