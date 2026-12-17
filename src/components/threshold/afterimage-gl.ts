/* ─────────────────────────────────────────────────────────────
   Drift: soft light on the GPU (ported unchanged from sketch v0.5.5).

   Every gradient (sky, trail ribbon, finger glow, ripples, seed glow)
   is drawn procedurally with Gaussian falloffs, so no edge forms a
   visible ring. Best path (WebGL2 + EXT_color_buffer_float): all light
   is summed in a half-float buffer, then rounded to 8-bit colour once,
   with ±1-step triangular dither plus a faint static grain, capped near
   black. Fallback (plain WebGL): each layer dithers its own
   contribution, capped by that contribution so no noise box appears.
   Without WebGL the caller draws in 2D.
   ───────────────────────────────────────────────────────────── */

import { GRAIN, RIBBON, SKY, type RGB } from "./afterimage-config"

/** Shared, mutable drawing size: CSS px and device pixel ratio */
export type Dims = { W: number; H: number; DPR: number }

export type RibbonPoint = {
  x: number
  y: number
  nx: number
  ny: number
  w: number
  al: number
  gl: number
}

export type Light = {
  mode: "float" | "layer"
  resize(): void
  begin(warm: number, cool: number, lift: number): void
  glow(
    cx: number,
    cy: number,
    rad: number,
    peak: number,
    kk: number,
    c0: RGB,
    c1: RGB,
    mixEnd: number,
    ringR?: number,
    ringW?: number
  ): void
  ribbon(D: RibbonPoint[]): void
  end(): void
}

// A GLSL float literal (GLSL ES 1.0 won't promote an int literal)
const f = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : String(v))

type Uniforms = { pr: WebGLProgram } & Record<
  string,
  WebGLUniformLocation | null
>

/**
 * Returns null when WebGL is unavailable or a shader fails, so the
 * caller uses its 2D fallback. onLost runs on context loss (for example
 * iPadOS backgrounding): fall back to 2D rather than freeze.
 */
export function createLight(
  sk: HTMLCanvasElement,
  dims: Dims,
  onLost: () => void
): Light | null {
  let g: WebGL2RenderingContext | WebGLRenderingContext | null = null
  let v2 = false
  const opts = { alpha: false, antialias: false, depth: false }
  try {
    g = sk.getContext("webgl2", opts) as WebGL2RenderingContext | null
    v2 = !!g
  } catch {
    /* fall through */
  }
  if (!g)
    try {
      g = sk.getContext("webgl", opts) as WebGLRenderingContext | null
    } catch {
      /* fall through */
    }
  if (!g) return null
  const gl = g

  try {
    const HEAD = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform float uDither,uSeed;
float ign(vec2 q){return fract(52.9829189*fract(dot(q,vec2(.06711056,.00583715))));} // Jimenez 2014
float tri(float u){float v=u*2.-1.;return sign(v)*(1.-sqrt(1.-abs(v)));}              // uniform -> triangular [-1,1)
vec3 tpdf(vec2 q){return vec3(tri(ign(q)),tri(ign(q+vec2(47.,17.))),tri(ign(q+vec2(13.,71.))));}
vec3 layerDither(vec3 c){return c+tpdf(gl_FragCoord.xy+uSeed)*min(vec3(1./255.),c)*uDither;}
`
    const VS_FULL =
      "attribute vec2 p;varying vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}"
    const VS_QUAD =
      "attribute vec2 p;uniform vec2 uC,uR;void main(){gl_Position=vec4(uC+p*uR,0.,1.);}"
    const VS_RIB =
      "attribute vec2 p;attribute float v;attribute vec3 a;uniform vec2 scr;varying float vv;varying vec3 va;void main(){vv=v;va=a;gl_Position=vec4(p.x/scr.x*2.-1.,1.-p.y/scr.y*2.,0.,1.);}"
    const FS_SKY =
      HEAD +
      `uniform vec2 res;uniform float warm,cool,lift,uGrain;
const vec3 NIGHT=vec3(7.,6.,13.)/255.,COVER=vec3(25.,20.,51.)/255.,GOLD=vec3(217.,180.,106.)/255.,HALO=vec3(185.,166.,255.)/255.;
void main(){
  vec2 px=gl_FragCoord.xy;float y=1.-px.y/res.y,R=max(res.x,res.y);
  vec3 c=mix(mix(NIGHT,COVER,${f(SKY.top)}+lift*${f(SKY.topLift)}),mix(NIGHT,COVER,${f(SKY.bottom)}+lift*${f(SKY.bottomLift)}),smoothstep(0.,1.,y));
  float dg=distance(px,vec2(res.x*${f(SKY.warmX)},res.y*(${f(SKY.warmY)})))/(R*${f(SKY.reach)});
  c=mix(c,GOLD,(${f(SKY.warmBase)}+warm*${f(SKY.warmGain)}+lift*${f(SKY.warmLift)})*exp(-dg*dg*${f(SKY.falloff)}));
  float dc=distance(px,vec2(res.x*${f(SKY.coolX)},res.y*${f(SKY.coolY)}))/(R*${f(SKY.reach)});
  c=mix(c,HALO,(${f(SKY.coolBase)}+cool*${f(SKY.coolGain)})*exp(-dc*dc*${f(SKY.falloff)}));
  vec3 cap=max(vec3(.5/255.),min(c,1.-c));
  gl_FragColor=vec4(c+tpdf(px+uSeed)*min(vec3((1.+uGrain)/255.),cap)*uDither,1.);
}`
    const FS_GLOW =
      HEAD +
      `uniform vec2 ctr;uniform float rad,peak,kk,ringR,ringW,mixEnd;uniform vec3 c0,c1;
void main(){
  float d=distance(gl_FragCoord.xy,ctr)/rad;
  float I=ringW>0.?peak*exp(-pow((d-ringR)/ringW,2.)):peak*exp(-d*d*kk);
  I*=1.-smoothstep(.85,1.,d);
  gl_FragColor=vec4(max(layerDither(mix(c0,c1,smoothstep(0.,mixEnd,d))*I),0.),0.);
}`
    // Gaussian cross-section: soft outer light, a mid layer and a fine bright
    // core; edges fall smoothly to zero
    const FS_RIB =
      HEAD +
      `uniform vec3 cH,cC;varying float vv;varying vec3 va;
void main(){
  float v2=vv*vv;
  float w=1.-v2;vec3 c=cH*(1.875*va.x*w*w+va.y*exp(-v2*2.7)*w)+cC*(va.z*exp(-v2*22.));
  gl_FragColor=vec4(max(layerDither(c),0.),0.);
}`
    const FS_RES =
      HEAD +
      `uniform sampler2D acc;uniform float uGrain;varying vec2 uv;
void main(){
  vec3 c=texture2D(acc,uv).rgb;
  vec3 cap=max(vec3(.5/255.),min(c,1.-c));             // pure black stays noise-free
  gl_FragColor=vec4(c+tpdf(gl_FragCoord.xy)*min(vec3((1.+uGrain)/255.),cap),1.);
}`

    const sh = (t: number, src: string) => {
      const o = gl.createShader(t)!
      gl.shaderSource(o, src)
      gl.compileShader(o)
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(o) ?? "shader")
      return o
    }
    const prog = (vs: string, fs: string, unis: string[]): Uniforms => {
      const pr = gl.createProgram()!
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs))
      gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs))
      gl.bindAttribLocation(pr, 0, "p")
      gl.bindAttribLocation(pr, 1, "v")
      gl.bindAttribLocation(pr, 2, "a")
      gl.linkProgram(pr)
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS))
        throw new Error(gl.getProgramInfoLog(pr) ?? "program")
      const L: Uniforms = { pr }
      for (const u of unis.concat(["uDither", "uSeed"]))
        L[u] = gl.getUniformLocation(pr, u)
      return L
    }
    const P_SKY = prog(VS_FULL, FS_SKY, [
      "res",
      "warm",
      "cool",
      "lift",
      "uGrain",
    ])
    const P_GLOW = prog(VS_QUAD, FS_GLOW, [
      "uC",
      "uR",
      "ctr",
      "rad",
      "peak",
      "kk",
      "ringR",
      "ringW",
      "mixEnd",
      "c0",
      "c1",
    ])
    const P_RIB = prog(VS_RIB, FS_RIB, ["scr", "cH", "cC"])
    const P_RES = prog(VS_FULL, FS_RES, ["acc", "uGrain"])
    const buf = (d: Float32Array) => {
      const b = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW)
      return b
    }
    const B_FULL = buf(new Float32Array([-1, -1, 3, -1, -1, 3]))
    const B_QUAD = buf(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]))
    const B_RIB = gl.createBuffer()

    // half-float accumulation target, when supported
    let fbo: WebGLFramebuffer | null = null
    let tex: WebGLTexture | null = null
    const hasF = v2 && gl.getExtension("EXT_color_buffer_float")
    const makeTarget = () => {
      if (!hasF) return
      const g2 = gl as WebGL2RenderingContext
      if (!tex) {
        tex = g2.createTexture()
        fbo = g2.createFramebuffer()
      }
      g2.bindTexture(g2.TEXTURE_2D, tex)
      g2.texImage2D(
        g2.TEXTURE_2D,
        0,
        g2.RGBA16F,
        sk.width,
        sk.height,
        0,
        g2.RGBA,
        g2.HALF_FLOAT,
        null
      )
      for (const [k, v] of [
        [g2.TEXTURE_MIN_FILTER, g2.NEAREST],
        [g2.TEXTURE_MAG_FILTER, g2.NEAREST],
        [g2.TEXTURE_WRAP_S, g2.CLAMP_TO_EDGE],
        [g2.TEXTURE_WRAP_T, g2.CLAMP_TO_EDGE],
      ])
        g2.texParameteri(g2.TEXTURE_2D, k, v)
      g2.bindFramebuffer(g2.FRAMEBUFFER, fbo)
      g2.framebufferTexture2D(
        g2.FRAMEBUFFER,
        g2.COLOR_ATTACHMENT0,
        g2.TEXTURE_2D,
        tex,
        0
      )
      if (
        g2.checkFramebufferStatus(g2.FRAMEBUFFER) !== g2.FRAMEBUFFER_COMPLETE
      ) {
        g2.bindFramebuffer(g2.FRAMEBUFFER, null)
        fbo = null
        tex = null
        G.mode = "layer"
      }
      g2.bindFramebuffer(g2.FRAMEBUFFER, null)
    }
    const attrs = (rib: boolean) => {
      if (rib) {
        gl.enableVertexAttribArray(0)
        gl.enableVertexAttribArray(1)
        gl.enableVertexAttribArray(2)
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0)
        gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 24, 8)
        gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 24, 12)
      } else {
        gl.disableVertexAttribArray(1)
        gl.disableVertexAttribArray(2)
        gl.enableVertexAttribArray(0)
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
      }
    }
    let seed = 0
    const bindProgram = (L: Uniforms) => {
      gl.useProgram(L.pr)
      gl.uniform1f(L.uDither, G.mode === "float" ? 0 : 1)
      gl.uniform1f(L.uSeed, (seed += 37.7) % 977)
    }
    let ribData = new Float32Array(6 * 8000)
    const [soft, mid, core] = [RIBBON.soft, RIBBON.mid, RIBBON.core]

    const G: Light = {
      mode: hasF ? "float" : "layer",
      resize() {
        gl.viewport(0, 0, sk.width, sk.height)
        if (G.mode === "float") makeTarget()
      },
      begin(warm, cool, lift) {
        seed = 0
        if (G.mode === "float") gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
        gl.viewport(0, 0, sk.width, sk.height)
        gl.disable(gl.BLEND)
        bindProgram(P_SKY)
        gl.uniform2f(P_SKY.res, sk.width, sk.height)
        gl.uniform1f(P_SKY.warm, warm)
        gl.uniform1f(P_SKY.cool, cool)
        gl.uniform1f(P_SKY.lift, lift)
        gl.uniform1f(P_SKY.uGrain, GRAIN)
        gl.bindBuffer(gl.ARRAY_BUFFER, B_FULL)
        attrs(false)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.ONE, gl.ONE)
      },
      glow(cx, cy, rad, peak, kk, c0, c1, mixEnd, ringR, ringW) {
        if (peak <= 0.0005 || rad <= 0) return
        const { W, H, DPR } = dims
        bindProgram(P_GLOW)
        gl.uniform2f(P_GLOW.uC, (cx / W) * 2 - 1, 1 - (cy / H) * 2)
        gl.uniform2f(P_GLOW.uR, (rad / W) * 2, (rad / H) * 2)
        gl.uniform2f(P_GLOW.ctr, cx * DPR, (H - cy) * DPR)
        gl.uniform1f(P_GLOW.rad, rad * DPR)
        gl.uniform1f(P_GLOW.peak, peak)
        gl.uniform1f(P_GLOW.kk, kk)
        gl.uniform1f(P_GLOW.ringR, ringR || 0)
        gl.uniform1f(P_GLOW.ringW, ringW || 0)
        gl.uniform1f(P_GLOW.mixEnd, mixEnd || 1)
        gl.uniform3f(P_GLOW.c0, c0[0] / 255, c0[1] / 255, c0[2] / 255)
        gl.uniform3f(P_GLOW.c1, c1[0] / 255, c1[1] / 255, c1[2] / 255)
        gl.bindBuffer(gl.ARRAY_BUFFER, B_QUAD)
        attrs(false)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      },
      ribbon(D) {
        const N = D.length
        if (N < 2) return
        if (ribData.length < N * 12) ribData = new Float32Array(N * 24)
        let o = 0
        for (let k = 0; k < N; k++) {
          const q = D[k]
          const hw = q.w * RIBBON.halfWidth
          for (const sgn of [1, -1]) {
            ribData[o++] = q.x + q.nx * hw * sgn
            ribData[o++] = q.y + q.ny * hw * sgn
            ribData[o++] = sgn
            ribData[o++] = (soft[0] + soft[1] * q.gl) * q.al
            ribData[o++] = (mid[0] + mid[1] * q.gl) * q.al
            ribData[o++] = (core[0] + core[1] * q.gl) * q.al
          }
        }
        bindProgram(P_RIB)
        gl.uniform2f(P_RIB.scr, dims.W, dims.H)
        gl.uniform3f(P_RIB.cH, 185 / 255, 166 / 255, 1)
        gl.uniform3f(P_RIB.cC, 227 / 255, 221 / 255, 243 / 255)
        gl.bindBuffer(gl.ARRAY_BUFFER, B_RIB)
        gl.bufferData(gl.ARRAY_BUFFER, ribData.subarray(0, o), gl.DYNAMIC_DRAW)
        attrs(true)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, N * 2)
      },
      end() {
        if (G.mode !== "float") return
        gl.disable(gl.BLEND)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, sk.width, sk.height)
        gl.useProgram(P_RES.pr)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.uniform1i(P_RES.acc, 0)
        gl.uniform1f(P_RES.uGrain, GRAIN)
        gl.bindBuffer(gl.ARRAY_BUFFER, B_FULL)
        attrs(false)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      },
    }
    sk.addEventListener("webglcontextlost", (e) => {
      e.preventDefault()
      onLost()
    })
    return G
  } catch (e) {
    console.warn("WebGL light disabled:", e instanceof Error ? e.message : e)
    return null
  }
}
