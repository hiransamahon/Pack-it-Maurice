import * as THREE from 'three'

/*
 * Soft shadows and shading, worked out once and kept on the product.
 *
 * The flat dieline already maps every spot of the board to a spot in a picture, so light can be stored there: for
 * many directions around the product, each spot is asked whether something stands in the way. That gives soft
 * shadows, darker corners and shading between flaps that no longer cost anything while the product is turned.
 * Red holds how much of the surroundings a spot sees, green how much of the main lamp (halved, so it can exceed 1).
 */

/** Everything that blocks light is also put on this layer. */
const CASTERS = 3
const FULL = { sky: 96, lamp: 36 }
const EXPORT = { sky: 48, lamp: 18 }
const ROUGH = { sky: 14, lamp: 6 }

export interface Lamp {
  /** Direction towards the main lamp. */
  position: [number, number, number]
  /** Size of the lamp compared with its distance. Bigger means softer shadows. */
  size: number
}

/** The stored light of one surface. */
export class LightMap {
  readonly out: THREE.WebGLRenderTarget
  private sums = new Map<number, THREE.WebGLRenderTarget>()
  constructor(readonly size: number) {
    this.out = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter })
    this.out.texture.anisotropy = 4
  }
  sum(rough: boolean) {
    const size = rough ? this.size / 2 : this.size
    let t = this.sums.get(size)
    if (!t) {
      t = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
      this.sums.set(size, t)
    }
    return t
  }
  dispose() {
    this.out.dispose()
    this.sums.forEach((t) => t.dispose())
    this.sums.clear()
  }
}

let stamp = 0
/** Tells the light that something moved or changed shape. */
export const disturb = () => {
  stamp++
}

interface Receiver {
  mesh: THREE.Mesh
  map: LightMap
  flip: number
  floor: boolean
}

const fraction = (v: number) => v - Math.floor(v)

const gather = () =>
  new THREE.ShaderMaterial({
    uniforms: {
      depthMap: { value: null },
      floorMap: { value: null },
      floorAt: { value: new THREE.Vector4() },
      lightMatrix: { value: new THREE.Matrix4() },
      toLight: { value: new THREE.Vector3() },
      aim: { value: new THREE.Vector3() },
      reach: { value: 1 },
      bias: { value: 0.003 },
      flip: { value: 1 },
      isLamp: { value: false },
      isFloor: { value: false },
      weight: { value: 1 },
      nudge: { value: new THREE.Vector2() },
      texel: { value: 1 / 1024 },
      spread: { value: 0 },
      turn: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform vec2 nudge;
      varying vec3 vAt;
      varying vec3 vUp;
      void main() {
        vAt = (modelMatrix * vec4(position, 1.0)).xyz;
        vUp = mat3(modelMatrix) * normal;
        gl_Position = vec4(uv * 2.0 - 1.0 + nudge, 0.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D depthMap, floorMap;
      uniform vec4 floorAt;
      uniform mat4 lightMatrix;
      uniform vec3 toLight, aim;
      uniform float reach, bias, flip, weight, texel, spread, turn;
      uniform bool isLamp, isFloor;
      varying vec3 vAt;
      varying vec3 vUp;
      float open(vec2 uv, float z) {
        float d = textureLod(depthMap, uv, 0.0).r;
        return d >= 1.0 || d > z - 0.0004 ? 1.0 : 0.0;
      }
      void main() {
        vec3 n = normalize(vUp) * flip;
        vec3 l = isLamp ? toLight - vAt : toLight;
        float far = length(l);
        l /= far;
        float slope = dot(n, l);
        if (slope <= 0.0) {
          gl_FragColor = vec4(0.0, 0.0, 0.0, isLamp ? 1.0 : 0.0);
          return;
        }
        vec4 q = lightMatrix * vec4(vAt + n * bias, 1.0);
        vec3 p = q.xyz / q.w * 0.5 + 0.5;
        float seen = 1.0;
        if (p.x > 0.0 && p.x < 1.0 && p.y > 0.0 && p.y < 1.0) {
          // Every light stands for a patch of light, so its shadow gets softer further away from what casts it.
          float a = 6.2832 * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))) + turn);
          vec2 e = vec2(cos(a), sin(a));
          float gap = 0.0;
          float hits = 0.0;
          for (int i = 0; i < 5; i++) {
            float d = textureLod(depthMap, p.xy + e * spread * (0.1 + 0.11 * float(i)), 0.0).r;
            if (d < 1.0 && d < p.z - 0.0004) { gap += p.z - d; hits += 1.0; }
            e = vec2(-0.7374 * e.x - 0.6755 * e.y, 0.6755 * e.x - 0.7374 * e.y);
          }
          float r = max(texel * 1.2, hits > 0.0 ? spread * gap / hits : 0.0);
          seen = 0.0;
          for (int i = 0; i < 8; i++) {
            seen += open(p.xy + e * r * sqrt((float(i) + 0.5) / 8.0), p.z);
            e = vec2(-0.7374 * e.x - 0.6755 * e.y, 0.6755 * e.x - 0.7374 * e.y);
          }
          seen *= 0.125;
        }
        if (isLamp) {
          // A lamp in a room is close by, so its light falls off across the product.
          float near = isFloor ? 1.0 : clamp(reach * reach / (far * far), 0.5, 2.0) * clamp(slope / max(dot(n, aim), 0.12), 0.0, 1.5);
          gl_FragColor = vec4(0.0, seen * min(near, 2.0), 0.0, 1.0);
          return;
        }
        // Light from below has bounced off the floor, which is darker close to the product.
        float strength = weight;
        if (l.y < -0.001) {
          vec2 hit = (vAt.xz - l.xz * vAt.y / l.y - floorAt.xy) / floorAt.zw + 0.5;
          vec4 f = textureLod(floorMap, vec2(hit.x, 1.0 - hit.y), 0.0);
          bool there = hit.x > 0.0 && hit.x < 1.0 && hit.y > 0.0 && hit.y < 1.0;
          strength *= 0.82 * (there ? 0.5 * f.r + 0.5 * min(1.0, f.g * 2.0) : 1.0);
        }
        gl_FragColor = vec4(seen * strength * slope, 0.0, weight * slope, 0.0);
      }`,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  })

/** Turns the sums into a picture. Spots just outside the board borrow from their neighbours, so edges don't go dark. */
const finish = () =>
  new THREE.ShaderMaterial({
    uniforms: { sums: { value: null }, bounce: { value: 0 } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D sums;
      uniform float bounce;
      vec4 at(vec2 o) { return textureLod(sums, (gl_FragCoord.xy + o) / OUT, 0.0); }
      void main() {
        vec4 s = at(vec2(0.0)) * 4.0;
        for (int i = 0; i < 4; i++) {
          float a = 1.5708 * float(i);
          s += at(vec2(cos(a), sin(a)) * STEP) * 2.0 + at(vec2(cos(a + 0.7854), sin(a + 0.7854)) * 1.4142 * STEP);
        }
        for (float r = 2.0; r < 9.0 && s.a < 0.5; r += 2.0)
          for (int i = 0; i < 8; i++) s += at(vec2(cos(0.7854 * float(i)), sin(0.7854 * float(i))) * r * STEP);
        // Light also bounces between the walls of the board itself, which is why the inside of a white box isn't black.
        float sky = s.b > 0.0 ? s.r / s.b : 1.0;
        sky /= 1.0 - bounce * (1.0 - min(1.0, sky));
        gl_FragColor = vec4(sky, s.a > 0.0 ? s.g / s.a * 0.5 : 0.5, 0.0, 1.0);
      }`,
    defines: { OUT: '1.0', STEP: '1.0' },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.NoBlending,
  })

export class LightBaker {
  /** False on the rare device that can't add up light precisely enough. */
  static supported = (gl: THREE.WebGLRenderer) => gl.extensions.has('EXT_color_buffer_float') || gl.extensions.has('EXT_color_buffer_half_float')

  private depths = new Map<number, THREE.WebGLRenderTarget>()
  private solid = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide })
  private gather = gather()
  private finishes = new Map<string, THREE.ShaderMaterial>()
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2))
  private flat = new THREE.Scene()
  private eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private skyCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 10)
  private lampCam = new THREE.PerspectiveCamera(30, 1, 0.1, 100)
  private proxy = new THREE.Mesh()
  private receivers: Receiver[] = []
  private ball = new THREE.Sphere()
  private seen = -1
  private sky = 0
  private lamp = 0
  private rough = false
  /** How much is worked out per frame. Slow devices do less at a time, so turning stays smooth. */
  private pace = 12
  private lastFrame = 0
  private light: Lamp = { position: [3, 6, 4], size: 0.2 }

  constructor(private gl: THREE.WebGLRenderer) {
    this.quad.frustumCulled = false
    this.proxy.frustumCulled = false
    this.proxy.matrixAutoUpdate = false
    this.proxy.matrixWorldAutoUpdate = false
    for (const c of [this.skyCam, this.lampCam]) c.layers.set(CASTERS)
  }

  setLamp(l: Lamp) {
    this.light = l
    disturb()
  }

  /** Call once per frame. Works fast while things move, and refines the result as soon as they rest. */
  frame(scene: THREE.Scene, exporting: boolean) {
    if (exporting) return this.settle(scene, true)
    const now = performance.now()
    const took = now - this.lastFrame
    this.lastFrame = now
    if (stamp !== this.seen) {
      this.seen = stamp
      this.begin(scene, true)
      const slow = this.pace < 7
      return this.run(scene, slow ? 8 : ROUGH.sky, slow ? 4 : ROUGH.lamp)
    }
    if (this.rough) this.begin(scene, false)
    if (this.sky >= FULL.sky && this.lamp >= FULL.lamp) return
    // Long gaps mean the page was hidden, not that the device is slow.
    if (took > 42 && took < 400) this.pace = Math.max(3, this.pace - 3)
    else if (took < 24) this.pace = Math.min(12, this.pace + 1)
    this.run(scene, Math.min(this.pace, FULL.sky - this.sky), Math.min(Math.ceil(this.pace * 0.4), FULL.lamp - this.lamp))
  }

  /** Finishes the light right now, for pictures and videos. */
  settle(scene: THREE.Scene, fast = false) {
    const goal = fast ? EXPORT : FULL
    if (stamp !== this.seen || this.rough) this.begin(scene, false)
    this.seen = stamp
    if (this.sky < goal.sky || this.lamp < goal.lamp) this.run(scene, Math.max(0, goal.sky - this.sky), Math.max(0, goal.lamp - this.lamp))
  }

  private begin(scene: THREE.Scene, rough: boolean) {
    scene.updateMatrixWorld()
    this.rough = rough
    this.sky = this.lamp = 0
    this.receivers = []
    const box = new THREE.Box3()
    scene.traverseVisible((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      const map = (mesh.material as THREE.Material).userData?.light as LightMap | undefined
      if (map && mesh.userData.lit) this.receivers.push({ mesh, map, flip: (mesh.material as THREE.Material).side === THREE.BackSide ? -1 : 1, floor: !!mesh.userData.floor })
      if (!mesh.castShadow) return
      mesh.layers.enable(CASTERS)
      mesh.geometry.boundingBox ?? mesh.geometry.computeBoundingBox()
      box.union(mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld))
    })
    if (box.isEmpty()) box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5))
    box.getBoundingSphere(this.ball)
    // The floor goes first, because the light it reflects depends on its own shadows.
    this.receivers.sort((a, b) => Number(b.floor) - Number(a.floor))
  }

  private depth() {
    const size = this.rough ? 512 : 1024
    let t = this.depths.get(size)
    if (!t) {
      t = new THREE.WebGLRenderTarget(size, size, { depthTexture: new THREE.DepthTexture(size, size), minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
      this.depths.set(size, t)
    }
    return t
  }

  private run(scene: THREE.Scene, sky: number, lamp: number) {
    const { gl, ball } = this
    if (!this.receivers.length) {
      this.sky = FULL.sky
      this.lamp = FULL.lamp
      return
    }
    const keep = { target: gl.getRenderTarget(), auto: gl.autoClear, color: gl.getClearColor(new THREE.Color()), alpha: gl.getClearAlpha(), material: scene.overrideMaterial, bg: scene.background, env: scene.environment, update: scene.matrixWorldAutoUpdate }
    scene.background = null
    scene.environment = null
    scene.matrixWorldAutoUpdate = false
    gl.setClearColor(0, 0)
    gl.autoClear = false
    if (this.sky + this.lamp === 0)
      for (const r of this.receivers) {
        gl.setRenderTarget(r.map.sum(this.rough))
        gl.clear()
      }

    const R = Math.max(ball.radius, 1e-3)
    const main = new THREE.Vector3(...this.light.position).normalize()
    const D = R * 5
    const side = new THREE.Vector3().crossVectors(main, Math.abs(main.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize()
    const up = new THREE.Vector3().crossVectors(side, main)
    const u = this.gather.uniforms
    u.aim.value.copy(main)
    u.reach.value = D
    const floor = this.receivers.find((r) => r.floor)
    if (floor) {
      const g = floor.mesh
      u.floorAt.value.set(g.position.x, g.position.z, g.scale.x, g.scale.y)
      u.floorMap.value = floor.map.out.texture
    }

    for (let i = 0; i < sky; i++) {
      const k = this.sky++
      const y = 1 - 2 * fraction(0.5 + k * 0.7548776662466927)
      const a = 2 * Math.PI * fraction(0.5 + k * 0.5698402909980532)
      const r = Math.sqrt(1 - y * y)
      const dir = new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a))
      const c = this.skyCam
      c.left = c.bottom = -R * 1.02
      c.right = c.top = R * 1.02
      c.near = 0.01
      c.far = R * 2.1 + 0.01
      c.position.copy(ball.center).addScaledVector(dir, R * 1.05 + 0.01)
      // Most light comes from above, as in any room.
      this.shine(scene, c, dir, false, 0.7 + 0.3 * y, k)
    }
    for (let i = 0; i < lamp; i++) {
      const k = this.lamp++
      const a = k * 2.399963
      const r = Math.sqrt((k + 0.5) / FULL.lamp) * this.light.size * D
      const at = ball.center.clone().addScaledVector(main, D).addScaledVector(side, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r)
      const c = this.lampCam
      const far = at.distanceTo(ball.center)
      c.fov = THREE.MathUtils.radToDeg(2 * Math.asin(Math.min(0.9, (R * 1.02) / far)))
      c.near = Math.max(0.01, far - R * 1.05)
      c.far = far + R * 1.05
      c.position.copy(at)
      this.shine(scene, c, at, true, 1, k)
    }

    scene.overrideMaterial = null
    // Spread out what has been gathered so far, and show it.
    for (const r of this.receivers) {
      const sum = r.map.sum(this.rough)
      const key = `${r.map.size}/${sum.width}`
      let m = this.finishes.get(key)
      if (!m) {
        m = finish()
        m.defines = { OUT: `${r.map.size}.0`, STEP: `${r.map.size / sum.width}.0` }
        this.finishes.set(key, m)
      }
      m.uniforms.sums.value = sum.texture
      m.uniforms.bounce.value = r.floor ? 0 : r.flip < 0 ? 0.68 : 0.35
      this.quad.material = m
      this.flat.clear()
      this.flat.add(this.quad)
      gl.setRenderTarget(r.map.out)
      gl.render(this.flat, this.eye)
      ;(r.mesh.material as THREE.Material).userData.onLight(r.map.out.texture)
    }
    gl.setRenderTarget(keep.target)
    gl.autoClear = keep.auto
    gl.setClearColor(keep.color, keep.alpha)
    scene.overrideMaterial = keep.material
    scene.background = keep.bg
    scene.environment = keep.env
    scene.matrixWorldAutoUpdate = keep.update
  }

  /** Looks at the product from a light, then notes on every surface what that light reaches. */
  private shine(scene: THREE.Scene, cam: THREE.OrthographicCamera | THREE.PerspectiveCamera, from: THREE.Vector3, isLamp: boolean, weight: number, k: number) {
    const { gl } = this
    const depth = this.depth()
    cam.lookAt(this.ball.center)
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld(true)
    scene.overrideMaterial = this.solid
    gl.setRenderTarget(depth)
    gl.clear()
    gl.render(scene, cam)

    const u = this.gather.uniforms
    u.depthMap.value = depth.depthTexture
    u.lightMatrix.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    u.toLight.value.copy(from)
    u.isLamp.value = isLamp
    u.weight.value = weight
    u.texel.value = 1 / depth.width
    u.spread.value = isLamp ? 0.012 : 0.34
    u.turn.value = fraction(k * 0.7549)
    u.bias.value = Math.max(0.0022, (this.ball.radius * 2.6) / depth.width)
    this.flat.clear()
    this.flat.add(this.proxy)
    this.proxy.material = this.gather
    for (const r of this.receivers) {
      const sum = r.map.sum(this.rough)
      u.flip.value = r.flip
      u.isFloor.value = r.floor
      u.nudge.value.set((fraction(k * 0.618) - 0.5) / sum.width, (fraction(k * 0.414) - 0.5) / sum.width).multiplyScalar(1.6)
      this.gather.uniformsNeedUpdate = true
      this.proxy.geometry = r.mesh.geometry
      this.proxy.matrixWorld.copy(r.mesh.matrixWorld)
      gl.setRenderTarget(sum)
      gl.render(this.flat, this.eye)
    }
  }

  dispose() {
    this.depths.forEach((t) => (t.depthTexture?.dispose(), t.dispose()))
    this.finishes.forEach((m) => m.dispose())
    this.gather.dispose()
    this.solid.dispose()
    this.quad.geometry.dispose()
  }
}

/** Fully lit, for as long as nothing has been worked out yet. */
export const NEUTRAL = new THREE.DataTexture(new Uint8Array([255, 128, 0, 255]), 1, 1)
NEUTRAL.needsUpdate = true

/** Lets a board material use its stored light. */
export function withLight(material: THREE.MeshStandardMaterial, map: LightMap) {
  material.aoMap = NEUTRAL
  material.userData.light = map
  material.userData.onLight = (t: THREE.Texture) => (material.aoMap = t)
  const chunk = THREE.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= lampLight;')
  const before = material.onBeforeCompile
  material.onBeforeCompile = (shader, gl) => {
    before.call(material, shader, gl)
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', `float lampLight = texture2D( aoMap, vAoMapUv ).g * 2.0;\n${chunk}`)
  }
}
