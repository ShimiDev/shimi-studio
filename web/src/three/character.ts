// הדמות של כל לקוח: רובוט קטן בצבעים של הלקוח. מגיע ישר מהאב־טיפוס.
// בעתיד אפשר להחליף את הפונקציה הזו בטעינת מודל GLB מ-Spline או Blender.
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

export type ColorPair = [string, string]
export interface CharParts {
  legs: THREE.Group[]
  arms: THREE.Group[]
  torso: THREE.Group
  head: THREE.Group
  tip: THREE.Object3D
  trunk: THREE.Group
  logo?: THREE.Mesh
}
export type Char = THREE.Group & { userData: CharParts }

export const REDUCED = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** מראה הדמות: צורת ראש, פנים, כיסוי ראש ומבנה גוף. נגזר מהשם, כך שלכל לקוח יש מראה קבוע משלו */
export function lookFromName(name: string): number {
  let h = 2166136261
  for (const ch of name.trim()) { h ^= ch.codePointAt(0)!; h = Math.imul(h, 16777619) >>> 0 }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995) >>> 0; h ^= h >>> 15
  return h >>> 0
}
const HEADS = 4, FACES = 4, TOPS = 6, BUILDS = 3
export function lookParts(look: number) {
  return { head: look % HEADS, face: Math.floor(look / HEADS) % FACES, top: Math.floor(look / (HEADS * FACES)) % TOPS, build: Math.floor(look / (HEADS * FACES * TOPS)) % BUILDS }
}

// הטורסו: גליל מתחדד, רדיוס .25 בתחתית (y=.37) ו-.21 בראש (y=.83)
const torsoR = (y: number) => .25 - (y - .37) / .46 * .04

export function makeChar(c1: string, c2: string, opts: { phones?: boolean; look?: number; logo?: THREE.Texture | null } = {}): Char {
  const g = new THREE.Group() as Char
  const M = (c: THREE.ColorRepresentation, o: THREE.MeshPhysicalMaterialParameters = {}) =>
    new THREE.MeshPhysicalMaterial({ color: c, roughness: .38, metalness: .02, clearcoat: .6, clearcoatRoughness: .25, ...o })
  const body = M(c1), dark = M(0x1b1830, { roughness: .3 }), white = M(0xf6f4ff, { roughness: .35 }), acc = M(c2)
  const L = lookParts(opts.look ?? 0)
  const legs: THREE.Group[] = [], arms: THREE.Group[] = []
  for (const x of [-.1, .1]) {
    const lg = new THREE.Group(); lg.position.set(x, .36, 0)
    const m = new THREE.Mesh(new THREE.CylinderGeometry(.065, .07, .34, 12), dark); m.position.y = -.17; lg.add(m)
    const foot = new THREE.Mesh(new THREE.SphereGeometry(.085, 12, 8), acc); foot.scale.set(1, .6, 1.4); foot.position.set(0, -.34, .03); lg.add(foot)
    g.add(lg); legs.push(lg)
  }
  const torso = new THREE.Group(); g.add(torso)
  // מבנה גוף: רגיל, צר, רחב
  const bw = [1, .9, 1.12][L.build]
  const trunk = new THREE.Group(); trunk.scale.set(bw, 1, bw); torso.add(trunk)
  const tb = new THREE.Mesh(new THREE.CylinderGeometry(.21, .25, .46, 24), body); tb.position.y = .6; trunk.add(tb)
  const bot = new THREE.Mesh(new THREE.SphereGeometry(.25, 20, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), body); bot.position.y = .37; trunk.add(bot)
  const sh = new THREE.Mesh(new THREE.SphereGeometry(.21, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), body); sh.position.y = .83; trunk.add(sh)
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(.252, .252, .06, 20), acc); belt.position.y = .48; trunk.add(belt)
  for (const s of [-1, 1]) {
    const a = new THREE.Group(); a.position.set(.27 * s * bw, .8, 0)
    const m = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, .32, 10), body); m.position.y = -.15; a.add(m)
    const h = new THREE.Mesh(new THREE.SphereGeometry(.065, 10, 8), white); h.position.y = -.33; a.add(h)
    a.rotation.z = .12 * s; torso.add(a); arms.push(a)
  }

  const head = new THREE.Group(); head.position.y = 1.12; torso.add(head)
  // צורת הראש: עגול, קובייה מעוגלת, רחב, גבוה
  const [sx, sy, sz] = ([[1, 1, 1], [1, 1, 1], [1.14, .9, 1], [.92, 1.1, .95]] as const)[L.head]
  const skull = new THREE.Group(); skull.scale.set(sx, sy, sz); head.add(skull)
  skull.add(new THREE.Mesh(L.head === 1 ? new RoundedBoxGeometry(.47, .45, .44, 4, .13) : new THREE.SphereGeometry(.25, 24, 16), white))
  const front = L.head === 1 ? .22 : .25
  const eyeM = new THREE.MeshBasicMaterial({ color: c1 })
  // הפנים: מסך עם שתי עיניים, עין אחת גדולה, פס לד, משקפיים עגולים
  if (L.face === 2) {
    const band = new THREE.Mesh(new RoundedBoxGeometry(.38, .11, .08, 2, .035), dark); band.position.set(0, .02, front - .015); skull.add(band)
    const led = new THREE.Mesh(new RoundedBoxGeometry(.26, .035, .02, 2, .012), eyeM); led.position.set(0, .02, front + .03); skull.add(led)
  } else {
    const visor = new THREE.Mesh(new THREE.SphereGeometry(.2, 24, 12, -.9, 1.8, 1.1, .9), dark); visor.position.z = front - .18; skull.add(visor)
    if (L.face === 1) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(.06, 14, 10), eyeM); e.position.set(0, .02, front + .005); e.scale.set(1, 1, .5); skull.add(e)
      const ring = new THREE.Mesh(new THREE.TorusGeometry(.075, .012, 8, 24), acc); ring.position.set(0, .02, front + .01); skull.add(ring)
    } else {
      for (const x of [-.07, .07]) {
        const e = new THREE.Mesh(new THREE.SphereGeometry(.035, 10, 8), eyeM); e.position.set(x, .02, front + .005); e.scale.set(1, 1.3, .6); skull.add(e)
        if (L.face === 3) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(.058, .011, 8, 24), dark); ring.position.set(x, .02, front + .03); skull.add(ring)
        }
      }
      if (L.face === 3) {
        const br = new THREE.Mesh(new THREE.CylinderGeometry(.008, .008, .03, 6), dark); br.rotation.z = Math.PI / 2; br.position.set(0, .03, front + .03); skull.add(br)
      }
    }
  }
  // כיסוי ראש. tip = מה שפועם קלות כשהדמות שרה
  const topY = .25 * sy, hr = .25 * Math.max(sx, sz)
  const tip = new THREE.Group(); head.add(tip)
  const top = L.top === 4 && opts.phones ? 0 : L.top
  if (top === 0) {
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .16, 6), dark); ant.position.y = topY + .05; head.add(ant)
    tip.position.y = topY + .15
    tip.add(new THREE.Mesh(new THREE.SphereGeometry(.045, 10, 8), new THREE.MeshBasicMaterial({ color: c2 })))
  } else if (top === 1) {
    for (const s of [-1, 1]) {
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(.01, .01, .17, 6), dark); ant.position.set(.09 * s, topY + .03, 0); ant.rotation.z = -.35 * s; head.add(ant)
      const b = new THREE.Mesh(new THREE.SphereGeometry(.035, 10, 8), new THREE.MeshBasicMaterial({ color: c2 })); b.position.set(.12 * s, .02, 0); tip.add(b)
    }
    tip.position.y = topY + .1
  } else if (top === 2) {
    // רכס מוהוק
    for (let i = 0; i < 5; i++) {
      const a = -.7 + i * .35, h = .07 + .04 * Math.cos(a * 1.2)
      const fin = new THREE.Mesh(new RoundedBoxGeometry(.05, h * 2, .07, 2, .02), acc)
      fin.position.set(0, Math.cos(a) * topY * .97, Math.sin(a) * .25 * sz * .97); fin.rotation.x = a; head.add(fin)
    }
  } else if (top === 3) {
    // כובע גרב עם פונפון
    const cap = new THREE.Mesh(new THREE.SphereGeometry(.262, 24, 12, 0, Math.PI * 2, 0, Math.PI * .42), acc); cap.scale.set(sx, sy, sz); cap.position.y = .01; head.add(cap)
    const rim = new THREE.Mesh(new THREE.TorusGeometry(.245, .03, 8, 28), acc); rim.rotation.x = Math.PI / 2; rim.scale.set(sx, sz, 1); rim.position.y = .26 * sy * Math.cos(Math.PI * .42) + .01; head.add(rim)
    tip.position.y = topY + .03
    tip.add(new THREE.Mesh(new THREE.SphereGeometry(.06, 12, 10), white))
  } else if (top === 4) {
    // אוזני צלחת בצדדים
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.CylinderGeometry(.085, .06, .06, 18), acc); ear.rotation.z = Math.PI / 2; ear.position.set((hr + .01) * s, 0, 0); head.add(ear)
      const dot = new THREE.Mesh(new THREE.SphereGeometry(.025, 8, 6), new THREE.MeshBasicMaterial({ color: c1 })); dot.position.set((hr + .045) * s, 0, 0); tip.add(dot)
    }
  } else {
    // כובע מצחייה
    const cap = new THREE.Mesh(new THREE.SphereGeometry(.262, 24, 12, 0, Math.PI * 2, 0, Math.PI * .4), acc); cap.scale.set(sx, sy, sz); cap.position.y = .015; head.add(cap)
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(.16, .16, .02, 24, 1, false, -Math.PI / 2, Math.PI), acc)
    brim.scale.set(sx, 1, 1); brim.position.set(0, .26 * sy * Math.cos(Math.PI * .4) + .01, .21 * sz); head.add(brim)
    const btn = new THREE.Mesh(new THREE.SphereGeometry(.025, 8, 6), white); btn.position.y = topY + .02; head.add(btn)
  }
  if (opts.phones) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(hr + .02, .03, 8, 24, Math.PI), dark); band.position.y = .02; band.scale.y = sy; head.add(band)
    for (const s of [-1, 1]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(.1, .1, .08, 16), acc); cup.rotation.z = Math.PI / 2; cup.position.set((hr + .02) * s, 0, 0); head.add(cup)
    }
  }
  g.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true })
  g.userData = { legs, arms, torso, head, tip, trunk }
  if (opts.logo) applyLogo(g, opts.logo)
  return g
}

/** הלוגו של הלקוח מודפס על החזה של החולצה. אפשר להוסיף גם אחרי שהדמות כבר בסצנה */
export function applyLogo(ch: Char, tex: THREE.Texture) {
  const u = ch.userData
  if (u.logo) { u.trunk.remove(u.logo); (u.logo.material as THREE.Material).dispose(); u.logo.geometry.dispose() }
  const y0 = .515, y1 = .835, arc = 2.1
  const geo = new THREE.CylinderGeometry(torsoR(y1) + .004, torsoR(y0) + .004, y1 - y0, 20, 1, true, -arc / 2, arc)
  const mat = new THREE.MeshPhysicalMaterial({ map: tex, transparent: true, roughness: .5, clearcoat: .3, polygonOffset: true, polygonOffsetFactor: -2 })
  const m = new THREE.Mesh(geo, mat); m.position.y = (y0 + y1) / 2; m.renderOrder = 1
  u.trunk.add(m); u.logo = m
}

export function walkPose(ch: Char, ph: number, amt: number) {
  const u = ch.userData, s = Math.sin(ph) * amt
  u.legs[0].rotation.x = s * .7; u.legs[1].rotation.x = -s * .7
  u.arms[0].rotation.x = -s * .6; u.arms[1].rotation.x = s * .6
  u.torso.position.y = Math.abs(Math.cos(ph)) * .05 * amt
}

export function idlePose(ch: Char, t: number, sing: boolean) {
  const u = ch.userData
  u.legs[0].rotation.x = u.legs[1].rotation.x = 0
  u.arms[0].rotation.x = sing ? -.9 + Math.sin(t * 3) * .15 : Math.sin(t * 1.5) * .05
  u.arms[1].rotation.x = sing ? -.4 : -Math.sin(t * 1.5) * .05
  u.torso.position.y = Math.sin(t * (sing ? 4 : 2)) * .015
  u.head.rotation.z = sing ? Math.sin(t * 2) * .12 : Math.sin(t * .8) * .05
  u.tip.scale.setScalar(1 + .25 * Math.sin(t * 5))
}

/** להקה/מקהלה = שלוש דמויות בווריאציות של צבעי הלקוח */
export function memberColors(c: { color_a: string; color_b: string; is_group: number | null }): ColorPair[] {
  if (!c.is_group) return [[c.color_a, c.color_b]]
  const mid = '#' + new THREE.Color(c.color_a).lerp(new THREE.Color(c.color_b), .5).getHexString()
  return [[c.color_b, c.color_a], [c.color_a, c.color_b], [mid, c.color_a]]
}

export function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch { return false }
}
