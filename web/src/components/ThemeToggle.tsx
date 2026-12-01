import { useEffect, useState } from 'react'

// מצב כהה/בהיר. הבחירה נשמרת בדפדפן (localStorage).
// ב-index.html יש סקריפט קטן שמחיל את הבחירה עוד לפני ש-React עולה, כדי שלא יהבהב.
export type Theme = 'dark' | 'light'
const KEY = 'theme'
const META: Record<Theme, string> = { dark: '#0b0a0c', light: '#f4efe6' }

function current(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

function apply(t: Theme) {
  document.documentElement.dataset.theme = t
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META[t])
  try { localStorage.setItem(KEY, t) } catch { /* מצב פרטי */ }
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(current)
  useEffect(() => { apply(theme) }, [theme])
  const next: Theme = theme === 'dark' ? 'light' : 'dark'
  const label = next === 'light' ? 'מעבר למצב בהיר' : 'מעבר למצב כהה'
  return (
    <button type="button" className="theme-btn" onClick={() => setTheme(next)} aria-label={label} title={label}>
      {theme === 'dark' ? <Sun /> : <Moon />}
    </button>
  )
}

// במצב כהה מוצגת שמש (לחיצה = בהיר), ובמצב בהיר ירח
function Sun() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" />
    </svg>
  )
}
function Moon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z" />
    </svg>
  )
}
