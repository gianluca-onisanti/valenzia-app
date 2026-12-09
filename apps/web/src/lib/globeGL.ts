/**
 * O globo na placa de video (WebGL2).
 *
 * A mesma conta de globe.ts -- para cada pixel do disco, que ponto da esfera
 * esta ali e que cor o mapa guarda nele --, so que feita pela GPU, em todos os
 * pixels ao mesmo tempo. Na CPU a esfera so dava ~25 quadros por segundo em
 * meia resolucao; aqui gira a 60, em resolucao cheia, e com mipmaps a pele
 * nao cintila quando o mapa inteiro cabe em poucos pixels.
 *
 * As nuvens tambem moram aqui. Saem de um ruido gerado uma vez na propria
 * placa (em faixas, um pedaco por quadro, para nada travar) e da agua do
 * mapa: onde ha mar por perto ha umidade, e as faixas de latitude decidem o
 * resto -- a zona de convergencia do equador cheia, os desertos dos ~25 graus
 * limpos, as tempestades dos ~55 graus. Elas andam com os ventos de cada
 * faixa (alisios para oeste, ventos de oeste nas medias latitudes), com a
 * troca suave de duas camadas de ruido para nunca esticar demais.
 */
import { basis, type Rotation } from './globe'

/** Luz vinda de cima e da esquerda -- a mesma de globe.ts. */
const LIGHT = [-0.42, 0.44, 0.79]

/** Largura da textura de nuvens (a altura e a metade). */
const CLOUD_W = 2048
/** Linhas da textura de nuvens geradas por quadro. */
const CLOUD_STRIP = 128
/** Segundos de cada ciclo da troca de camadas das nuvens. */
const CLOUD_PERIOD = 90
/** Quanto (em voltas por ciclo) o vento mais forte arrasta as nuvens. */
const CLOUD_DRIFT = 0.05

export interface GlobeFrame {
  /** Tamanho do desenho, em pixels do aparelho. */
  width: number
  height: number
  cx: number
  cy: number
  r: number
  rot: Rotation
  roll: number
  /** Segundos, para as nuvens andarem. */
  time: number
  /** 0 a 1: quanto das nuvens aparece (some e volta suave). */
  clouds: number
  /** -1 no corpo retrogrado: os ventos sopram ao contrario. */
  windSign: number
}

const VERT = `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`

/** Ruido simplex 3D (Ian McEwan, Ashima Arts -- licenca MIT). */
const SIMPLEX = `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
`

/**
 * Gera a textura das nuvens: R e G sao dois campos de ruido independentes (as
 * duas camadas que se revezam), B e a cobertura -- quanto do ceu fica nublado
 * ali, pela umidade e pela latitude.
 */
const CLOUD_GEN = `#version 300 es
precision highp float;
uniform vec2 u_size;
uniform float u_freq;
uniform sampler2D u_moisture;
out vec4 o;
${SIMPLEX}
float fbm(vec3 p, int octaves) {
  float sum = 0.0, amp = 0.5, norm = 0.0;
  for (int i = 0; i < 7; i++) {
    if (i >= octaves) break;
    sum += amp * snoise(p);
    norm += amp;
    p = p * 2.03 + vec3(1.7, -3.1, 2.3);
    amp *= 0.52;
  }
  return sum / norm;
}
float field(vec3 p) {
  // Distorce o dominio: redemoinhos e frentes, em vez de bolhas redondas.
  vec3 q = vec3(fbm(p + vec3(0.0, 0.0, 0.0), 4), fbm(p + vec3(5.2, 1.3, 2.8), 4), fbm(p + vec3(1.7, 9.2, -4.1), 4));
  return fbm(p + 0.75 * q, 6);
}
const float PI = 3.141592653589793;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  float lon = (uv.x - 0.5) * 2.0 * PI;
  float lat = (0.5 - uv.y) * PI;
  vec3 s = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
  // Esticadas de leste a oeste, como as nuvens que o vento arrasta.
  vec3 p = s * u_freq * vec3(1.0, 1.7, 1.0);
  float a = field(p + vec3(11.3, -7.9, 3.1)) * 0.5 + 0.5;
  float b = field(p + vec3(-23.7, 15.2, 8.4)) * 0.5 + 0.5;
  float deg = abs(lat) * 180.0 / PI;
  // Faixas de latitude: convergencia equatorial cheia, desertos subtropicais
  // limpos, frentes das medias latitudes, ar polar seco.
  float band = 0.46
    + 0.26 * exp(-pow(deg / 9.0, 2.0))
    - 0.24 * exp(-pow((deg - 25.0) / 9.0, 2.0))
    + 0.16 * exp(-pow((deg - 56.0) / 11.0, 2.0))
    - 0.12 * smoothstep(70.0, 90.0, deg);
  float wet = texture(u_moisture, uv).r;
  // Mais nuvem onde ha agua por perto, mas a terra tambem tem a dela.
  float cover = clamp(band * (0.5 + 0.7 * wet), 0.04, 0.8);
  o = vec4(a, b, cover, 1.0);
}
`

/**
 * A esfera: a pele do mapa (com mipmaps e sem costura no antimeridiano),
 * a luz da tela, a sombra das nuvens no chao e as nuvens por cima.
 */
const SURFACE = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform sampler2D u_clouds;
uniform vec2 u_canvas;
uniform vec3 u_sphere;
uniform vec2 u_roll;
uniform mat3 u_basis;
uniform vec3 u_light;
uniform vec3 u_lightWorld;
uniform float u_cloudMix;
uniform float u_phase;
uniform float u_drift;
uniform float u_wind;
uniform float u_detail;
out vec4 o;
const float PI = 3.141592653589793;
const float TAU = 6.283185307179586;
${SIMPLEX}

/** Vento zonal (+ = para leste), por latitude em graus. */
float windAt(float deg) {
  float a = abs(deg);
  float s = a < 30.0 ? -mix(1.0, 0.35, a / 30.0)
          : a < 62.0 ? sin((a - 30.0) / 32.0 * PI)
          : -0.4 * sin((a - 62.0) / 28.0 * PI);
  return s * u_wind;
}

vec2 uvOf(vec3 w) {
  float lat = asin(clamp(w.y, -1.0, 1.0));
  float lon = atan(w.z, w.x);
  return vec2(lon / TAU + 0.5, 0.5 - lat / PI);
}

/** O ponto w girado no eixo do corpo: a longitude volta turn voltas. */
vec3 back(vec3 w, float turn) {
  float c = cos(turn * TAU), s = sin(turn * TAU);
  return vec3(w.x * c + w.z * s, w.y, w.z * c - w.x * s);
}

/**
 * Quanto de nuvem ha em uv (o ponto w), agora. gx e gy: as derivadas, sem
 * costura. fine: de perto, um ruido miudo feito aqui mesmo da o detalhe que
 * a textura nao tem -- andando junto com cada camada.
 */
float cloudAt(vec2 uv, vec3 w, vec2 gx, vec2 gy, float fine) {
  float deg = (0.5 - uv.y) * 180.0;
  float drift = windAt(deg) * u_drift;
  float f0 = fract(u_phase);
  float f1 = fract(u_phase + 0.5);
  float a = textureGrad(u_clouds, vec2(uv.x - drift * f0, uv.y), gx, gy).r;
  float b = textureGrad(u_clouds, vec2(uv.x - drift * f1 + 0.5, uv.y), gx, gy).g;
  if (fine > 0.0) {
    vec3 pa = back(w, drift * f0) * u_detail;
    vec3 pb = back(w, drift * f1 + 0.5) * u_detail + vec3(31.0, -17.0, 9.0);
    a += fine * (0.06 * snoise(pa) + 0.025 * snoise(pa * 2.3));
    b += fine * (0.06 * snoise(pb) + 0.025 * snoise(pb * 2.3));
  }
  float w0 = 1.0 - abs(2.0 * f0 - 1.0);
  float w1 = 1.0 - w0;
  // A mistura guarda o contraste: senao, no meio da troca, o ceu esvazia.
  float n = ((a - 0.5) * w0 + (b - 0.5) * w1) / sqrt(w0 * w0 + w1 * w1) + 0.5;
  float cover = textureGrad(u_clouds, uv, gx, gy).b;
  float d = smoothstep(1.0 - cover - 0.04, 1.0 - cover + 0.26, n);
  return d * d * (3.0 - 2.0 * d);
}

void main() {
  vec2 frag = vec2(gl_FragCoord.x, u_canvas.y - gl_FragCoord.y);
  float dx = frag.x - u_sphere.x;
  float dy = frag.y - u_sphere.y;
  float r = u_sphere.z;
  float dist = sqrt(dx * dx + dy * dy);
  // Borda macia de um pixel: sem serrilhado no contorno do disco.
  float edge = clamp(r - dist + 0.5, 0.0, 1.0);
  if (edge <= 0.0) discard;
  float nx = (dx * u_roll.x + dy * u_roll.y) / r;
  float ny = -(-dx * u_roll.y + dy * u_roll.x) / r;
  float nz = sqrt(max(1.0 - nx * nx - ny * ny, 0.0));
  vec3 w = u_basis * vec3(nx, ny, nz);
  vec2 uv = uvOf(w);
  // As derivadas de u pulam no antimeridiano: a outra metade da volta nao.
  vec2 uv2 = vec2(fract(uv.x + 0.5), uv.y);
  vec2 dx1 = dFdx(uv), dy1 = dFdy(uv), dx2 = dFdx(uv2), dy2 = dFdy(uv2);
  vec2 gx = vec2(abs(dx1.x) < abs(dx2.x) ? dx1.x : dx2.x, dx1.y);
  vec2 gy = vec2(abs(dy1.x) < abs(dy2.x) ? dy1.x : dy2.x, dy1.y);
  vec3 color = textureGrad(u_tex, uv, gx, gy).rgb;

  float d = dot(vec3(dx / r, -dy / r, nz), u_light);
  float shade = 0.62 + 0.38 * max(d, 0.0);
  color *= shade;

  if (u_cloudMix > 0.0) {
    // A sombra: a nuvem que esta entre este chao e a luz.
    // O detalhe miudo so entra quando um texel da nuvem passa de um pixel.
    float texels = max(abs(gx.x), abs(gy.x)) * ${CLOUD_W}.0 + max(abs(gx.y), abs(gy.y)) * ${CLOUD_W / 2}.0;
    float fine = 1.0 - smoothstep(0.6, 1.6, texels);
    vec3 ws = normalize(w + u_lightWorld * 0.012);
    float shadow = cloudAt(uvOf(ws), ws, gx, gy, 0.0);
    color *= 1.0 - 0.3 * shadow * u_cloudMix;
    float c = cloudAt(uv, w, gx, gy, fine);
    // Perto da borda o olhar atravessa mais ar: a nuvem fica mais densa.
    c = 1.0 - pow(1.0 - c, 1.0 + 1.2 * (1.0 - nz));
    vec3 cloud = vec3(0.96, 0.97, 1.0) * (0.7 + 0.42 * max(d, 0.0));
    color = mix(color, cloud, c * 0.94 * u_cloudMix);
  }
  o = vec4(color * edge, edge);
}
`

const MOISTURE_W = 512
const MOISTURE_H = 256

/**
 * A umidade do mapa para as nuvens: quanto de agua ha em volta de cada lugar,
 * de 0 a 1, numa grade pequena (512 x 256) borrada de algumas centenas de km.
 * `liquid[code]` diz se o material e liquido.
 */
export function moistureGrid(terrain: Uint16Array, width: number, height: number, liquid: Uint8Array): Uint8Array {
  const W = MOISTURE_W
  const H = MOISTURE_H
  const grid = new Float32Array(W * H)
  // Amostra 4 x 4 pontos de cada celula: barato e suficiente para a media.
  const SUB = 4
  for (let gy = 0; gy < H; gy++) {
    for (let gx = 0; gx < W; gx++) {
      let wet = 0
      for (let sy = 0; sy < SUB; sy++) {
        const y = Math.min(height - 1, Math.floor(((gy + (sy + 0.5) / SUB) / H) * height))
        for (let sx = 0; sx < SUB; sx++) {
          const x = Math.min(width - 1, Math.floor(((gx + (sx + 0.5) / SUB) / W) * width))
          wet += liquid[terrain[y * width + x]]
        }
      }
      grid[gy * W + gx] = wet / (SUB * SUB)
    }
  }
  // Borra: o ar umido entra continente adentro. Da a volta em x.
  const tmp = new Float32Array(W * H)
  const R = 7
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < H; y++) {
      let sum = 0
      for (let k = -R; k <= R; k++) sum += grid[y * W + ((k + W) % W)]
      for (let x = 0; x < W; x++) {
        tmp[y * W + x] = sum / (2 * R + 1)
        sum += grid[y * W + ((x + R + 1) % W)] - grid[y * W + ((x - R + W) % W)]
      }
    }
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) {
        let sum = 0
        let n = 0
        for (let k = -R; k <= R; k++) {
          const yy = y + k
          if (yy < 0 || yy >= H) continue
          sum += tmp[yy * W + x]
          n++
        }
        grid[y * W + x] = sum / n
      }
    }
  }
  const out = new Uint8Array(W * H)
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.min(1, grid[i]) * 255)
  return out
}

function compile(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram | null {
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)
    if (!s) return null
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn('[globo] shader:', gl.getShaderInfoLog(s))
      return null
    }
    return s
  }
  const v = make(gl.VERTEX_SHADER, vs)
  const f = make(gl.FRAGMENT_SHADER, fs)
  if (!v || !f) return null
  const p = gl.createProgram()
  if (!p) return null
  gl.attachShader(p, v)
  gl.attachShader(p, f)
  gl.bindAttribLocation(p, 0, 'a_pos')
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    console.warn('[globo] programa:', gl.getProgramInfoLog(p))
    return null
  }
  return p
}

type Uniforms = Record<string, WebGLUniformLocation | null>

function uniforms(gl: WebGL2RenderingContext, p: WebGLProgram, names: string[]): Uniforms {
  const out: Uniforms = {}
  for (const n of names) out[n] = gl.getUniformLocation(p, n)
  return out
}

/** Menos de ~0,5% de agua na grade de umidade: um corpo seco, sem nuvem. */
export function isWet(grid: Uint8Array): boolean {
  let sum = 0
  for (let i = 0; i < grid.length; i++) sum += grid[i]
  return sum / (grid.length * 255) > 0.005
}

/**
 * Um corpo na placa: a pele e as nuvens dele. O renderizador guarda varios
 * (o corpo em foco num, os vizinhos do ceu noutro), cada um com as suas.
 */
export class GlobeBody {
  tex: WebGLTexture | null = null
  texSize: [number, number] = [0, 0]
  cloudTex: WebGLTexture | null = null
  moistureTex: WebGLTexture | null = null
  cloudFbo: WebGLFramebuffer | null = null
  /** Proxima linha da textura de nuvens a gerar; null = pronta (ou nada a gerar). */
  cloudRow: number | null = null
  cloudFreq = 3
  /** As nuvens ja estao geradas inteiras. */
  cloudsReady = false
  /** Quando ficaram prontas: entram suaves a partir dai. */
  readyAt = 0

  get hasSurface(): boolean {
    return this.tex !== null
  }
}

export class GlobeRenderer {
  readonly canvas: HTMLCanvasElement
  private gl: WebGL2RenderingContext
  private surface: WebGLProgram
  private gen: WebGLProgram
  private su: Uniforms
  private gu: Uniforms
  private vao: WebGLVertexArrayObject | null
  private bodies = new Set<GlobeBody>()
  private aniso: number
  private maxTex: number
  private lost = false

  static create(): GlobeRenderer | null {
    try {
      const canvas = document.createElement('canvas')
      const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, alpha: true })
      if (!gl) return null
      return new GlobeRenderer(canvas, gl)
    } catch {
      return null
    }
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas
    this.gl = gl
    const surface = compile(gl, VERT, SURFACE)
    const gen = compile(gl, VERT, CLOUD_GEN)
    if (!surface || !gen) throw new Error('shader')
    this.surface = surface
    this.gen = gen
    this.su = uniforms(gl, surface, [
      'u_tex',
      'u_clouds',
      'u_canvas',
      'u_sphere',
      'u_roll',
      'u_basis',
      'u_light',
      'u_lightWorld',
      'u_cloudMix',
      'u_phase',
      'u_drift',
      'u_wind',
      'u_detail',
    ])
    this.gu = uniforms(gl, gen, ['u_size', 'u_freq', 'u_moisture'])
    // Um triangulo que cobre a tela toda.
    this.vao = gl.createVertexArray()
    gl.bindVertexArray(this.vao)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)
    const ext = gl.getExtension('EXT_texture_filter_anisotropic')
    this.aniso = ext ? Math.min(8, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 0
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault()
      this.lost = true
    })
  }

  /** A placa caiu (driver, aba em segundo plano demais): quem chama volta para a CPU. */
  get isLost(): boolean {
    return this.lost || this.gl.isContextLost()
  }

  createBody(): GlobeBody {
    const body = new GlobeBody()
    this.bodies.add(body)
    return body
  }

  deleteBody(body: GlobeBody) {
    const gl = this.gl
    gl.deleteTexture(body.tex)
    gl.deleteTexture(body.cloudTex)
    gl.deleteTexture(body.moistureTex)
    gl.deleteFramebuffer(body.cloudFbo)
    body.tex = body.cloudTex = body.moistureTex = body.cloudFbo = null
    body.cloudRow = null
    body.cloudsReady = false
    this.bodies.delete(body)
  }

  private setupTexture(tex: WebGLTexture, mip: boolean) {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    if (mip && this.aniso) gl.texParameterf(gl.TEXTURE_2D, 0x84fe /* TEXTURE_MAX_ANISOTROPY_EXT */, this.aniso)
  }

  /** A pele vinda de um canvas (a vetorial, fora da edicao). */
  setSurfaceCanvas(body: GlobeBody, source: HTMLCanvasElement) {
    const gl = this.gl
    let img: HTMLCanvasElement = source
    if (source.width > this.maxTex || source.height > this.maxTex) {
      // Placa pequena: reduz ate caber.
      const k = this.maxTex / Math.max(source.width, source.height)
      img = document.createElement('canvas')
      img.width = Math.floor(source.width * k)
      img.height = Math.floor(source.height * k)
      img.getContext('2d')?.drawImage(source, 0, 0, img.width, img.height)
    }
    if (!body.tex) body.tex = gl.createTexture()
    this.setupTexture(body.tex!, true)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
    gl.generateMipmap(gl.TEXTURE_2D)
    body.texSize = [img.width, img.height]
  }

  /** A pele vinda de um buffer RGBA (a de edicao, ou a de um vizinho). */
  setSurfaceData(body: GlobeBody, data: Uint8ClampedArray, width: number, height: number) {
    const gl = this.gl
    if (!body.tex) body.tex = gl.createTexture()
    this.setupTexture(body.tex!, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    gl.generateMipmap(gl.TEXTURE_2D)
    body.texSize = [width, height]
  }

  /** Reenvia so as linhas y0..y1 (inclusive) do buffer: a tinta recem-posta. */
  updateSurfaceRows(
    body: GlobeBody,
    data: Uint8ClampedArray,
    width: number,
    height: number,
    y0: number,
    y1: number,
  ) {
    const gl = this.gl
    if (!body.tex || body.texSize[0] !== width || body.texSize[1] !== height) {
      this.setSurfaceData(body, data, width, height)
      return
    }
    const a = Math.max(0, Math.min(height - 1, Math.floor(y0)))
    const b = Math.max(a, Math.min(height - 1, Math.ceil(y1)))
    gl.bindTexture(gl.TEXTURE_2D, body.tex)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, a, width, b - a + 1, gl.RGBA, gl.UNSIGNED_BYTE, data, a * width * 4)
    gl.generateMipmap(gl.TEXTURE_2D)
  }

  /**
   * Comeca a gerar as nuvens do corpo para esta umidade (ver moistureGrid).
   * A geracao anda uma faixa por quadro, dentro de render().
   */
  setMoisture(body: GlobeBody, grid: Uint8Array, radiusKm: number) {
    const gl = this.gl
    if (!body.moistureTex) body.moistureTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, body.moistureTex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, MOISTURE_W, MOISTURE_H, 0, gl.RED, gl.UNSIGNED_BYTE, grid)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    if (!body.cloudTex) {
      body.cloudTex = gl.createTexture()
      this.setupTexture(body.cloudTex!, true)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, CLOUD_W, CLOUD_W / 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      body.cloudFbo = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, body.cloudFbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, body.cloudTex, 0)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    }
    // Sistemas de nuvem de ~1.500 km: num corpo pequeno, cabem menos.
    body.cloudFreq = Math.min(9, Math.max(1.6, (radiusKm / 6371) * 3.2))
    body.cloudRow = 0
    body.cloudsReady = false
  }

  /** Gera mais uma faixa das nuvens do corpo, se faltar. */
  private stepClouds(body: GlobeBody) {
    if (body.cloudRow === null || !body.cloudFbo) return
    const gl = this.gl
    const H = CLOUD_W / 2
    gl.bindFramebuffer(gl.FRAMEBUFFER, body.cloudFbo)
    gl.viewport(0, 0, CLOUD_W, H)
    gl.enable(gl.SCISSOR_TEST)
    gl.scissor(0, body.cloudRow, CLOUD_W, Math.min(CLOUD_STRIP, H - body.cloudRow))
    gl.disable(gl.BLEND)
    gl.useProgram(this.gen)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, body.moistureTex)
    gl.uniform1i(this.gu.u_moisture, 0)
    gl.uniform2f(this.gu.u_size, CLOUD_W, H)
    gl.uniform1f(this.gu.u_freq, body.cloudFreq)
    gl.bindVertexArray(this.vao)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.disable(gl.SCISSOR_TEST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    body.cloudRow += CLOUD_STRIP
    if (body.cloudRow >= H) {
      body.cloudRow = null
      gl.bindTexture(gl.TEXTURE_2D, body.cloudTex)
      gl.generateMipmap(gl.TEXTURE_2D)
      body.cloudsReady = true
      body.readyAt = performance.now()
    }
  }

  /**
   * Desenha o corpo. Sem `canvasSize`, o canvas fica do tamanho do quadro e
   * e limpo inteiro (o corpo em foco). Com ele, o canvas e um quadrado desse
   * tamanho, reaproveitado, e o corpo e desenhado so no canto de cima a
   * esquerda, f.width x f.height -- para quem copia o pedaco (os vizinhos).
   */
  render(body: GlobeBody, f: GlobeFrame, canvasSize?: number) {
    const gl = this.gl
    const cw = canvasSize ?? f.width
    const ch = canvasSize ?? f.height
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw
      this.canvas.height = ch
    }
    // A geracao anda sozinha depois de pedida (setMoisture), uma faixa por quadro.
    this.stepClouds(body)
    // O canto de cima a esquerda: na placa, y conta de baixo para cima.
    // Limpa o canvas inteiro: quem copia o canto amplia com suavizacao, e a
    // borda puxaria o que sobrou de um desenho maior de antes.
    gl.viewport(0, 0, cw, ch)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.viewport(0, ch - f.height, f.width, f.height)
    if (!body.tex) return
    gl.useProgram(this.surface)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, body.tex)
    gl.uniform1i(this.su.u_tex, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, body.cloudTex)
    gl.uniform1i(this.su.u_clouds, 1)
    // O shader le y de cima para baixo a partir do topo do canvas.
    gl.uniform2f(this.su.u_canvas, cw, ch)
    gl.uniform3f(this.su.u_sphere, f.cx, f.cy, f.r)
    const cr = Math.cos(f.roll)
    const sr = Math.sin(f.roll)
    gl.uniform2f(this.su.u_roll, cr, sr)
    const b = basis(f.rot)
    // Colunas: direita, cima e frente da tela, no mundo.
    gl.uniformMatrix3fv(this.su.u_basis, false, [b.rx, b.ry, b.rz, b.ux, b.uy, b.uz, b.fx, b.fy, b.fz])
    gl.uniform3f(this.su.u_light, LIGHT[0], LIGHT[1], LIGHT[2])
    // A luz no referencial do corpo (desfaz a inclinacao) e depois no mundo.
    const lx = LIGHT[0] * cr - LIGHT[1] * sr
    const ly = LIGHT[0] * sr + LIGHT[1] * cr
    const lz = LIGHT[2]
    gl.uniform3f(
      this.su.u_lightWorld,
      lx * b.rx + ly * b.ux + lz * b.fx,
      lx * b.ry + ly * b.uy + lz * b.fy,
      lx * b.rz + ly * b.uz + lz * b.fz,
    )
    // Cada corpo entra suave quando as nuvens dele ficam prontas.
    const fade = Math.min(1, (performance.now() - body.readyAt) / 700)
    const clouds = body.cloudsReady ? f.clouds * fade : 0
    gl.uniform1f(this.su.u_cloudMix, clouds)
    gl.uniform1f(this.su.u_phase, f.time / CLOUD_PERIOD)
    gl.uniform1f(this.su.u_drift, CLOUD_DRIFT)
    gl.uniform1f(this.su.u_wind, f.windSign)
    // Uns 10 texels da textura de nuvens por bolha do detalhe: mais miudo
    // que isso, de perto, vira granulado.
    gl.uniform1f(this.su.u_detail, CLOUD_W / 20)
    gl.bindVertexArray(this.vao)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  dispose() {
    const gl = this.gl
    for (const body of [...this.bodies]) this.deleteBody(body)
    gl.deleteProgram(this.surface)
    gl.deleteProgram(this.gen)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
