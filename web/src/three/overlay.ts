// רנדרר אחד שקוף מעל כל המסך: מצייר את תמונות הדמויות לכרטיסים,
// ומריץ את המעבר שבו הדמות יוצאת מהכרטיס והולכת לדלת.
import * as THREE from 'three'
import { makeChar, memberColors, idlePose, walkPose, hasWebGL, REDUCED, type Char } from './character'
import { logoTex, logoUrl, memberLook, type AvaClient } from './logo'
export { useLogoVersion, type AvaClient } from './logo'

/** חברי ההרכב (או הדמות היחידה), כל אחד במראה שלו ועם הלוגו על החולצה */
function crew(c: AvaClient): Char[] {
  const url = logoUrl(c)
  return memberColors(c).map((cc, i) => makeChar(cc[0], cc[1], { look: memberLook(c, i), logo: logoTex(url, cc[0]) }))
}

let ov: { r: THREE.WebGLRenderer; scene: THREE.Scene; canvas: HTMLCanvasElement } | null = null
const cache = new Map<string, string>()

function overlay() {
  if (ov) return ov
  if (!hasWebGL()) return null
  let canvas = document.getElementById('overlay') as HTMLCanvasElement | null
  if (!canvas) {
    canvas = document.createElement('canvas'); canvas.id = 'overlay'; canvas.setAttribute('aria-hidden', 'true')
    document.body.appendChild(canvas)
  }
  try {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true })
    r.outputColorSpace = THREE.SRGBColorSpace
    const scene = new THREE.Scene()
    scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3460, 1.0))
    const dl = new THREE.DirectionalLight(0xffffff, .8); dl.position.set(2, 4, 5); scene.add(dl)
    ov = { r, scene, canvas }
  } catch { ov = null }
  return ov
}

/** תמונת הדמות (PNG כ-data URL) לכרטיס. נשמרת במטמון לפי הצבעים, המראה והלוגו.
 *  לוגו שעוד נטען: מציירים בינתיים בלעדיו, ו-useLogoVersion מרענן כשהוא מוכן */
export function avatar(c: AvaClient): string {
  const url = logoUrl(c)
  const ready = !url || !!logoTex(url, c.color_a)
  const key = `${c.color_a}|${c.color_b}|${c.is_group ? 1 : 0}|${c.name ?? ''}|${ready ? url ?? '' : ''}`
  const hit = cache.get(key)
  if (hit) return hit
  const o = overlay()
  if (!o) return ''
  const members = crew(c)
  const cam = new THREE.OrthographicCamera(-.72, .72, .8, -.64, -10, 20)
  cam.position.set(0, .7, 6); cam.lookAt(0, .7, 0)
  o.r.setPixelRatio(1); o.r.setSize(180, 180, false)
  const grp = new THREE.Group(); o.scene.add(grp)
  if (c.is_group) {
    members.forEach((ch, i) => {
      const x = [-.4, 0, .4][i]
      ch.scale.setScalar(i === 1 ? .78 : .68); ch.position.set(x, i === 1 ? -.12 : -.02, i === 1 ? .3 : 0); ch.rotation.y = -x * .9
      idlePose(ch, i, false)
      if (i === 1) { ch.userData.arms[1].rotation.x = -1.9; ch.userData.arms[1].rotation.z = .4 }
      grp.add(ch)
    })
  } else {
    const ch = members[0]; ch.rotation.y = -.32; ch.position.y = -.05; idlePose(ch, 0, false)
    ch.userData.arms[1].rotation.x = -1.9; ch.userData.arms[1].rotation.z = .4 // מנופף
    grp.add(ch)
  }
  o.r.render(o.scene, cam)
  o.scene.remove(grp)
  const png = o.canvas.toDataURL('image/png')
  if (cache.size > 300) cache.clear()
  cache.set(key, png)
  return png
}


/** איפה מתרחשת ההליכה: בתוך הכרטיס (area), או על כל המסך כשאין כרטיס */
function stage(o: NonNullable<ReturnType<typeof overlay>>, avaEl: HTMLElement, c: AvaClient, door: HTMLElement, area?: HTMLElement | null) {
  const W = window.innerWidth, H = window.innerHeight
  const cr = avaEl.getBoundingClientRect()
  o.canvas.style.display = 'block'
  o.r.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); o.r.setSize(W, H, false)
  const cam = new THREE.OrthographicCamera(0, W, H, 0, -1000, 1000); cam.position.z = 500
  const sx = cr.left + cr.width / 2, sy = H - (cr.top + cr.height * .95)
  if (area) {
    // הכל קורה בתוך הכרטיס: הקנבס נחתך לגבולות הכרטיס, והדלת הקטנה בקצה השמאלי שלו
    const a = area.getBoundingClientRect()
    o.canvas.style.clipPath = `inset(${a.top}px ${W - a.right}px ${H - a.bottom}px ${a.left}px round 16px)`
    door.classList.add('in-card')
    const dw = 44, dh = Math.min(68, a.height - 22)
    door.style.width = dw + 'px'; door.style.height = dh + 'px'
    door.style.left = (a.left + 14) + 'px'; door.style.top = (a.bottom - 10 - dh) + 'px'
    const scale = Math.max(26, Math.min(44, a.height * .3)) * (c.is_group ? .8 : 1)
    return { cam, sx, sy, dx: a.left + 14 + dw / 2, dy: H - (a.bottom - 12), scale, speed: 3.2 }
  }
  o.canvas.style.clipPath = ''
  door.classList.remove('in-card'); door.style.width = ''; door.style.height = ''
  const scale = Math.max(60, Math.min(90, W / 14)) * (c.is_group ? .8 : 1)
  const dx = Math.max(70, W * .08)
  const dy = Math.min(H - 60, Math.max(140, H * .35))
  door.style.left = (dx - 42) + 'px'; door.style.top = (H - dy - 122) + 'px'
  return { cam, sx, sy, dx, dy, scale, speed: 2.2 }
}
function unstage(o: NonNullable<ReturnType<typeof overlay>>, door: HTMLElement) {
  o.r.clear(); o.canvas.style.display = 'none'; o.canvas.style.clipPath = ''
  door.classList.remove('on')
  setTimeout(() => { door.classList.remove('in-card'); door.style.width = ''; door.style.height = '' }, 400)
}

/**
 * המעבר: הדמות קופצת מהכרטיס, הולכת לדלת זוהרת ונכנסת. כשנגמר, onDone.
 * בלי WebGL או עם "הפחתת תנועה" עוברים ישר.
 */
export function walkOut(avaEl: HTMLElement, c: AvaClient, onDone: () => void, area?: HTMLElement | null) {
  const o = overlay()
  const door = document.getElementById('door')!, flash = document.getElementById('flash')!
  if (!o || REDUCED) { onDone(); return }
  const { cam, sx, sy, dx, dy, scale, speed } = stage(o, avaEl, c, door, area)
  const ch = new THREE.Group(); o.scene.add(ch)
  const mates: Char[] = crew(c)
  mates.forEach((m, i) => { m.position.x = (i - (mates.length - 1) / 2) * .55; m.position.z = i === 1 ? .2 : 0; ch.add(m) })
  ch.scale.setScalar(scale)
  door.classList.add('on')
  const t0 = performance.now(), POP = 600, WALK = Math.max(1200, Math.min(2400, Math.hypot(sx - dx, sy - dy) * speed)), IN = 450, total = POP + WALK + IN
  const dir = dx < sx ? 1 : -1
  const f = (now: number) => {
    const el = Math.max(0, now - t0), t = now / 1000
    if (el < POP) {
      const k = el / POP, e = 1 - Math.pow(1 - k, 3)
      ch.position.set(sx, sy + Math.sin(k * Math.PI) * scale * .9, 50); ch.scale.setScalar(scale * (.35 + .65 * e)); ch.rotation.y = -e * dir
      mates.forEach((m, i) => { idlePose(m, t + i, false); m.userData.arms[0].rotation.x = m.userData.arms[1].rotation.x = -2.4 * Math.sin(k * Math.PI) })
    } else if (el < POP + WALK) {
      const k = (el - POP) / WALK, e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2
      ch.position.set(sx + (dx - sx) * e, sy + (dy - sy) * e, 50); ch.scale.setScalar(scale); ch.rotation.y = -dir * 1.15
      mates.forEach((m, i) => walkPose(m, t * 11 + i * 1.3, 1))
    } else {
      const k = Math.min(1, (el - POP - WALK) / IN)
      ch.position.set(dx - k * 10, dy + k * 8, -50); ch.scale.setScalar(scale * (1 - .5 * k)); ch.rotation.y = -Math.PI * (.4 + .6 * k)
      mates.forEach((m, i) => walkPose(m, t * 11 + i * 1.3, 1 - k))
      flash.style.opacity = String(k * .9)
    }
    o.r.render(o.scene, cam)
    if (el < total) { requestAnimationFrame(f); return }
    o.scene.remove(ch); unstage(o, door)
    onDone()
    setTimeout(() => { flash.style.opacity = '0' }, 140)
  }
  requestAnimationFrame(f)
}

/**
 * ההפך מ-walkOut: בסוף סשן הדמות יוצאת מהדלת, הולכת חזרה לכרטיס שלה ונכנסת אליו.
 */
export function walkBack(avaEl: HTMLElement, c: AvaClient, onDone: () => void, area?: HTMLElement | null) {
  const o = overlay()
  const door = document.getElementById('door'), flash = document.getElementById('flash')
  if (!o || REDUCED || !door) { onDone(); return }
  if (flash) flash.style.opacity = '0'
  const { cam, sx, sy, dx, dy, scale, speed } = stage(o, avaEl, c, door, area)
  const ch = new THREE.Group(); o.scene.add(ch)
  const mates: Char[] = crew(c)
  mates.forEach((m, i) => { m.position.x = (i - (mates.length - 1) / 2) * .55; m.position.z = i === 1 ? .2 : 0; ch.add(m) })
  door.classList.add('on')
  const t0 = performance.now(), OUT = 450, WALK = Math.max(1200, Math.min(2400, Math.hypot(sx - dx, sy - dy) * speed)), DROP = 550, total = OUT + WALK + DROP
  const dir = sx > dx ? 1 : -1
  const f = (now: number) => {
    const el = Math.max(0, now - t0), t = now / 1000
    if (el < OUT) {
      const k = el / OUT
      ch.position.set(dx + (1 - k) * 10, dy + (1 - k) * 8, 50); ch.scale.setScalar(scale * (.5 + .5 * k)); ch.rotation.y = dir * 1.15
      mates.forEach((m, i) => walkPose(m, t * 11 + i * 1.3, k))
    } else if (el < OUT + WALK) {
      const k = (el - OUT) / WALK, e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2
      ch.position.set(dx + (sx - dx) * e, dy + (sy - dy) * e, 50); ch.scale.setScalar(scale); ch.rotation.y = dir * 1.15
      mates.forEach((m, i) => walkPose(m, t * 11 + i * 1.3, 1))
      if (k > .3) door.classList.remove('on')
    } else {
      const k = Math.min(1, (el - OUT - WALK) / DROP), e = k * k
      ch.position.set(sx, sy + Math.sin(k * Math.PI) * scale * .6, 50); ch.scale.setScalar(scale * (1 - .65 * e)); ch.rotation.y = dir * 1.15 * (1 - k)
      mates.forEach((m, i) => idlePose(m, t + i, false))
    }
    o.r.render(o.scene, cam)
    if (el < total) { requestAnimationFrame(f); return }
    o.scene.remove(ch); unstage(o, door)
    onDone()
  }
  requestAnimationFrame(f)
}
