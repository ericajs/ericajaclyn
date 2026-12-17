/* ─────────────────────────────────────────────────────────────
   Afterimage: every tuning value, copied from the approved sketch
   (threshold-drift-sketch v0.5.5). Do not retune these: Erica
   approved v0.5.5 exactly. Values marked ×U are scaled by the
   screen unit U at use, as in the sketch.

   Only OVERLAY and CUE (at the end) are new: they set how Afterimage
   is found and opened on Welcome back, and touch nothing inside it.
   ───────────────────────────────────────────────────────────── */

export type RGB = readonly [number, number, number]

export const COLOUR = {
  night: [7, 6, 13],
  cover: [25, 20, 51],
  ink: [227, 221, 243],
  halo: [185, 166, 255],
  gold: [217, 180, 106],
  goldHeart: [255, 226, 160], // seed's warm core, at its centre
  goldMote: [255, 222, 150],
  seedBody: "rgba(118,96,66,.9)",
  /** ~1 in 3 stardust specks are violet or blue */
  stardust: [
    [150, 120, 255],
    [120, 135, 255],
    [100, 150, 250],
  ],
} as const satisfies Record<string, RGB | string | readonly RGB[]>

/** Screen unit U = clamp(min(W,H) / ref, min, max) */
export const SCREEN = { ref: 600, min: 0.55, max: 1.4, maxDpr: 2 }

export const CLOCK = {
  maxDt: 0.1, // s
  simHz: 120,
  reducedMotionRate: 0.5, // time runs at half speed under reduced motion
  adaptFps: 24, // below this for adaptSecs, step down to per-layer dither
  adaptSecs: 3,
}

/** Static grain in 8-bit steps on top of the 1-step dither */
export const GRAIN = 1

export const KEYS = {
  steadyTop: 130, // px/s
  suddenTop: 1100, // px/s with Shift
  tauSudden: 0.05,
  tauMove: 0.9,
  tauRelease: 0.6,
  idle: 0.5,
}

/** Presence: a critically damped point following the hand */
export const PRESENCE = {
  omega: 12.5,
  tauAcc: 0.15,
  startX: 0.5, // × W
  startY: 0.72, // × H
}

/** The hand's real motion, lightly smoothed, for reading sudden */
export const HAND = { tauVel: 0.06, tauAcc: 0.08 }

export const WEIGHTS = {
  tauLiveOn: 0.15,
  tauLiveOff: 1,
  tauWatch: 1.4,
  tauMode: 1.5,
}

export const ONSET = {
  awaySecs: 1.5, // contact after this much absence draws the seed in at once
  tauLive: 3.2,
  tauAway: 0.8,
  min: 0.02,
  maxSpeed: 220, // ×U
  gain: 1.4,
  tau: 0.18,
  dragRelief: 0.7,
}

export const SUDDEN = {
  speedFrom: 700, // ×U
  speedTo: 1600, // ×U
  accFrom: 9000, // ×U
  accTo: 22000, // ×U
  tauRise: 0.08,
  tauFall: 0.9,
}

export const STEADY = {
  speedMin: 10, // ×U
  speedMax: 380, // ×U
  accMax: 2400, // ×U
  stillSpeed: 8, // px/s, unscaled
  capStill: 2,
  capMoving: 9,
  decayStill: 2,
  decayMoving: 1.5,
  rampFrom: 0.4,
  rampTo: 1.8,
  tauRise: 0.5,
  tauFall: 0.9,
}

export const STILL = {
  speed: 8, // px/s, unscaled
  decay: 4,
  shiftFrom: 1.2, // s still before the shift starts
  shiftTo: 5, // s still for a full shift
  tauRise: 1.2,
  tauFall: 1.6,
}

export const TEMPER = { tau: 8 }

export const TRAIL = {
  inkSpeed: 14, // ×U
  inkStep: 3, // ×U
  sampleEvery: 0.05, // s
  sampleSpeed: 14, // ×U
  life: 4, // s on the trail clock
  maxSamples: 200,
  maxInk: 1500,
  holdFrom: 0.3, // trail clock holds within ~1 s of going still
  holdTo: 1.2,
}

export const TURN = { speed: 25, tau: 8 } // speed ×U

export const WIND = {
  gain: 1.1,
  clamp: 2.8,
  tau: 2.5,
  tauRelax: 40,
  min: 0.01,
  base: 9,
  wobble: 3,
  wobbleRate: 0.13,
  boost: 40,
}

export const FLOW = {
  drift: 0.03,
  swayRate: 0.071,
  sway: 1.3,
  rippleXRate: 0.21,
  rippleX: 0.004,
  rippleYRate: 0.17,
  rippleY: 0.005,
  ripple: 0.45,
  wakeMin: 0.01,
  reach: 200000, // ×U²
  width: 27000, // ×U²
  ageTau: 2.5,
  min: 0.015,
  gain: 95, // ×U
  sat: 1.6,
}

export const SEED = {
  radius: 0.034, // × min(W,H)
  radiusMin: 19,
  radiusMax: 32,
  startSpin: 0.05,
  push: 1600,
  pushReach: 260, // ×U
  spin: 2.2,
  halo: 80, // ×U, never caught inside this
  pull: 160,
  pullRamp: 160, // ×U
  cushion: 120,
  cushionSteady: 120,
  watchX: 0.22,
  watchXRate: 0.09,
  watchY: 0.16,
  watchYRate: 0.13,
  watchYPhase: 1,
  watchGain: 0.12,
  watchMin: 0.01,
  home: 0.3, // × min(W,H)
  homeGain: 0.5,
  homeSudden: 0.8,
  edge: 40,
  edgeBottom: 70,
  edgeK: 6,
  drag: 0.9,
  maxSpeed: 340, // ×U
  idleSpin: 0.04,
  idleSpinRate: 0.4,
  tauSpin: 1.6,
  tauLean: 0.25,
}

export const HAIRS = {
  count: 210,
  countReduced: 150,
  lengthBase: 0.3,
  lengthRange: 0.95,
  curl: 1.8,
  offset: 7,
  swayRate: 1.1,
  sway: 0.08,
  lean: 0.05,
  leanMax: 0.9,
  leanTip: 0.6,
  leanMid: 0.15,
  /** [lineWidth, alpha]: soft pass, mid pass, fine pass */
  passes: [
    [4.5, 0.022],
    [2, 0.05],
    [0.5, 0.24],
  ],
  bodyW: 1.5,
  bodyH: 2.4,
} as const

export const MOTES = {
  count: 64,
  countReduced: 26,
  zMin: 0.15,
  zRange: 0.85,
  speedBase: 0.35,
  speedDepth: 0.65,
  tau: 0.6,
  wrap: 8,
  alphaBase: 0.05,
  alphaDepth: 0.13,
  streakMin: 0.08,
  streakWidth: 0.5,
  streakWidthDepth: 0.8,
  streakLength: 0.35,
  sizeBase: 0.5,
  sizeDepth: 0.9,
}

export const RIBBON = {
  step: 4, // ×U
  glintWave: 320, // ×U
  glintSpeed: 110, // ×U
  fastFrom: 400, // ×U
  fastTo: 1300, // ×U
  fastThin: 0.75,
  headLength: 48, // ×U
  widthLife: 6,
  headBase: 0.15,
  headGain: 0.85,
  widthScale: 0.5,
  glintPower: 3,
  wakeBoost: 1.6, // the trail brightens as Wake takes hold
  /** WebGL: ribbon half-width multiple and layer intensities (base, glint) */
  halfWidth: 2.6,
  soft: [0.04, 0.04],
  mid: [0.05, 0.04],
  core: [0.07, 0.07],
  /** 2D fallback layers: [width multiple, colour, base alpha, glint alpha] */
  fallback: [
    [2.6, "halo", 0.04, 0.04],
    [1.4, "halo", 0.05, 0.04],
    [0.5, "ink", 0.07, 0.07],
  ],
} as const

export const SPARKS = {
  rateMoving: 220,
  rateWake: 88,
  max: 700,
  recent: 80,
  speedBase: 6, // ×U
  speedRange: 16, // ×U
  stardust: 0.32,
  halo: 0.35,
  spread: 1.4,
  scatter: 7, // ×U
  jitter: 4, // ×U
  lifeBase: 0.8,
  lifeRange: 1.2,
  sizeBase: 0.12,
  sizeRange: 0.38,
  sizePower: 2.2,
  brightBase: 0.55,
  brightRange: 0.45,
  flickerBase: 1,
  flickerRange: 2,
  drag: 0.6,
  near: 90, // ×U
  attack: 0.12,
  decayPower: 1.6,
  twinkleBase: 0.8,
  twinkle: 0.2,
  shrink: 0.6,
  sizeFar: 0.45,
  sizeNear: 0.65,
  alphaFar: 0.35,
  alphaNear: 0.9,
}

export const GLOW = {
  breathSecs: 12,
  sizeBase: 18, // ×U
  sizeSteady: 12, // ×U
  spring: 80,
  damping: 0.6,
  moveFrom: 10, // ×U
  moveTo: 140, // ×U
  moveBase: 0.6,
  moveSteady: 0.4,
  touchTau: 0.7,
  keyboardFloor: 0.22,
  tauRise: 0.25,
  tauFall: 0.45,
  min: 0.005,
  radiusBase: 56, // ×U
  radiusGlow: 34, // ×U
  breath: 0.08,
  peak: 0.11,
  peakBreath: 0.03,
  falloff: 4.5,
  fallbackMid: 0.4,
  fallbackMidAlpha: 0.05,
}

export const RINGS = {
  sudden: 0.5,
  gap: 0.5, // s
  life: 0.9, // s
  start: 18, // ×U
  grow: 110, // ×U
  reach: 1.2,
  peak: 0.07,
  ringR: 0.78,
  ringW: 0.2,
  fallbackInner: 0.6,
  fallbackMid: 0.55,
}

export const SEED_LIGHT = {
  nearFrom: 80, // ×U
  nearTo: 320, // ×U
  haloSize: 3.3,
  haloSizeNear: 0.8,
  heartSize: 1.7,
  heartSizeNear: 0.4,
  shimmerA: 0.9,
  shimmerB: 0.37,
  shimmerBPhase: 1.3,
  haloPeak: 0.34,
  heartPeak: 0.3,
  farBase: 0.55,
  nearGain: 0.45,
  shimmerBase: 0.8,
  shimmerGain: 0.2,
  falloff: 4.5,
  haloMix: 0.55,
  heartMix: 0.6,
  /** Baked 2D fallback sprites */
  spriteSize: 256,
  spriteHaloMix: 0.55,
  spriteHeartMix: 0.6,
}

export const GOLD_DUST = {
  rate: 10,
  rateNear: 8,
  max: 70,
  spawn: 0.35, // × seed radius
  speedBase: 5, // ×U
  speedRange: 10, // ×U
  inherit: 0.3,
  lifeBase: 1.4,
  lifeRange: 1.4,
  sizeBase: 0.3,
  sizeRange: 0.35,
  attack: 0.15,
  alphaBase: 0.45,
  alphaNear: 0.35,
}

/** Sky: Threshold night, warmed by steadiness, cooled by restlessness, lifted by stillness */
export const SKY = {
  top: 0.16,
  topLift: 0.12,
  bottom: 0.5,
  bottomLift: 0.16,
  warmX: 0.5,
  warmY: -0.15, // gold rises from below the bottom edge
  coolX: 0.5,
  coolY: 1.15, // halo from above the top edge
  reach: 0.8, // × max(W,H)
  warmBase: 0.02,
  warmGain: 0.09,
  warmLift: 0.02,
  coolBase: 0.015,
  coolGain: 0.06,
  falloff: 3.5,
  /** 2D fallback (y down): gold below the bottom, halo above the top */
  fallbackWarmY: 1.15,
  fallbackCoolY: -0.15,
}

/* ── OVERLAY: new for the port, not from the sketch ─────────────
   Afterimage opens as a full-screen layer over Welcome back: the night
   rises, the hint holds alone for a moment, then the seed surfaces. */
export const OVERLAY = {
  /** Seconds for the night to rise over the page, and to fall (eased at
      both ends, so it never snaps) */
  nightSecs: 1.6,
  /** Seconds the hint holds alone on the night before the seed surfaces */
  hintHold: 3,
  /** Seconds (time constant): the seed surfaces quickly */
  tauIn: 0.2,
  /** Seconds (time constant): on return, the seed dissolves before the night falls */
  tauOut: 0.35,
  /** Visibility at which the seed has dissolved */
  gone: 0.03,
  /** px of average two-finger travel that reads as a swipe */
  swipe: 36,
  /** Seconds the hint stays after the reader first touches or points at it */
  hintSecs: 6,
}

/** The cue on Welcome back */
export const CUE = {
  /** Seconds resting on Welcome back before the seed appears */
  restSecs: 3,
  /** Seconds the seed takes to drift out of the door (readers) */
  driftSecs: 9,
  /** Seconds after the seed starts before the line fades in */
  lineDelay: 2.5,
}
