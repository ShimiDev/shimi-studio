// הלוגו של הלקוח כטקסטורה להדפס על החולצה של הדמות.
// התמונה נטענת פעם אחת. כשהיא מוכנה, כל מי שמחכה מקבל עדכון וכל תמונות הדמויות מצטיירות מחדש.
import * as THREE from 'three'
import { useSyncExternalStore } from 'react'
import { lookFromName } from './character'

/** מה שצריך כדי לצייר דמות של לקוח */
export interface AvaClient {
  color_a: string
  color_b: string
  is_group: number | null
  name?: string | null
  id?: string | null
  logo_at?: string | null
  /** לוגו שעוד לא נשמר (תצוגה בטופס). null = בלי לוגו גם אם יש שמור */
  logo?: string | null
}

export function logoUrl(c: AvaClient): string | null {
  if (c.logo !== undefined) return c.logo
  return c.id && c.logo_at ? `/api/clients/${c.id}/logo?v=${encodeURIComponent(c.logo_at)}` : null
}
export function lookOf(c: AvaClient): number { return lookFromName(c.name || '') }
/** שלושת חברי ההרכב נראים שונים זה מזה */
export function memberLook(c: AvaClient, i: number): number { return i === 0 || !c.is_group ? lookOf(c) : lookFromName(`${c.name || ''}#${i}`) }

const imgs = new Map<string, HTMLImageElement | 'loading' | 'failed'>()
const texs = new Map<string, THREE.Texture>()
const waiters = new Map<string, (() => void)[]>()
let version = 0
const subs = new Set<() => void>()
const notify = () => { version++; subs.forEach(f => f()) }

/** מתעדכן כשלוגו נוסף נטען, כדי שהכרטיסים יציגו אותו על החולצה */
export function useLogoVersion(): number {
  return useSyncExternalStore(f => { subs.add(f); return () => subs.delete(f) }, () => version)
}

function lum(r: number, g: number, b: number) { return (.2126 * r + .7152 * g + .0722 * b) / 255 }

/** ציור הלוגו על בד שקוף, ברוחב ההדפס. לוגו כהה על חולצה כהה (או בהיר על בהירה) מקבל מדבקה עגולה ברקע כדי שייראה */
function paint(img: HTMLImageElement, shirt: string): THREE.Texture {
  const W = 512, H = 340 // באותו יחס כמו אזור ההדפס על החזה (קשת ברוחב ~.47, גובה .32), כדי שהלוגו לא יימתח
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H
  const x = cv.getContext('2d')!
  const iw = img.naturalWidth || 256, ih = img.naturalHeight || 256
  // בודקים את הבהירות של הלוגו ואם יש לו שקיפות
  const probe = document.createElement('canvas'); probe.width = probe.height = 48
  const px = probe.getContext('2d')!; px.drawImage(img, 0, 0, 48, 48)
  let sum = 0, n = 0, clear = 0
  const d = px.getImageData(0, 0, 48, 48).data
  for (let i = 0; i < d.length; i += 4) { if (d[i + 3] > 128) { sum += lum(d[i], d[i + 1], d[i + 2]); n++ } else clear++ }
  const logoL = n ? sum / n : .5
  const c = new THREE.Color(shirt), shirtL = lum(c.r * 255, c.g * 255, c.b * 255)
  const needsPatch = clear > 48 * 48 * .08 && Math.abs(logoL - shirtL) < .3
  const k = Math.min(H * (needsPatch ? .8 : .98) / ih, W * (needsPatch ? .72 : .8) / iw), w = iw * k, h = ih * k
  const cx = W / 2, cy = H / 2
  if (needsPatch) {
    x.fillStyle = shirtL < .5 ? '#f6f4ef' : '#1b1830'
    x.beginPath(); x.roundRect(cx - w / 2 - H * .08, cy - h / 2 - H * .08, w + H * .16, h + H * .16, H * .14); x.fill()
  }
  x.save(); x.translate(cx, cy)
  if (!needsPatch && clear < 48 * 48 * .08) {
    // לוגו מלבני אטום: פינות מעוגלות כמו מדבקה
    const r = Math.min(w, h) * .14
    x.beginPath(); x.roundRect(-w / 2, -h / 2, w, h, r); x.clip()
  }
  x.drawImage(img, -w / 2, -h / 2, w, h)
  x.restore()
  const t = new THREE.CanvasTexture(cv)
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4
  return t
}

/** הטקסטורה של הלוגו, או null אם עוד לא נטען (ואז onReady ייקרא כשיהיה מוכן) */
export function logoTex(url: string | null, shirt: string, onReady?: () => void): THREE.Texture | null {
  if (!url) return null
  const im = imgs.get(url)
  if (im === 'failed') return null
  if (im && im !== 'loading') {
    const key = `${url}|${shirt}`
    let t = texs.get(key)
    if (!t) { t = paint(im, shirt); texs.set(key, t) }
    return t
  }
  if (onReady) waiters.set(url, [...(waiters.get(url) ?? []), onReady])
  if (!im) {
    imgs.set(url, 'loading')
    const i = new Image()
    i.decoding = 'async'
    i.onload = () => { imgs.set(url, i); const w = waiters.get(url) ?? []; waiters.delete(url); w.forEach(f => f()); notify() }
    i.onerror = () => { imgs.set(url, 'failed'); waiters.delete(url) }
    i.src = url
  }
  return null
}
