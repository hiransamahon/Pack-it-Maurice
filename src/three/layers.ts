import * as THREE from 'three'
import type { LoadedArtwork } from '../artwork/load'
import { boardSize, onBoard, type Placement } from '../artwork/placement'
import type { Bounds } from '../dieline/geometry'
import type { Finish } from '../store'
import { effectSlot, stickerSlot, type Effect, type Sticker, type StickerMaterial } from '../surface/types'
import { BOARD_FINISH, FOILS } from './finish'
import { BOARD } from './textures'

/*
 * Foil, varnish, embossing and stickers, laid over the print by the graphics chip. That makes every change instant,
 * even on a tablet. The result is three pictures the size of the artboard:
 *   0  colour that covers the print (premultiplied, sRGB)
 *   1  red = clear coat, green = roughness, blue = metal: the channels three.js reads
 *   2  red = holographic, green = height (half is level with the board), blue = how much paper texture shows
 */

/** The full range of heights, in mm. */
export const RELIEF_RANGE = 1
const EMBOSS = 0.38
const STICKER = 0.13

const STUCK: Record<StickerMaterial, { back: string | null; coat: number; rough: number; metal: number; grain: number }> = {
  paper: { back: '#ffffff', coat: 0, rough: 0.82, metal: 0, grain: 0.35 },
  gloss: { back: '#ffffff', coat: 0.95, rough: 0.24, metal: 0, grain: 0.05 },
  clear: { back: null, coat: 1, rough: 0.12, metal: 0, grain: 0 },
  kraft: { back: BOARD.kraft.outside, coat: 0, rough: 0.92, metal: 0, grain: 1 },
  gold: { back: '#f4cd72', coat: 0.1, rough: 0.27, metal: 1, grain: 0 },
  silver: { back: '#f4f6f8', coat: 0.1, rough: 0.25, metal: 1, grain: 0 },
}
const SHAPES = { picture: 0, rect: 1, round: 2 }

export interface LayerInput {
  doc: Bounds
  finish: Finish
  artwork: { width: number; height: number } | null
  placement: Placement | null
  effects: Effect[]
  stickers: Sticker[]
  pictures: Record<string, LoadedArtwork | undefined>
  /** Longest side of the result, in pixels. */
  detail: number
}

const VERTEX = 'out vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }'
const HEAD = /* glsl */ `
  precision highp float;
  in vec2 at;
  uniform vec2 sheet;
  /** Turns a spot of the sheet into a spot of a picture lying on it. */
  uniform vec4 place;
  uniform vec2 turn;
  vec2 onto() {
    vec2 p = vec2((at.x - 0.5) * sheet.x, (0.5 - at.y) * sheet.y) - place.xy;
    return vec2(p.x * turn.x + p.y * turn.y, -p.x * turn.y + p.y * turn.x);
  }
  vec3 srgb(vec3 c) { return mix(pow(max(c, 0.0), vec3(0.41666)) * 1.055 - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }`

/** Where an effect goes. */
const maskPass = () =>
  new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { sheet: { value: new THREE.Vector2() }, place: { value: new THREE.Vector4() }, turn: { value: new THREE.Vector2(1, 0) }, picture: { value: null }, byColour: { value: false }, wanted: { value: new THREE.Vector3() }, reach: { value: 18 } },
    vertexShader: VERTEX,
    fragmentShader: /* glsl */ `${HEAD}
      uniform sampler2D picture;
      uniform bool byColour;
      uniform vec3 wanted;
      uniform float reach;
      out vec4 result;
      void main() {
        if (byColour) {
          // How different two colours look, roughly 0–100.
          vec3 c = srgb(texture(picture, at).rgb);
          vec3 d = c - wanted;
          float m = (c.r + wanted.r) * 0.5;
          float far = sqrt((2.0 + m) * d.r * d.r + 4.0 * d.g * d.g + (3.0 - m) * d.b * d.b) * 33.333;
          float soft = max(2.0, reach * 0.35);
          result = vec4(clamp((reach + soft * 0.5 - far) / soft, 0.0, 1.0));
          return;
        }
        vec2 q = onto() / place.zw + 0.5;
        vec4 t = texture(picture, vec2(q.x, 1.0 - q.y));
        bool there = q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0;
        result = vec4(there ? t.a * (1.0 - dot(srgb(t.rgb), vec3(0.299, 0.587, 0.114))) : 0.0);
      }`,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.NoBlending,
  })

const OUTPUTS = /* glsl */ `
  uniform sampler2D before0, before1, before2;
  layout(location = 0) out vec4 colour;
  layout(location = 1) out vec4 shine;
  layout(location = 2) out vec4 relief;`

/** One effect on top of what was there. */
const effectPass = () =>
  new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      sheet: { value: new THREE.Vector2() }, place: { value: new THREE.Vector4() }, turn: { value: new THREE.Vector2(1, 0) },
      before0: { value: null }, before1: { value: null }, before2: { value: null }, mask: { value: null },
      start: { value: false }, board: { value: new THREE.Vector3() }, foil: { value: new THREE.Vector4() }, finish: { value: new THREE.Vector4() }, holo: { value: false }, height: { value: 0 }, soft: { value: new THREE.Vector2() },
    },
    vertexShader: VERTEX,
    fragmentShader: /* glsl */ `${HEAD}
      ${OUTPUTS}
      uniform sampler2D mask;
      uniform bool start, holo;
      uniform vec3 board;
      uniform vec4 foil, finish;
      uniform float height;
      uniform vec2 soft;
      vec3 rainbow(float t) {
        vec3 c[5] = vec3[5](vec3(1.0, 0.72, 0.91), vec3(0.725, 0.82, 1.0), vec3(0.71, 1.0, 0.9), vec3(1.0, 0.95, 0.68), vec3(1.0, 0.77, 0.77));
        float k = fract(t) * 5.0;
        int i = int(k);
        return mix(c[i], c[(i + 1) % 5], fract(k));
      }
      void main() {
        if (start) {
          colour = vec4(0.0);
          shine = vec4(board, 1.0);
          relief = vec4(0.0, 0.5, 1.0, 1.0);
          return;
        }
        colour = texture(before0, at);
        shine = texture(before1, at);
        relief = texture(before2, at);
        float m = texture(mask, at).r;
        if (foil.a > 0.0) {
          vec3 c = holo ? rainbow((at.x + 1.0 - at.y) * 1.5) : foil.rgb;
          colour = vec4(c * m + colour.rgb * (1.0 - m), m + colour.a * (1.0 - m));
        }
        if (finish.a > 0.0) {
          shine.rgb = mix(shine.rgb, finish.rgb, m);
          relief.r = mix(relief.r, holo ? 1.0 : 0.0, m);
        }
        if (height != 0.0) {
          // Pressed board has soft edges; a hard one would look like a cut.
          float s = m;
          float a = 0.4;
          for (int i = 0; i < 16; i++) {
            s += textureLod(mask, at + soft * (i < 6 ? 0.45 : 1.0) * vec2(cos(a), sin(a)), 0.0).r;
            a += i < 6 ? 1.0472 : 0.62832;
          }
          relief.g += height * s / 17.0;
        }
      }`,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.NoBlending,
  })

/** One sticker on top of what was there. */
const stickerPass = () =>
  new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      sheet: { value: new THREE.Vector2() }, place: { value: new THREE.Vector4() }, turn: { value: new THREE.Vector2(1, 0) },
      before0: { value: null }, before1: { value: null }, before2: { value: null }, picture: { value: null },
      shape: { value: 0 }, back: { value: new THREE.Vector4() }, ink: { value: false }, finish: { value: new THREE.Vector4() }, height: { value: 0 }, pixel: { value: 0.1 },
    },
    vertexShader: VERTEX,
    fragmentShader: /* glsl */ `${HEAD}
      ${OUTPUTS}
      uniform sampler2D picture;
      uniform int shape;
      uniform vec4 back, finish;
      uniform bool ink;
      uniform float height, pixel;
      vec4 look(vec2 p) {
        vec2 q = p / place.zw + 0.5;
        if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return vec4(0.0);
        return textureLod(picture, vec2(q.x, 1.0 - q.y), 0.0);
      }
      /** Distance to the edge of the sticker in mm, negative inside. */
      float edge(vec2 p) {
        vec2 h = place.zw * 0.5;
        if (shape == 2) {
          float k = length(p / h);
          return (k - 1.0) * k / max(1e-4, length(p / (h * h)));
        }
        float r = min(h.x, h.y) * 0.1;
        vec2 d = abs(p) - h + r;
        return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
      }
      void main() {
        colour = texture(before0, at);
        shine = texture(before1, at);
        relief = texture(before2, at);
        vec2 p = onto();
        vec2 h = place.zw * 0.5 + 3.0;
        if (abs(p.x) > h.x || abs(p.y) > h.y) return;
        vec4 art = vec4(0.0);
        // Pictures are usually larger than they end up, so average a few spots.
        for (int i = 0; i < 4; i++) art += 0.25 * look(p + pixel * (vec2(i & 1, i >> 1) - 0.5) * 0.7);
        art.rgb = art.a > 0.0 ? srgb(art.rgb) : vec3(1.0);
        float body, dark;
        if (shape == 0) {
          body = art.a;
          dark = 0.0;
          for (int i = 0; i < 12; i++) {
            float a = 0.5236 * float(i);
            dark += look(p - vec2(0.0, 0.22) + (i % 2 == 0 ? 0.4 : 0.85) * vec2(cos(a), sin(a))).a / 12.0;
          }
        } else {
          body = clamp(0.5 - edge(p) / pixel, 0.0, 1.0);
          dark = smoothstep(0.9, -0.5, edge(p - vec2(0.0, 0.22)));
        }
        // A thin soft shadow, because it lies on top.
        float shade = dark * back.a * 0.5;
        colour = vec4(vec3(0.04, 0.08, 0.14) * shade + colour.rgb * (1.0 - shade), shade + colour.a * (1.0 - shade));
        // Ink on brown paper or foil lets what is underneath show through.
        vec3 paper = back.rgb;
        vec3 face = mix(paper, ink ? paper * art.rgb : art.rgb, art.a);
        float solid = back.a > 0.9 ? body : art.a * body;
        colour = vec4(face * solid + colour.rgb * (1.0 - solid), solid + colour.a * (1.0 - solid));
        shine.rgb = mix(shine.rgb, finish.rgb, body);
        relief.r *= 1.0 - body;
        relief.g = mix(relief.g, 0.5 + 0.15 * (relief.g - 0.5) + height, body);
        relief.b = mix(relief.b, finish.a, body);
      }`,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.NoBlending,
  })

const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2))
quad.frustumCulled = false
const flat = new THREE.Scene()
flat.add(quad)
const eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
let passes: { mask: THREE.ShaderMaterial; effect: THREE.ShaderMaterial; sticker: THREE.ShaderMaterial } | null = null

const hex = (c: string) => {
  const n = parseInt(c.slice(1), 16)
  return new THREE.Vector3((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

export class Layers {
  private result: THREE.WebGLRenderTarget | null = null
  private spare: THREE.WebGLRenderTarget | null = null
  private mask: THREE.WebGLRenderTarget | null = null
  private files = new Map<string, THREE.Texture>()
  private tidy: ReturnType<typeof setTimeout> | undefined

  constructor(private gl: THREE.WebGLRenderer) {}

  /** Lays everything over the print. Returns null when there is nothing to lay. */
  paint(print: THREE.Texture, i: LayerInput): THREE.Texture[] | null {
    const effects = i.effects.filter((e) => (e.foil !== 'none' || e.relief !== 'flat') && (e.from === 'colour' ? i.artwork : i.pictures[effectSlot(e.id)]))
    const stickers = i.stickers.filter((s) => i.pictures[stickerSlot(s.id)])
    if (!effects.length && !stickers.length) {
      this.free()
      return null
    }
    const { gl } = this
    passes ??= { mask: maskPass(), effect: effectPass(), sticker: stickerPass() }
    const { w: W, h: H } = boardSize(i.doc)
    const long = Math.max(W, H)
    const [w, h] = [Math.round((W / long) * i.detail), Math.round((H / long) * i.detail)]
    if (this.result && (this.result.width !== w || this.result.height !== h)) this.free()
    const make = (count: number, final: boolean) => {
      const t = new THREE.WebGLRenderTarget(w, h, { count, depthBuffer: false, generateMipmaps: final, minFilter: final ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, magFilter: THREE.LinearFilter })
      for (const x of t.textures) x.anisotropy = final ? Math.min(8, gl.capabilities.getMaxAnisotropy()) : 1
      return t
    }
    this.result ??= make(3, true)
    this.spare ??= make(3, true)
    this.mask ??= make(1, false)

    const keep = { target: gl.getRenderTarget(), auto: gl.autoClear }
    gl.autoClear = false
    const draw = (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => {
      quad.material = m
      gl.setRenderTarget(to)
      gl.render(flat, eye)
    }
    /** Draws a layer over the ones so far, then swaps the two sets of pictures. */
    const lay = (m: THREE.ShaderMaterial) => {
      this.result!.textures.forEach((t, k) => (m.uniforms[`before${k}`].value = t))
      m.uniforms.sheet.value.set(W, H)
      draw(m, this.spare!)
      ;[this.result, this.spare] = [this.spare, this.result]
    }
    const put = (m: THREE.ShaderMaterial, p: Placement) => {
      m.uniforms.sheet.value.set(W, H)
      m.uniforms.place.value.set(p.x, p.y, p.w, p.h)
      const a = (p.angle * Math.PI) / 180
      m.uniforms.turn.value.set(Math.cos(a), Math.sin(a))
    }

    const plain = BOARD_FINISH[i.finish]
    const e = passes.effect.uniforms
    e.start.value = true
    e.board.value.set(plain.coat, plain.rough, plain.metal)
    lay(passes.effect)
    e.start.value = false
    e.soft.value.set(0.32 / W, 0.32 / H)
    for (const x of effects) {
      const m = passes.mask.uniforms
      const file = x.from === 'file' ? i.pictures[effectSlot(x.id)]! : null
      // A layer drawn for this artwork moves along with it.
      const together = file && i.artwork && Math.abs(file.width / file.height / (i.artwork.width / i.artwork.height) - 1) < 0.02
      put(passes.mask, onBoard(together ? i.placement : null, i.doc))
      m.byColour.value = !file
      m.picture.value = file ? this.file(file) : print
      m.wanted.value.copy(hex(x.colour))
      m.reach.value = x.reach
      draw(passes.mask, this.mask)

      const foil = FOILS.find((f) => f.id === x.foil)!
      e.mask.value = this.mask.texture
      if (foil.color) {
        const c = hex(foil.color)
        e.foil.value.set(c.x, c.y, c.z, 1)
      } else e.foil.value.set(0, 0, 0, 0)
      e.holo.value = x.foil === 'holo'
      if (foil.color) e.finish.value.set(0, 0.26, 1, 1)
      else if (x.foil === 'dull') e.finish.value.set(0, 0.95, plain.metal, 1)
      else if (x.foil === 'spot') e.finish.value.set(1, 0.12, plain.metal, 1)
      else e.finish.value.set(0, 0, 0, 0)
      e.height.value = { flat: 0, raised: 1, pressed: -1 }[x.relief] * (EMBOSS / RELIEF_RANGE)
      lay(passes.effect)
    }
    for (const s of stickers) {
      const look = STUCK[s.material]
      const u = passes.sticker.uniforms
      put(passes.sticker, s.placement)
      u.picture.value = this.file(i.pictures[stickerSlot(s.id)]!)
      u.shape.value = SHAPES[s.shape]
      const back = hex(look.back ?? '#ffffff')
      u.back.value.set(back.x, back.y, back.z, look.back ? 1 : 0.35)
      u.ink.value = s.material === 'kraft' || look.metal > 0
      u.finish.value.set(look.coat, look.rough, look.metal, look.grain)
      u.height.value = STICKER / RELIEF_RANGE
      u.pixel.value = W / w
      lay(passes.sticker)
    }
    gl.setRenderTarget(keep.target)
    gl.autoClear = keep.auto

    // Drop pictures that are no longer used, and soon the working copies too: they take a lot of memory.
    const used = new Set(Object.values(i.pictures).map((p) => p?.url))
    for (const [url, t] of this.files) if (!used.has(url)) (t.dispose(), this.files.delete(url))
    clearTimeout(this.tidy)
    this.tidy = setTimeout(() => {
      this.spare?.dispose()
      this.mask?.dispose()
      this.spare = this.mask = null
    }, 4000)
    return this.result.textures
  }

  private file(p: LoadedArtwork): THREE.Texture {
    let t = this.files.get(p.url)
    if (!t) {
      t = new THREE.CanvasTexture(p.canvas)
      t.colorSpace = THREE.SRGBColorSpace
      t.minFilter = THREE.LinearFilter
      t.generateMipmaps = false
      this.files.set(p.url, t)
    }
    return t
  }

  private free() {
    clearTimeout(this.tidy)
    for (const t of [this.result, this.spare, this.mask]) t?.dispose()
    this.result = this.spare = this.mask = null
  }

  dispose() {
    this.free()
    this.files.forEach((t) => t.dispose())
    this.files.clear()
  }
}
