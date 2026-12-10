/* ─────────────────────────────────────────────────────────────
   Drift: one cottonwood seed adrift past the door.

   A faithful port of the approved sketch (v0.5.5). Sudden movement
   pushes the seed away, steady movement draws it in, and it is never
   caught. Stillness lets the air shift: in Wake it follows the route you
   just moved; in Wind turns all of it swings by how much you had been
   curving. Nothing here is retuned; every value is in drift-config.ts.

   createDrift() is the game itself (input, simulation, 2D detail layer,
   one frame at a time). mount() fits it into the /threshold page: it
   runs frames only while the scene is on screen, hands over to the page
   without an edge, and wires the drift buttons and two-finger swipes.
   ───────────────────────────────────────────────────────────── */

import {
  CLOCK,
  COLOUR as C,
  FLOW,
  GLOW,
  GOLD_DUST,
  HAIRS,
  HAND,
  KEYS,
  MOTES,
  ONSET,
  PAGE,
  PRESENCE,
  RIBBON,
  RINGS,
  SCREEN,
  SEED,
  SEED_LIGHT,
  SKY,
  SPARKS,
  STEADY,
  STILL,
  SUDDEN,
  TEMPER,
  TRAIL,
  TURN,
  WEIGHTS,
  WIND,
  type RGB,
} from "./drift-config"
import {
  createLight,
  type Dims,
  type Light,
  type RibbonPoint,
} from "./drift-gl"

const cl = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const ss = (a: number, b: number, v: number) => {
  const k = cl((v - a) / (b - a), 0, 1)
  return k * k * (3 - 2 * k)
}
const ease = (cur: number, tgt: number, tau: number, dt: number) =>
  cur + (tgt - cur) * (1 - Math.exp(-dt / tau))
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const mix = (a: RGB, b: RGB, k: number) =>
  a.map((v, i) => Math.round(v + (b[i] - v) * k)) as unknown as RGB
const rgba = (a: RGB, al: number) => `rgba(${a[0]},${a[1]},${a[2]},${al})`
const lerp3 = (a: RGB, b: RGB, k: number) =>
  a.map((v, i) => v + (b[i] - v) * k) as unknown as RGB

type Mode = "wake" | "wind"
type Sample = {
  x: number
  y: number
  dx: number
  dy: number
  tc: number
  sp: number
}
type InkPoint = Sample & { id: number }
type RunPoint = {
  x: number
  y: number
  tc: number
  sp: number
} & Partial<RibbonPoint>
type Spark = {
  x: number
  y: number
  vx: number
  vy: number
  t: number
  life: number
  r: number
  b: number
  ph: number
  fq: number
  c: RGB
}
type Mote = { x: number; y: number; z: number; vx: number; vy: number }
type Dust = {
  x: number
  y: number
  vx: number
  vy: number
  t: number
  life: number
  r: number
}

export type Drift = {
  /** One animation frame (requestAnimationFrame timestamp, ms) */
  frame(ms: number): void
  /** Restart the clock after frames stopped, so time doesn't jump */
  sync(ms: number): void
  /** Re-read the stage size (call when the stage resizes) */
  resize(): void
  setPaused(on: boolean): void
  setWatch(on: boolean): void
  setMode(mode: Mode): void
  /** Input on or off: off counts as absent, like lifting a finger */
  setEnabled(on: boolean): void
  /** Two fingers moved together vertically: -1 up, 1 down */
  onSwipe: ((dir: -1 | 1) => void) | null
  /** Read-only state, for automated checks of the mechanics */
  readings(): {
    steady: number
    sudden: number
    shift: number
    still: number
    seed: { x: number; y: number }
    presence: { x: number; y: number }
    distance: number
    W: number
    H: number
    U: number
    light: "float" | "layer" | "2d"
  }
}

/**
 * The game, drawn into two canvases that fill `stage`: `sky` (WebGL light)
 * under `c` (2D detail, and the input surface). Reduced motion is read once,
 * as in the sketch.
 */
export function createDrift(
  stage: HTMLElement,
  sk: HTMLCanvasElement,
  c: HTMLCanvasElement
): Drift {
  const x = c.getContext("2d")!
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches

  const dims: Dims = { W: 0, H: 0, DPR: 1 }
  let G: Light | null = createLight(sk, dims, () => {
    G = null
  })

  let W = 0
  let H = 0
  let U = 1 // scales speeds and distances to the screen, so a phone feels the same as a desktop
  // Sized from the stage, not the window, so the game fills its own box
  function size() {
    const d = Math.min(SCREEN.maxDpr, devicePixelRatio || 1)
    W = stage.clientWidth
    H = stage.clientHeight
    U = cl(Math.min(W, H) / SCREEN.ref, SCREEN.min, SCREEN.max)
    c.width = W * d
    c.height = H * d
    x.setTransform(d, 0, 0, d, 0, 0)
    sk.width = W * d
    sk.height = H * d
    dims.W = W
    dims.H = H
    dims.DPR = d
    if (G) G.resize()
  }
  size()

  const S = {
    mode: "wake" as Mode,
    watch: false,
    paused: false,
    enabled: false,
  }
  let last = performance.now() / 1000
  let t = 0
  let now = 0
  let fpsN = 0
  let fpsT = 0
  let lowSecs = 0 // if the half-float path can't hold 24 fps for 3 s, step down to per-layer dither (still band-free)

  // presence: a softly sprung point that follows the pointer, finger or keys (jitter never reaches the seed)
  const raw = { x: W * PRESENCE.startX, y: H * PRESENCE.startY }
  const P = {
    x: raw.x,
    y: raw.y,
    vx: 0,
    vy: 0,
    acc: 0,
    sp: 0,
    active: false,
    kb: false,
  }
  const RV = { px: raw.x, py: raw.y, vx: 0, vy: 0, sp: 0, acc: 0 } // the hand's real motion, lightly smoothed, for reading sudden
  const snap = () => {
    P.x = raw.x
    P.y = raw.y
    P.vx = 0
    P.vy = 0
    P.acc = 0
    P.sp = 0
    RV.px = raw.x
    RV.py = raw.y
    RV.vx = 0
    RV.vy = 0
    RV.sp = 0
    RV.acc = 0
  }

  // Input. Coordinates are relative to the canvas, which fills the stage.
  const local = (e: PointerEvent) => {
    const r = c.getBoundingClientRect()
    raw.x = e.clientX - r.left
    raw.y = e.clientY - r.top
  }
  // One finger plays; two fingers are a swipe and never move the seed
  const touches = new Map<number, { y0: number; y: number }>()
  let gesture = false
  let swiped = false
  document.addEventListener("keydown", () => c.classList.add("kb"))
  c.addEventListener("pointerdown", (e) => {
    if (!S.enabled) return
    if (e.pointerType === "touch") {
      touches.set(e.pointerId, { y0: e.clientY, y: e.clientY })
      if (touches.size >= 2) {
        gesture = true
        P.active = false // two fingers count as absent
        return
      }
      if (gesture) return
    }
    c.classList.remove("kb")
    local(e)
    if (!P.active || e.pointerType === "touch") snap()
    P.active = true
    P.kb = false
    c.focus({ preventScroll: true })
  })
  c.addEventListener("pointermove", (e) => {
    if (!S.enabled) return
    if (e.pointerType === "touch") {
      const tp = touches.get(e.pointerId)
      if (tp) tp.y = e.clientY
      if (gesture) {
        readSwipe()
        return
      }
    }
    local(e)
    if (!P.active) snap()
    P.active = true
    P.kb = false
  })
  const lift = (e: PointerEvent) => {
    touches.delete(e.pointerId)
    if (!touches.size) {
      gesture = false
      swiped = false
    }
  }
  c.addEventListener("pointerup", (e) => {
    if (e.pointerType !== "mouse") P.active = false
    lift(e)
  })
  c.addEventListener("pointercancel", (e) => {
    P.active = false
    lift(e)
  })
  c.addEventListener("touchmove", (e) => e.preventDefault(), { passive: false })
  c.addEventListener("pointerleave", () => {
    P.active = false
  })
  // Safari's own pinch and rotate gestures
  c.addEventListener("gesturestart", (e) => e.preventDefault())

  function readSwipe() {
    if (swiped || touches.size < 2) return
    let dy = 0
    for (const tp of touches.values()) dy += tp.y - tp.y0
    dy /= touches.size
    if (Math.abs(dy) < PAGE.swipe) return
    swiped = true
    api.onSwipe?.(dy < 0 ? -1 : 1)
  }

  const keys: Record<string, boolean> = {}
  const kv = { x: 0, y: 0 }
  c.addEventListener("keydown", (e) => {
    if (!S.enabled) return
    if (e.key === "Shift") keys.Shift = true
    if (e.key.startsWith("Arrow")) {
      keys[e.key] = true
      e.preventDefault()
      if (!P.active) {
        raw.x = P.x
        raw.y = P.y
        snap()
      }
      P.active = true
      P.kb = true
    }
  })
  c.addEventListener("keyup", (e) => {
    keys[e.key] = false
  })
  const releaseKeys = () => {
    for (const k in keys) keys[k] = false
  }
  c.addEventListener("blur", releaseKeys)

  // seed: starts at the centre. ~150 fine hairs make the cottony tuft.
  const Rs = () =>
    cl(Math.min(W, H) * SEED.radius, SEED.radiusMin, SEED.radiusMax)
  const seed = {
    x: W / 2,
    y: H / 2,
    vx: 0,
    vy: 0,
    a: 0,
    av: SEED.startSpin,
    rx: 0,
    ry: 0,
  }
  const hairs = Array.from(
    { length: RM ? HAIRS.countReduced : HAIRS.count },
    () => {
      const u = Math.random()
      return {
        a: Math.random() * Math.PI * 2,
        l: HAIRS.lengthBase + HAIRS.lengthRange * Math.sqrt(u),
        c: (Math.random() - 0.5) * HAIRS.curl,
        ph: Math.random() * 6.28,
        ox: (Math.random() - 0.5) * HAIRS.offset,
        oy: (Math.random() - 0.5) * HAIRS.offset,
      }
    }
  )
  const motes: Mote[] = Array.from(
    { length: RM ? MOTES.countReduced : MOTES.count },
    () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      z: MOTES.zMin + Math.random() * MOTES.zRange,
      vx: 0,
      vy: 0,
    })
  )

  // mechanic state
  let steadyT = 0
  let pauseT = 0
  let sudden = 0
  let steady = 0
  let shift = 0
  let temper = 0
  let turn = 0
  let lastAng: number | null = null
  let windAng = 0
  let lastSample = 0
  let tc = 0 // trail clock: runs while you move and stops when you go still, so the current you are resting in never fades mid-shift
  const rings: { x: number; y: number; t: number }[] = []
  const sparks: Spark[] = []
  let hR = GLOW.sizeBase
  let hRv = 0
  let glow = 0
  let lastRing = 0
  let prevSudden = 0
  let sparkAcc = 0
  let welcome = 0
  let awayT = 99
  let wasLive = false
  let contactT = -9 // onset pull: contact after an absence draws the seed in at once
  let pw = 0
  let ww = 0
  let mm = 0
  let wakeAmt = 0
  let windAmt = 0
  let windMag = WIND.base
  const trail: Sample[] = [] // coarse memory of movement: drives the Wake current
  const ink: InkPoint[] = [] // dense record of the drawn path: sampled at 120 Hz from the smoothed hand, every ~3 px
  let inkId = 0
  let dist = 0

  function flowAt(px: number, py: number) {
    const wa =
      t * FLOW.drift +
      Math.sin(t * FLOW.swayRate) * FLOW.sway +
      windAng +
      Math.sin(t * FLOW.rippleXRate + px * FLOW.rippleX) * FLOW.ripple +
      Math.cos(t * FLOW.rippleYRate + py * FLOW.rippleY) * FLOW.ripple
    let vx = Math.cos(wa) * windMag
    let vy = Math.sin(wa) * windMag
    if (wakeAmt > FLOW.wakeMin && trail.length) {
      let fx = 0
      let fy = 0
      for (const s of trail) {
        const d2 = (s.x - px) ** 2 + (s.y - py) ** 2
        if (d2 > FLOW.reach * U * U) continue
        const w =
          Math.exp(-d2 / (FLOW.width * U * U)) *
          Math.exp(-(tc - s.tc) / FLOW.ageTau)
        fx += s.dx * w
        fy += s.dy * w
      }
      const m = Math.hypot(fx, fy)
      if (m > FLOW.min) {
        const k = (FLOW.gain * U * wakeAmt * Math.min(1, m * FLOW.sat)) / m
        vx += fx * k
        vy += fy * k
      }
    }
    return { x: vx, y: vy }
  }

  function step(h: number) {
    // keyboard: slow ramps read as steady; Shift+arrows reads as sudden
    const kx = (keys.ArrowRight ? 1 : 0) - (keys.ArrowLeft ? 1 : 0)
    const ky = (keys.ArrowDown ? 1 : 0) - (keys.ArrowUp ? 1 : 0)
    if (kx || ky || Math.abs(kv.x) + Math.abs(kv.y) > KEYS.idle) {
      const m = Math.hypot(kx, ky) || 1
      const top = keys.Shift ? KEYS.suddenTop : KEYS.steadyTop
      const tau = keys.Shift
        ? KEYS.tauSudden
        : kx || ky
          ? KEYS.tauMove
          : KEYS.tauRelease
      kv.x = ease(kv.x, (kx / m) * top, tau, h)
      kv.y = ease(kv.y, (ky / m) * top, tau, h)
      raw.x = cl(raw.x + kv.x * h, 0, W)
      raw.y = cl(raw.y + kv.y * h, 0, H)
    }
    // critically damped follow
    const om = PRESENCE.omega
    const pvx = P.vx
    const pvy = P.vy
    P.vx += (om * om * (raw.x - P.x) - 2 * om * P.vx) * h
    P.vy += (om * om * (raw.y - P.y) - 2 * om * P.vy) * h
    P.x += P.vx * h
    P.y += P.vy * h
    P.acc = ease(
      P.acc,
      Math.hypot(P.vx - pvx, P.vy - pvy) / h,
      PRESENCE.tauAcc,
      h
    )
    P.sp = Math.hypot(P.vx, P.vy)
    const live = P.active && !S.watch
    const sp = P.sp

    // weights ease in and out, so nothing snaps
    if (live && !wasLive) {
      contactT = t
      if (awayT > ONSET.awaySecs) welcome = 1
    }
    if (live) {
      awayT = 0
      welcome = ease(welcome, 0, ONSET.tauLive, h)
    } else {
      awayT += h
      welcome = ease(welcome, 0, ONSET.tauAway, h)
    }
    wasLive = live
    pw = ease(
      pw,
      live ? 1 : 0,
      live ? WEIGHTS.tauLiveOn : WEIGHTS.tauLiveOff,
      h
    )
    ww = ease(ww, S.watch ? 1 : 0, WEIGHTS.tauWatch, h)
    mm = ease(mm, S.mode === "wind" ? 1 : 0, WEIGHTS.tauMode, h)

    // classify
    const sRaw = live
      ? Math.max(
          ss(SUDDEN.speedFrom * U, SUDDEN.speedTo * U, RV.sp),
          ss(SUDDEN.accFrom * U, SUDDEN.accTo * U, RV.acc)
        )
      : 0
    sudden = ease(
      sudden,
      sRaw,
      sRaw > sudden ? SUDDEN.tauRise : SUDDEN.tauFall,
      h
    )
    if (
      live &&
      sp > STEADY.speedMin * U &&
      sp < STEADY.speedMax * U &&
      P.acc < STEADY.accMax * U
    )
      steadyT += h
    else
      steadyT = Math.max(
        0,
        Math.min(
          steadyT,
          sp < STEADY.stillSpeed ? STEADY.capStill : STEADY.capMoving
        ) -
          h * (sp < STEADY.stillSpeed ? STEADY.decayStill : STEADY.decayMoving)
      )
    const stT = ss(STEADY.rampFrom, STEADY.rampTo, steadyT) * (1 - sRaw)
    steady = ease(
      steady,
      stT,
      stT > steady ? STEADY.tauRise : STEADY.tauFall,
      h
    )
    if (live && sp < STILL.speed) pauseT += h
    else pauseT = Math.max(0, pauseT - h * STILL.decay)
    const shT = live
      ? ss(STILL.shiftFrom, STILL.shiftTo, pauseT) * (1 - welcome)
      : 0
    shift = ease(shift, shT, shT > shift ? STILL.tauRise : STILL.tauFall, h)
    wakeAmt = shift * (1 - mm)
    windAmt = shift * mm
    temper = ease(temper, steady - sudden, TEMPER.tau, h)

    // memory of movement
    if (live && sp > TRAIL.inkSpeed * U) {
      const l = ink[ink.length - 1]
      if (
        !l ||
        l.id !== inkId ||
        Math.hypot(P.x - l.x, P.y - l.y) >= TRAIL.inkStep * U
      )
        ink.push({
          x: P.x,
          y: P.y,
          dx: P.vx / sp,
          dy: P.vy / sp,
          tc,
          sp,
          id: inkId,
        })
    } else if (!live && ink.length && ink[ink.length - 1].id === inkId) inkId++ // lifting away starts a new stroke
    if (live && sp > TURN.speed * U) {
      const ang = Math.atan2(P.vy, P.vx)
      if (lastAng !== null) turn += wrap(ang - lastAng)
      lastAng = ang
      turn *= Math.exp(-h / TURN.tau)
    } else lastAng = null
    if (windAmt > WIND.min)
      windAng +=
        (cl(turn * WIND.gain, -WIND.clamp, WIND.clamp) - windAng) *
        (1 - Math.exp(-h / WIND.tau)) *
        windAmt
    else windAng = ease(windAng, 0, WIND.tauRelax, h)
    windMag =
      WIND.base +
      WIND.wobble * Math.sin(t * WIND.wobbleRate) +
      WIND.boost * windAmt
    tc += h * (1 - (live ? ss(TRAIL.holdFrom, TRAIL.holdTo, pauseT) : 0)) // the trail holds within ~1 s of going still, and ages again when you move or lift away

    // forces on the seed
    const w = flowAt(seed.x, seed.y)
    let ax = 0
    let ay = 0
    const dx = seed.x - P.x
    const dy = seed.y - P.y
    const r = Math.hypot(dx, dy) + 0.001
    const nx = dx / r
    const ny = dy / r
    dist = r
    const g = sudden * pw * SEED.push * Math.exp(-r / (SEED.pushReach * U))
    ax += nx * g
    ay += ny * g
    if (!RM)
      seed.av +=
        sudden *
        pw *
        Math.exp(-r / (SEED.pushReach * U)) *
        (nx * P.vy - ny * P.vx > 0 ? 1 : -1) *
        SEED.spin *
        h
    const R0 = SEED.halo * U
    const k =
      steady *
      SEED.pull *
      pw *
      (1 - sudden) *
      cl((r - R0) / (SEED.pullRamp * U), 0, 1)
    ax -= nx * k
    ay -= ny * k
    if (r < R0) {
      // the halo: never caught
      const q =
        ((pw * (R0 - r)) / R0) * (SEED.cushion + SEED.cushionSteady * steady)
      ax += nx * q
      ay += ny * q
    }
    if (ww > SEED.watchMin) {
      const tx = W / 2 + W * SEED.watchX * Math.sin(t * SEED.watchXRate)
      const ty =
        H / 2 +
        H * SEED.watchY * Math.sin(t * SEED.watchYRate + SEED.watchYPhase)
      ax += (tx - seed.x) * SEED.watchGain * ww
      ay += (ty - seed.y) * SEED.watchGain * ww
    }
    const hx = seed.x - W / 2
    const hy = seed.y - H / 2
    const hd = Math.hypot(hx, hy)
    const hr = Math.min(W, H) * SEED.home
    if (hd > hr) {
      const q = (hd - hr) * SEED.homeGain * (1 - sudden * SEED.homeSudden)
      ax -= (hx / hd) * q
      ay -= (hy / hd) * q
    }
    const m = SEED.edge
    if (seed.x < m) ax += (m - seed.x) * SEED.edgeK
    if (seed.x > W - m) ax -= (seed.x - W + m) * SEED.edgeK
    if (seed.y < m) ay += (m - seed.y) * SEED.edgeK
    if (seed.y > H - SEED.edgeBottom)
      ay -= (seed.y - H + SEED.edgeBottom) * SEED.edgeK
    seed.vx += ax * h
    seed.vy += ay * h
    const dr =
      (1 - Math.exp(-h * SEED.drag)) * (1 - welcome * pw * ONSET.dragRelief)
    seed.vx += (w.x - seed.vx) * dr
    seed.vy += (w.y - seed.vy) * dr
    if (welcome > ONSET.min) {
      // onset: the seed turns toward first contact within ~0.2s, easing to a stop at the halo
      const as = Math.min(ONSET.maxSpeed * U, Math.max(0, r - R0) * ONSET.gain)
      const kk = (1 - Math.exp(-h / ONSET.tau)) * welcome * pw * (1 - sudden)
      seed.vx += (-nx * as - seed.vx) * kk
      seed.vy += (-ny * as - seed.vy) * kk
    }
    const vm = Math.hypot(seed.vx, seed.vy)
    const vc = SEED.maxSpeed * U
    if (vm > vc) {
      seed.vx *= vc / vm
      seed.vy *= vc / vm
    }
    seed.x += seed.vx * h
    seed.y += seed.vy * h
    seed.av = ease(
      seed.av,
      SEED.idleSpin * Math.sin(t * SEED.idleSpinRate),
      SEED.tauSpin,
      h
    )
    seed.a += seed.av * h
    seed.rx = ease(seed.rx, seed.vx - w.x, SEED.tauLean, h)
    seed.ry = ease(seed.ry, seed.vy - w.y, SEED.tauLean, h)
  }

  function frame(ms: number) {
    now = ms / 1000
    let dt = Math.min(CLOCK.maxDt, now - last)
    last = now
    if (G && G.mode === "float" && !S.paused) {
      fpsN++
      fpsT += dt
      if (fpsT >= 1) {
        lowSecs = fpsN / fpsT < CLOCK.adaptFps ? lowSecs + 1 : 0
        fpsN = 0
        fpsT = 0
        if (lowSecs >= CLOCK.adaptSecs) G.mode = "layer"
      }
    }
    if (S.paused) return
    if (RM) dt *= CLOCK.reducedMotionRate
    if (dt > 0) {
      const ivx = (raw.x - RV.px) / dt
      const ivy = (raw.y - RV.py) / dt
      const ovx = RV.vx
      const ovy = RV.vy
      RV.px = raw.x
      RV.py = raw.y
      RV.vx = ease(RV.vx, ivx, HAND.tauVel, dt)
      RV.vy = ease(RV.vy, ivy, HAND.tauVel, dt)
      RV.sp = Math.hypot(RV.vx, RV.vy)
      RV.acc = ease(
        RV.acc,
        Math.hypot(RV.vx - ovx, RV.vy - ovy) / dt,
        HAND.tauAcc,
        dt
      )
    }
    const n = Math.ceil(dt / (1 / CLOCK.simHz))
    for (let i = 0; i < n; i++) {
      t += dt / n
      step(dt / n)
    }
    if (
      P.active &&
      !S.watch &&
      P.sp > TRAIL.sampleSpeed * U &&
      now - lastSample > TRAIL.sampleEvery
    ) {
      trail.push({
        x: P.x,
        y: P.y,
        dx: P.vx / P.sp,
        dy: P.vy / P.sp,
        tc,
        sp: P.sp,
      })
      lastSample = now
    }
    while (
      trail.length &&
      (tc - trail[0].tc > TRAIL.life || trail.length > TRAIL.maxSamples)
    )
      trail.shift()
    while (
      ink.length &&
      (tc - ink[0].tc > TRAIL.life || ink.length > TRAIL.maxInk)
    )
      ink.shift()
    draw(dt)
  }

  function runPts(a: number, b: number, boost: number) {
    const n = b - a
    const st = RIBBON.step * U
    const D: RunPoint[] = []
    for (let i = 0; i < n - 1; i++) {
      // centripetal-style smoothing: Catmull-Rom through the samples, ~4 px pieces
      const p0 = ink[a + Math.max(i - 1, 0)]
      const p1 = ink[a + i]
      const p2 = ink[a + i + 1]
      const p3 = ink[a + Math.min(i + 2, n - 1)]
      const m = Math.max(
        1,
        Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / st)
      )
      for (let j = 0; j < m; j++) {
        const u = j / m
        const u2 = u * u
        const u3 = u2 * u
        D.push({
          x:
            0.5 *
            (2 * p1.x +
              (p2.x - p0.x) * u +
              (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u2 +
              (3 * p1.x - p0.x - 3 * p2.x + p3.x) * u3),
          y:
            0.5 *
            (2 * p1.y +
              (p2.y - p0.y) * u +
              (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * u2 +
              (3 * p1.y - p0.y - 3 * p2.y + p3.y) * u3),
          tc: p1.tc + (p2.tc - p1.tc) * u,
          sp: p1.sp + (p2.sp - p1.sp) * u,
        })
      }
    }
    const e = ink[b - 1]
    D.push({ x: e.x, y: e.y, tc: e.tc, sp: e.sp })
    const N = D.length
    const lam = RIBBON.glintWave * U
    const v = RIBBON.glintSpeed * U
    let acc = 0
    for (let k = N - 1; k >= 0; k--) {
      if (k < N - 1) acc += Math.hypot(D[k + 1].x - D[k].x, D[k + 1].y - D[k].y)
      const q = D[k]
      const life = Math.max(0, 1 - (tc - q.tc) / TRAIL.life)
      const f =
        1 - RIBBON.fastThin * ss(RIBBON.fastFrom * U, RIBBON.fastTo * U, q.sp)
      const head = ss(0, RIBBON.headLength * U, acc)
      q.w =
        (1 + RIBBON.widthLife * life) *
        U *
        f *
        (RIBBON.headBase + RIBBON.headGain * head) *
        RIBBON.widthScale
      q.al = life * boost * f
      q.gl = RM
        ? 0
        : Math.pow(
            0.5 + 0.5 * Math.cos(((acc + v * t) / lam) * 6.2832),
            RIBBON.glintPower
          )
    }
    for (let k = 0; k < N; k++) {
      const A = D[Math.max(k - 1, 0)]
      const B = D[Math.min(k + 1, N - 1)]
      const tx = B.x - A.x
      const ty = B.y - A.y
      const m = Math.hypot(tx, ty) || 1
      D[k].nx = -ty / m
      D[k].ny = tx / m
    }
    return D as RibbonPoint[]
  }

  function drawRun(a: number, b: number, boost: number) {
    // 2D fallback only (no WebGL)
    const D = runPts(a, b, boost)
    const N = D.length
    for (const [mul, cn, o0, og] of RIBBON.fallback) {
      const col = C[cn]
      let cur = -1
      for (let k = 0; k < N - 1; k++) {
        const p = D[k]
        const q = D[k + 1]
        const lv = Math.round(
          ((o0 + og * p.gl) * p.al + (o0 + og * q.gl) * q.al) * 250
        ) // alpha in 1/500 steps; same-alpha pieces share one fill
        if (lv !== cur) {
          if (cur > 0) {
            x.fillStyle = rgba(col, cur / 500)
            x.fill()
          }
          x.beginPath()
          cur = lv
        }
        if (lv <= 0) continue
        const pw1 = p.w * mul
        const qw = q.w * mul
        x.moveTo(p.x + p.nx * pw1, p.y + p.ny * pw1)
        x.lineTo(q.x + q.nx * qw, q.y + q.ny * qw)
        x.lineTo(q.x - q.nx * qw, q.y - q.ny * qw)
        x.lineTo(p.x - p.nx * pw1, p.y - p.ny * pw1)
        x.closePath()
      }
      if (cur > 0) {
        x.fillStyle = rgba(col, cur / 500)
        x.fill()
      }
    }
  }

  // Seed glow sprites (2D fallback), baked once. A Gaussian falloff has no edge for the eye
  // to find, and per-pixel dithering breaks up 8-bit banding on the dark sky.
  function bakeGlow(sz: number, peak: number, col: (r: number) => RGB) {
    const cv = document.createElement("canvas")
    cv.width = cv.height = sz
    const g = cv.getContext("2d")!
    const im = g.createImageData(sz, sz)
    const d = im.data
    const h = sz / 2
    for (let y = 0; y < sz; y++)
      for (let xx = 0; xx < sz; xx++) {
        const r = Math.hypot(xx + 0.5 - h, y + 0.5 - h) / h
        const i = (y * sz + xx) * 4
        const I =
          r >= 1
            ? 0
            : Math.exp(-((r * 3) ** 2) / 2) * (1 - ss(0.8, 1, r)) * peak
        const cc = col(r)
        for (let k = 0; k < 3; k++) d[i + k] = Math.round(cc[k])
        d[i + 3] = cl(Math.round(I * 255 + Math.random() - 0.5), 0, 255) // dithered intensity lives in alpha; transparent outside
      }
    g.putImageData(im, 0, 0)
    return cv
  }
  const HALO = bakeGlow(SEED_LIGHT.spriteSize, SEED_LIGHT.haloPeak, (r) =>
    lerp3(C.ink, C.halo, ss(0, SEED_LIGHT.spriteHaloMix, r))
  ) // lavender body, whiter at the heart
  const GOLD = bakeGlow(SEED_LIGHT.spriteSize, SEED_LIGHT.heartPeak, (r) =>
    lerp3(C.goldHeart, C.gold, ss(0, SEED_LIGHT.spriteHeartMix, r))
  ) // warm core
  const gdust: Dust[] = []
  let gdAcc = 0 // gold motes diffusing outward

  function draw(dt: number) {
    // sky: Threshold night. Warms (gold) with sustained steadiness, cools (halo) with restlessness, lifts a little in stillness.
    const warm = cl(temper, 0, 1)
    const cool = cl(-temper, 0, 1)
    const lift = shift
    if (G) {
      G.begin(warm, cool, lift)
      x.clearRect(0, 0, W, H)
    } else {
      // fallback without WebGL
      const g = x.createLinearGradient(0, 0, 0, H)
      g.addColorStop(
        0,
        rgba(mix(C.night, C.cover, SKY.top + lift * SKY.topLift), 1)
      )
      g.addColorStop(
        1,
        rgba(mix(C.night, C.cover, SKY.bottom + lift * SKY.bottomLift), 1)
      )
      x.fillStyle = g
      x.fillRect(0, 0, W, H)
      const R = Math.max(W, H)
      let rg = x.createRadialGradient(
        W * SKY.warmX,
        H * SKY.fallbackWarmY,
        0,
        W * SKY.warmX,
        H * SKY.fallbackWarmY,
        R * SKY.reach
      )
      rg.addColorStop(
        0,
        rgba(C.gold, SKY.warmBase + warm * SKY.warmGain + lift * SKY.warmLift)
      )
      rg.addColorStop(1, rgba(C.gold, 0))
      x.fillStyle = rg
      x.fillRect(0, 0, W, H)
      rg = x.createRadialGradient(
        W * SKY.coolX,
        H * SKY.fallbackCoolY,
        0,
        W * SKY.coolX,
        H * SKY.fallbackCoolY,
        R * SKY.reach
      )
      rg.addColorStop(0, rgba(C.halo, SKY.coolBase + cool * SKY.coolGain))
      rg.addColorStop(1, rgba(C.halo, 0))
      x.fillStyle = rg
      x.fillRect(0, 0, W, H)
    }

    // the trail: a tapered ribbon of light, 4 s of life on the trail clock.
    // Drawn as one continuous filled shape through a Catmull-Rom curve, so bends stay round and there are no joints.
    // Glints travel along it in the direction you moved; stardust twinkles around it, brighter near your hand.
    x.globalCompositeOperation = "lighter"
    const boost = 1 + RIBBON.wakeBoost * wakeAmt
    {
      let s0 = 0
      for (let i = 1; i <= ink.length; i++)
        if (i === ink.length || ink[i].id !== ink[i - 1].id) {
          if (i - s0 >= 2) {
            if (G) G.ribbon(runPts(s0, i, boost))
            else drawRun(s0, i, boost)
          }
          s0 = i
        }
    }
    if (!RM && ink.length > 1) {
      const moving = P.active && P.sp > TRAIL.inkSpeed * U
      sparkAcc +=
        ((moving ? SPARKS.rateMoving : 0) + wakeAmt * SPARKS.rateWake) * dt
      const gs = () =>
        (Math.random() + Math.random() + Math.random() - 1.5) * SPARKS.spread
      while (sparkAcc >= 1 && sparks.length < SPARKS.max) {
        sparkAcc--
        const n = ink.length
        const i = moving
          ? n - 1 - Math.floor(Math.random() * Math.min(n, SPARKS.recent))
          : Math.floor(Math.random() * n)
        const q = ink[i]
        if (tc - q.tc > TRAIL.life) continue
        const sp = (SPARKS.speedBase + Math.random() * SPARKS.speedRange) * U
        const r = Math.random()
        const col =
          r < SPARKS.stardust
            ? C.stardust[(Math.random() * 3) | 0]
            : Math.random() < SPARKS.halo
              ? C.halo
              : C.ink // ~1 in 3 violet or blue
        sparks.push({
          x: q.x + gs() * SPARKS.scatter * U,
          y: q.y + gs() * SPARKS.scatter * U,
          vx: q.dx * sp + gs() * SPARKS.jitter * U,
          vy: q.dy * sp + gs() * SPARKS.jitter * U,
          t: now,
          life: SPARKS.lifeBase + Math.random() * SPARKS.lifeRange,
          r:
            SPARKS.sizeBase +
            SPARKS.sizeRange * Math.random() ** SPARKS.sizePower,
          b: SPARKS.brightBase + SPARKS.brightRange * Math.random(),
          ph: Math.random() * 6.28,
          fq: SPARKS.flickerBase + Math.random() * SPARKS.flickerRange,
          c: col,
        })
      }
      sparkAcc = Math.min(sparkAcc, 1)
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const q = sparks[i]
      const k = (now - q.t) / q.life
      if (k >= 1) {
        sparks.splice(i, 1)
        continue
      }
      q.x += q.vx * dt
      q.y += q.vy * dt
      q.vx *= 1 - SPARKS.drag * dt
      q.vy *= 1 - SPARKS.drag * dt
      const prox =
        pw * Math.exp(-Math.hypot(q.x - P.x, q.y - P.y) / (SPARKS.near * U))
      const env = ss(0, SPARKS.attack, k) * (1 - k) ** SPARKS.decayPower
      const fl =
        SPARKS.twinkleBase +
        SPARKS.twinkle * Math.sin(q.ph + (now - q.t) * q.fq * 6.2832)
      const sz =
        q.r *
        (1 - SPARKS.shrink * k) *
        (SPARKS.sizeFar + SPARKS.sizeNear * prox)
      x.fillStyle = rgba(
        q.c,
        Math.min(
          1,
          env * fl * q.b * (SPARKS.alphaFar + SPARKS.alphaNear * prox)
        )
      )
      x.fillRect(q.x - sz, q.y - sz, sz * 2, sz * 2)
    }
    x.globalCompositeOperation = "source-over"

    // dust motes ride the same air as the seed: Wake moves the dust near your path; Wind turns swings all of it
    for (const p of motes) {
      const f = flowAt(p.x, p.y)
      const sp = MOTES.speedBase + MOTES.speedDepth * p.z
      p.vx = ease(p.vx, f.x * sp, MOTES.tau, dt)
      p.vy = ease(p.vy, f.y * sp, MOTES.tau, dt)
      p.x += p.vx * dt
      p.y += p.vy * dt
      const wr = MOTES.wrap
      if (p.x > W + wr) p.x = -wr
      if (p.x < -wr) p.x = W + wr
      if (p.y < -wr) p.y = H + wr
      if (p.y > H + wr) p.y = -wr
      const al = MOTES.alphaBase + MOTES.alphaDepth * p.z
      if (windAmt > MOTES.streakMin) {
        x.strokeStyle = rgba(C.ink, al)
        x.lineWidth = MOTES.streakWidth + p.z * MOTES.streakWidthDepth
        x.beginPath()
        x.moveTo(p.x, p.y)
        x.lineTo(
          p.x - p.vx * MOTES.streakLength * windAmt,
          p.y - p.vy * MOTES.streakLength * windAmt
        )
        x.stroke()
      }
      x.fillStyle = rgba(C.ink, al)
      x.beginPath()
      x.arc(p.x, p.y, MOTES.sizeBase + p.z * MOTES.sizeDepth, 0, 7)
      x.fill()
    }

    // presence glow: a single soft bloom with no edge and no centre point. It appears with contact and movement,
    // breathes on Threshold's 12 s breath, and fades out about 2 s after you stop (keyboard keeps a faint floor so the steering point stays findable).
    const br = RM ? 0.5 : 0.5 - 0.5 * Math.cos((t * 6.2832) / GLOW.breathSecs)
    const tgtR =
      (GLOW.sizeBase + GLOW.sizeSteady * Math.max(steady, welcome)) * U
    hRv +=
      (GLOW.spring * (tgtR - hR) -
        2 * GLOW.damping * Math.sqrt(GLOW.spring) * hRv) *
      dt
    hR += hRv * dt
    const mv =
      ss(GLOW.moveFrom * U, GLOW.moveTo * U, P.sp) *
      (GLOW.moveBase + GLOW.moveSteady * Math.max(steady, welcome))
    const touch = Math.exp(-(t - contactT) / GLOW.touchTau)
    const gT = pw * Math.max(mv, touch, P.kb ? GLOW.keyboardFloor : 0)
    glow = ease(glow, gT, gT > glow ? GLOW.tauRise : GLOW.tauFall, dt)
    if (
      !RM &&
      sudden > RINGS.sudden &&
      prevSudden <= RINGS.sudden &&
      now - lastRing > RINGS.gap
    ) {
      rings.push({ x: P.x, y: P.y, t: now })
      lastRing = now
    }
    prevSudden = sudden
    if (G) {
      const bR =
        (GLOW.radiusBase + GLOW.radiusGlow * glow) *
          U *
          (1 + GLOW.breath * br) +
        hR
      if (glow > GLOW.min)
        G.glow(
          P.x,
          P.y,
          bR,
          (GLOW.peak + GLOW.peakBreath * br) * glow,
          GLOW.falloff,
          C.halo,
          C.halo,
          1
        )
      for (let i = rings.length - 1; i >= 0; i--) {
        const q = (now - rings[i].t) / RINGS.life
        if (q >= 1) {
          rings.splice(i, 1)
          continue
        }
        const e = 1 - (1 - q) ** 3
        const R = RINGS.start * U + e * RINGS.grow * U
        G.glow(
          rings[i].x,
          rings[i].y,
          R * RINGS.reach,
          RINGS.peak * (1 - q) ** 2,
          0,
          C.halo,
          C.halo,
          1,
          RINGS.ringR,
          RINGS.ringW
        )
      }
    } else if (glow > GLOW.min || rings.length) {
      x.globalCompositeOperation = "lighter"
      const bR =
        (GLOW.radiusBase + GLOW.radiusGlow * glow) *
          U *
          (1 + GLOW.breath * br) +
        hR
      let gg = x.createRadialGradient(P.x, P.y, 0, P.x, P.y, bR)
      gg.addColorStop(
        0,
        rgba(C.halo, (GLOW.peak + GLOW.peakBreath * br) * glow)
      )
      gg.addColorStop(
        GLOW.fallbackMid,
        rgba(C.halo, GLOW.fallbackMidAlpha * glow)
      )
      gg.addColorStop(1, rgba(C.halo, 0))
      x.fillStyle = gg
      x.beginPath()
      x.arc(P.x, P.y, bR, 0, 7)
      x.fill()
      for (let i = rings.length - 1; i >= 0; i--) {
        const q = (now - rings[i].t) / RINGS.life
        if (q >= 1) {
          rings.splice(i, 1)
          continue
        }
        const e = 1 - (1 - q) ** 3
        const R = RINGS.start * U + e * RINGS.grow * U
        gg = x.createRadialGradient(
          rings[i].x,
          rings[i].y,
          R * RINGS.fallbackInner,
          rings[i].x,
          rings[i].y,
          R * RINGS.reach
        )
        gg.addColorStop(0, rgba(C.halo, 0))
        gg.addColorStop(
          RINGS.fallbackMid,
          rgba(C.halo, RINGS.peak * (1 - q) ** 2)
        )
        gg.addColorStop(1, rgba(C.halo, 0))
        x.fillStyle = gg
        x.beginPath()
        x.arc(rings[i].x, rings[i].y, R * RINGS.reach, 0, 7)
        x.fill()
      }
      x.globalCompositeOperation = "source-over"
    }

    // seed: a soft lavender glow with a warm gold heart that shimmers slowly and sheds gold motes outward,
    // then a soft pass and a fine pass of hairs; hairs stream away from the seed's motion through the air
    const rs = Rs()
    const bx = cl(-seed.rx * HAIRS.lean, -HAIRS.leanMax, HAIRS.leanMax)
    const by = cl(-seed.ry * HAIRS.lean, -HAIRS.leanMax, HAIRS.leanMax)
    const near =
      pw * (1 - ss(SEED_LIGHT.nearFrom * U, SEED_LIGHT.nearTo * U, dist))
    const sR = rs * (SEED_LIGHT.haloSize + SEED_LIGHT.haloSizeNear * near)
    const gR = rs * (SEED_LIGHT.heartSize + SEED_LIGHT.heartSizeNear * near)
    const shim = RM
      ? 0.5
      : 0.5 +
        0.25 * Math.sin(t * SEED_LIGHT.shimmerA) +
        0.25 * Math.sin(t * SEED_LIGHT.shimmerB + SEED_LIGHT.shimmerBPhase) // two slow waves, never a flash
    const lit = SEED_LIGHT.farBase + SEED_LIGHT.nearGain * near
    const shimmer = SEED_LIGHT.shimmerBase + SEED_LIGHT.shimmerGain * shim
    x.globalCompositeOperation = "lighter"
    if (G) {
      G.glow(
        seed.x,
        seed.y,
        sR,
        SEED_LIGHT.haloPeak * lit,
        SEED_LIGHT.falloff,
        C.ink,
        C.halo,
        SEED_LIGHT.haloMix
      )
      G.glow(
        seed.x,
        seed.y,
        gR,
        SEED_LIGHT.heartPeak * lit * shimmer,
        SEED_LIGHT.falloff,
        C.goldHeart,
        C.gold,
        SEED_LIGHT.heartMix
      )
      G.end() // all light summed: round to 8-bit once, with dither and grain
    } else {
      x.globalAlpha = lit
      x.drawImage(HALO, seed.x - sR, seed.y - sR, sR * 2, sR * 2)
      x.globalAlpha = lit * shimmer
      x.drawImage(GOLD, seed.x - gR, seed.y - gR, gR * 2, gR * 2)
      x.globalAlpha = 1
    }
    if (!RM) {
      gdAcc += (GOLD_DUST.rate + GOLD_DUST.rateNear * near) * dt
      while (gdAcc >= 1 && gdust.length < GOLD_DUST.max) {
        gdAcc--
        const a = Math.random() * 6.2832
        const r0 = Math.random() * rs * GOLD_DUST.spawn
        const v =
          (GOLD_DUST.speedBase + Math.random() * GOLD_DUST.speedRange) * U
        gdust.push({
          x: seed.x + Math.cos(a) * r0,
          y: seed.y + Math.sin(a) * r0,
          vx: Math.cos(a) * v + seed.vx * GOLD_DUST.inherit,
          vy: Math.sin(a) * v + seed.vy * GOLD_DUST.inherit,
          t: now,
          life: GOLD_DUST.lifeBase + Math.random() * GOLD_DUST.lifeRange,
          r: GOLD_DUST.sizeBase + Math.random() * GOLD_DUST.sizeRange,
        })
      }
      gdAcc = Math.min(gdAcc, 1)
    }
    for (let i = gdust.length - 1; i >= 0; i--) {
      const q = gdust[i]
      const k = (now - q.t) / q.life
      if (k >= 1) {
        gdust.splice(i, 1)
        continue
      }
      q.x += q.vx * dt
      q.y += q.vy * dt
      const fade = 1 - ss(0, sR, Math.hypot(q.x - seed.x, q.y - seed.y)) // dims as it diffuses toward the glow's edge
      x.fillStyle = rgba(
        C.goldMote,
        ss(0, GOLD_DUST.attack, k) *
          (1 - k) *
          fade *
          (GOLD_DUST.alphaBase + GOLD_DUST.alphaNear * near)
      )
      x.fillRect(q.x - q.r, q.y - q.r, q.r * 2, q.r * 2)
    }
    x.globalCompositeOperation = "source-over"
    x.save()
    x.translate(seed.x, seed.y)
    x.lineCap = "round"
    for (const [lw, al] of HAIRS.passes) {
      x.lineWidth = lw
      x.strokeStyle = rgba(C.ink, al)
      x.beginPath()
      for (const hr of hairs) {
        const L = hr.l * rs
        const an = hr.a + seed.a
        const sw = RM ? 0 : Math.sin(t * HAIRS.swayRate + hr.ph) * HAIRS.sway
        const ex = Math.cos(an + sw) * L + bx * L * HAIRS.leanTip
        const ey = Math.sin(an + sw) * L + by * L * HAIRS.leanTip
        const mx = Math.cos(an + hr.c) * L * 0.5 + bx * L * HAIRS.leanMid
        const my = Math.sin(an + hr.c) * L * 0.5 + by * L * HAIRS.leanMid
        x.moveTo(hr.ox, hr.oy)
        x.quadraticCurveTo(mx, my, ex, ey)
      }
      x.stroke()
    }
    x.fillStyle = C.seedBody
    x.beginPath()
    x.ellipse(0, 0, HAIRS.bodyW, HAIRS.bodyH, seed.a, 0, 7)
    x.fill()
    x.restore()
  }

  const api: Drift = {
    frame,
    sync(ms) {
      last = ms / 1000
    },
    resize: size,
    setPaused(on) {
      S.paused = on
    },
    setWatch(on) {
      S.watch = on
    },
    setMode(mode) {
      S.mode = mode
    },
    setEnabled(on) {
      S.enabled = on
      if (!on) {
        P.active = false
        releaseKeys()
        touches.clear()
        gesture = false
        swiped = false
      }
    },
    onSwipe: null,
    readings: () => ({
      steady,
      sudden,
      shift,
      still: pauseT,
      seed: { x: seed.x, y: seed.y },
      presence: { x: P.x, y: P.y },
      distance: dist,
      W,
      H,
      U,
      light: G ? G.mode : "2d",
    }),
  }
  return api
}

/* ── The page ─────────────────────────────────────────────────────── */

const smooth01 = (v: number) => ss(0, 1, v)

/**
 * Fits the game into its scene on /threshold. The canvases sit above the
 * page's vignette but are only visible while the sticky stage fully covers
 * the viewport, so the page and the game never meet at an edge: as the
 * stage pins, the game surfaces over the page's own night; before it
 * unpins, it has dissolved back into it.
 */
export function mount(scene: HTMLElement) {
  const root = document.documentElement
  const stage = scene.querySelector<HTMLElement>(".stage")!
  const sky = scene.querySelector<HTMLCanvasElement>(".drift-sky")!
  const detail = scene.querySelector<HTMLCanvasElement>(".drift-detail")!
  const buttons = [
    ...document.querySelectorAll<HTMLButtonElement>(
      '.controls [data-action^="drift-"]'
    ),
  ]
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)")
  const drift = createDrift(stage, sky, detail)

  let vis = 0 // how much of the game shows, 0–1
  // Leaving: "fade" lets the game dissolve, "glide" scrolls away while it stays down
  let leaving: {
    phase: "fade" | "glide"
    to: () => number
    since: number
  } | null = null
  let live = false
  let showing = false
  let near = false
  let raf = 0
  let last = 0
  let drawing = false
  // On each entry the screen first holds on night with only the hint line,
  // then the game surfaces.
  let released = false
  let holdFrom = 0
  let hintWanted = false

  // A hint says how to play and how to move on (one finger can't scroll
  // here): it surfaces each time the stage settles, alone at first, and
  // fades a few seconds after the reader first touches or points at the game.
  let hintTimer = 0
  const showHint = (on: boolean) => {
    clearTimeout(hintTimer)
    hintTimer = 0
    scene.classList.toggle("is-hint", on)
  }
  const dismissHint = () => {
    if (hintTimer || !scene.classList.contains("is-hint")) return
    hintTimer = window.setTimeout(
      () => scene.classList.remove("is-hint"),
      PAGE.hintSecs * 1000
    )
  }
  detail.addEventListener("pointerdown", dismissHint)
  detail.addEventListener("pointermove", dismissHint)
  detail.addEventListener("keydown", dismissHint)

  // Where the scene's pinned run is: 0 as the stage pins, 1 as it lets go
  const progress = () => {
    const r = scene.getBoundingClientRect()
    const run = r.height - stage.offsetHeight
    return run > 0 ? Math.min(1, Math.max(0, -r.top / run)) : 0
  }

  const paused = () => root.classList.contains("is-paused")
  drift.setPaused(paused())
  new MutationObserver(() => drift.setPaused(paused())).observe(root, {
    attributes: true,
    attributeFilter: ["class"],
  })

  const glide = (to: number) =>
    window.scrollTo({
      top: to,
      behavior: reduceMotion.matches ? "instant" : "smooth",
    })

  function tick(ms: number) {
    raf = 0
    const dt = last ? Math.min(0.1, (ms - last) / 1000) : 0
    last = ms

    // The hard limit: 0 whenever the stage isn't fully covering the viewport
    const p = progress()
    const cap = smooth01(p / PAGE.edge) * smooth01((1 - p) / PAGE.edge)
    if (cap === 0) {
      released = false // a fresh entry holds again
      holdFrom = 0
    } else if (!released && cap >= 1 && !leaving) {
      holdFrom ||= ms
      if (ms - holdFrom >= PAGE.hintHold * 1000) released = true
    }
    const wantHint = cap >= 1 && !leaving
    if (wantHint !== hintWanted) {
      hintWanted = wantHint
      showHint(wantHint)
    }
    const open = released ? cap : 0
    if (leaving) {
      vis = ease(vis, 0, PAGE.tauOut, dt)
      if (leaving.phase === "fade" && vis <= PAGE.gone) {
        leaving.phase = "glide"
        leaving.since = ms
        glide(leaving.to())
      } else if (
        leaving.phase === "glide" &&
        (cap === 0 || ms - leaving.since > PAGE.glideHold * 1000)
      )
        leaving = null
    } else if (open > vis) vis = ease(vis, open, PAGE.tauIn, dt)
    vis = Math.min(vis, open)
    if (vis < 0.001) vis = 0
    scene.style.setProperty("--drift-vis", vis.toFixed(4))

    const nowLive = cap >= 1 && !leaving && released
    if (nowLive !== live) {
      live = nowLive
      scene.classList.toggle("is-live", live)
      drift.setEnabled(live)
    }
    const nowShowing = showing ? vis > PAGE.buttonsOff : vis > PAGE.buttonsOn
    if (nowShowing !== showing) {
      showing = nowShowing
      root.classList.toggle("is-drift-game", showing)
      for (const b of buttons) b.hidden = !showing
    }

    // Frames run only while the game shows
    if (vis > 0) {
      if (!drawing) drift.sync(ms)
      drift.frame(ms)
      drawing = true
    } else drawing = false

    if (near || vis > 0 || leaving) raf = requestAnimationFrame(tick)
    else last = 0
  }
  function kick() {
    if (!raf) raf = requestAnimationFrame(tick)
  }

  new IntersectionObserver(([e]) => {
    near = e.isIntersecting
    if (near) kick()
  }).observe(scene)
  new ResizeObserver(() => drift.resize()).observe(stage)

  // Continue and back: let the game dissolve, then glide
  const docY = (el: Element) => el.getBoundingClientRect().top + scrollY
  function leave(to: () => number) {
    if (leaving) return
    leaving = { phase: "fade", to, since: 0 }
    kick()
  }
  const toCountUp = () => docY(document.querySelector(".scene-rise")!)
  const toTask = () => docY(document.querySelector(".task") ?? scene)
  drift.onSwipe = (dir) => leave(dir < 0 ? toCountUp : toTask)

  // The page's own click handler ignores these namespaced actions
  document.addEventListener("click", (e) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>(
      '[data-action^="drift-"]'
    )
    if (!btn) return
    const action = btn.dataset.action
    if (action === "drift-watch") {
      const on = btn.getAttribute("aria-pressed") !== "true"
      btn.setAttribute("aria-pressed", String(on))
      drift.setWatch(on)
    } else if (action === "drift-mode") {
      const wind = btn.dataset.mode !== "wind"
      btn.dataset.mode = wind ? "wind" : "wake"
      btn.textContent = "Shift: " + (wind ? "Wind turns" : "Wake")
      drift.setMode(wind ? "wind" : "wake")
    } else if (action === "drift-continue") {
      leave(toCountUp)
    }
  })

  kick()
}
