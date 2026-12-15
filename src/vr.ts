import * as T from 'three'
import { NodeMaterial, type WebGPURenderer } from 'three/webgpu'
import {
  Discard, Fn, If, abs, cameraPosition, clamp, dot, float, max, mix, normalize,
  pmremTexture, positionWorld, pow, reflect, smoothstep, texture, vec2, vec3, vec4
} from 'three/tsl'
import { breeze, type AgeMaps } from './patina'
import { puddleLevel, trackLevel, waterMarginTSL } from './waterline'
import { transit } from './transit'
import { isQuest } from './device'
import type { walker } from './walk'
import type { stationUI } from './ui'

type VRSetupOptions = {
  renderer: WebGPURenderer
  camera: T.PerspectiveCamera
  presentScene: T.Scene
  futureScene: T.Scene
  weather: AgeMaps
  walk: ReturnType<typeof walker>
  ui: ReturnType<typeof stationUI>
  xrCompatibleAdapter: boolean
  xrInitError: string
}

type XRNavigator = Navigator & {
  xr?: XRSystem
}

function getParamScale(): number {
  const raw = new URLSearchParams(location.search).get('xrscale')
  if (!raw) return 0.9
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? T.MathUtils.clamp(parsed, 0.5, 1.25) : 0.9
}

function createVRWater(futureScene: T.Scene, weather: AgeMaps): T.Group {
  const group = new T.Group()
  group.name = 'vrFallbackWater'
  group.visible = false

  const envTex = futureScene.environment
  const waveSample = (scale: number, speedX: number, speedZ: number) => {
    const uv = positionWorld.xz.mul(scale).add(vec2(breeze.mul(speedX), breeze.mul(speedZ)))
    return texture(weather.waves, uv).rg.sub(0.5)
  }

  const makeSurface = (isPuddle: boolean) => {
    const mat = new NodeMaterial()
    mat.transparent = true
    mat.depthWrite = false
    mat.side = T.FrontSide
    mat.fragmentNode = Fn(() => {
      const xz = positionWorld.xz
      const absXZ = abs(xz)
      const margin = isPuddle ? waterMarginTSL(weather.bank, xz).toVar() : float(1)

      if (isPuddle) {
        If(margin.lessThanEqual(-0.02), () => {
          Discard()
        })
      } else {
        const onStairs = absXZ.x.lessThan(0.96).and(xz.y.lessThan(-12)).and(xz.y.greaterThan(-19.5))
        const onDeck = absXZ.x.lessThan(4.25).and(absXZ.y.lessThan(54)).and(onStairs.not())
        If(onDeck, () => {
          Discard()
        })
      }

      const w1 = waveSample(0.24, 0.018, 0.012)
      const w2 = waveSample(0.53, -0.014, 0.021)
      const slope = w1.add(w2.mul(0.65)).mul(isPuddle ? 0.08 : 0.16)
      const normal = normalize(vec3(slope.x, 1, slope.y))
      const viewDir = normalize(cameraPosition.sub(positionWorld))
      const ndotv = clamp(dot(normal, viewDir), 0, 1)
      const fresnel = float(0.04).add(pow(ndotv.oneMinus(), 4.2).mul(0.86))
      const reflDir = reflect(viewDir.negate(), normal)
      const refl = envTex
        ? pmremTexture(envTex, reflDir, float(isPuddle ? 0.14 : 0.24)).rgb
        : vec3(0.28, 0.45, 0.62)

      const base = isPuddle ? vec3(0.06, 0.11, 0.12) : vec3(0.02, 0.18, 0.22)
      const rgb = mix(base, refl.mul(vec3(0.9, 1.0, 1.04)), fresnel)
      const puddleAlpha = isPuddle
        ? smoothstep(-0.018, 0.026, margin).mul(float(0.26).add(fresnel.mul(0.62)))
        : float(0.64).add(fresnel.mul(0.28))

      return vec4(rgb, clamp(puddleAlpha, 0, 0.92))
    })()
    return mat
  }

  const channel = new T.Mesh(new T.PlaneGeometry(16.7, 354), makeSurface(false))
  channel.rotation.x = -Math.PI / 2
  channel.position.y = trackLevel
  channel.renderOrder = 4

  const puddles = new T.Mesh(new T.PlaneGeometry(8.5, 108), makeSurface(true))
  puddles.rotation.x = -Math.PI / 2
  puddles.position.y = puddleLevel + 0.002
  puddles.renderOrder = 5

  group.add(channel, puddles)
  futureScene.add(group)
  return group
}

/**
 * Convert WebXR view projection matrices (OpenGL [-1, 1] or WebGPU [0, 1] forward depth)
 * to WebGPU reversed depth [1, 0] when renderer.reversedDepthBuffer is active.
 */
function convertProjectionToReversedWebGPU(proj: T.Matrix4, near: number): void {
  const e = proj.elements
  const wNear = -e[11] * near + e[15]
  const zNear = wNear !== 0 ? (-e[10] * near + e[14]) / wNear : 0

  if (zNear < -0.5) {
    // OpenGL NDC [-1, 1] -> WebGPU reversed [1, 0]: z' = 0.5 * (w - z)
    e[2] = 0.5 * (e[3] - e[2])
    e[6] = 0.5 * (e[7] - e[6])
    e[10] = 0.5 * (e[11] - e[10])
    e[14] = 0.5 * (e[15] - e[14])
  } else if (zNear <= 0.5) {
    // WebGPU forward NDC [0, 1] -> WebGPU reversed [1, 0]: z' = w - z
    e[2] = e[3] - e[2]
    e[6] = e[7] - e[6]
    e[10] = e[11] - e[10]
    e[14] = e[15] - e[14]
  }
}

function syncXRCameraDepth(renderer: WebGPURenderer): void {
  if (!renderer.reversedDepthBuffer) return
  const xrCamera = renderer.xr.getCamera()
  const subCameras = xrCamera.cameras
  for (let i = 0; i < subCameras.length; i++) {
    const sub = subCameras[i]
    convertProjectionToReversedWebGPU(sub.projectionMatrix, sub.near)
    sub.projectionMatrixInverse.copy(sub.projectionMatrix).invert()
    sub.coordinateSystem = T.WebGPUCoordinateSystem
    ;(sub as unknown as { _reversedDepth: boolean })._reversedDepth = true
  }
  xrCamera.coordinateSystem = T.WebGPUCoordinateSystem
  ;(xrCamera as unknown as { _reversedDepth: boolean })._reversedDepth = true
  if (subCameras.length > 0) {
    xrCamera.projectionMatrix.copy(subCameras[0].projectionMatrix)
    xrCamera.projectionMatrixInverse.copy(subCameras[0].projectionMatrixInverse)
  }
}

function applyDeadzone(value: number, deadzone: number): number {
  const absVal = Math.abs(value)
  if (absVal <= deadzone) return 0
  return Math.sign(value) * ((absVal - deadzone) / (1 - deadzone))
}

export function setupVR(options: VRSetupOptions) {
  const { renderer, camera, presentScene, futureScene, weather, walk, ui, xrCompatibleAdapter, xrInitError } = options

  const btnVR = document.getElementById('btnVR') as HTMLButtonElement
  const vrLabel = document.getElementById('vrLabel')!
  const vrLabelEn = document.getElementById('vrLabelEn')!
  const vrDiag = document.getElementById('vrDiag')!

  const xrNav = navigator as XRNavigator
  const vrWater = createVRWater(futureScene, weather)
  const playerRig = new T.Group()
  playerRig.name = 'vrPlayerRig'

  // Subtle transition veil around the viewer's head for comfortable 2026 <-> 2126 swaps in VR.
  const veilMat = new T.MeshBasicMaterial({
    color: 0x181410,
    side: T.BackSide,
    transparent: true,
    opacity: 0,
    depthTest: false,
    depthWrite: false,
    fog: false,
  })
  const veil = new T.Mesh(new T.SphereGeometry(0.32, 16, 12), veilMat)
  veil.renderOrder = 2000
  veil.frustumCulled = false
  veil.visible = false
  playerRig.add(veil)

  // Minimal controller ray + grip markers inside playerRig for spatial hand presence.
  const rayGeom = new T.BufferGeometry().setFromPoints([new T.Vector3(0, 0, 0), new T.Vector3(0, 0, -1.25)])
  const rayMat = new T.LineBasicMaterial({ color: 0xffce91, transparent: true, opacity: 0.42 })
  const gripGeom = new T.SphereGeometry(0.016, 12, 8)
  const gripMat = new T.MeshBasicMaterial({ color: 0xf68334, transparent: true, opacity: 0.7 })

  for (let i = 0; i < 2; i++) {
    const controller = renderer.xr.getController(i)
    const ray = new T.Line(rayGeom, rayMat)
    ray.name = `vrRay${i}`
    controller.add(ray)
    playerRig.add(controller)

    const grip = renderer.xr.getControllerGrip(i)
    const marker = new T.Mesh(gripGeom, gripMat)
    marker.name = `vrGrip${i}`
    grip.add(marker)
    playerRig.add(grip)
  }

  let currentSession: XRSession | null = null
  let vrSupported = false
  let diagMessage = ''
  let rigYaw = 0
  let turnLatched = false
  let lastPinchAt = 0
  const prevButtons = new Map<string, boolean[]>()
  const lookDir = new T.Vector3()
  const worldQuat = new T.Quaternion()

  let savedCameraState: {
    fov: number
    aspect: number
    position: T.Vector3
    rotation: T.Euler
    outputColorSpace: T.ColorSpace
    toneMapping: T.ToneMapping
    toneMappingExposure: number
  } | null = null

  const isJa = () => document.documentElement.lang === 'ja'

  function setDiag(html: string) {
    diagMessage = html
    vrDiag.innerHTML = html
    vrDiag.hidden = !html
  }

  function updateButtonLabel(presenting: boolean) {
    vrLabel.textContent = presenting ? 'VR を終了' : 'VR で歩く'
    vrLabelEn.textContent = presenting ? 'Exit VR' : 'Enter VR'
  }

  function attachRigToScene(targetScene: T.Scene) {
    if (playerRig.parent !== targetScene) {
      targetScene.add(playerRig)
    }
  }

  function getActiveScene(): T.Scene {
    const scene = transit.age.value >= 0.5 ? futureScene : presentScene
    attachRigToScene(scene)
    return scene
  }

  function onSelect(event: XRInputSourceEvent) {
    // Bare-hand tracking pinch fallback (no gamepad): toggle 2026 <-> 2126 with 1.5s debounce.
    if (event.inputSource.gamepad) return
    const now = performance.now()
    if (now - lastPinchAt < 1500) return
    lastPinchAt = now
    ui.acknowledgeTravel()
    transit.travel()
  }

  function formatError(err: unknown): string {
    if (err instanceof Error) return `${err.name}: ${err.message}`
    return String(err)
  }

  function buildSupportDiagnostics(immersiveSupported: boolean): string {
    const ja = isJa()
    const hasXR = 'xr' in navigator
    const hasGPUBinding = typeof (globalThis as { XRGPUBinding?: unknown }).XRGPUBinding !== 'undefined'

    if (!window.isSecureContext) {
      return ja
        ? '<strong>WebXR には HTTPS が必要です。</strong><code>https://</code> または <code>localhost</code> で開いてください。'
        : '<strong>WebXR requires HTTPS.</strong> Open this page over <code>https://</code> or <code>localhost</code>.'
    }
    if (!hasXR) {
      return ja
        ? 'このブラウザでは WebXR（<code>navigator.xr</code>）が利用できません。'
        : 'WebXR is unavailable here (<code>navigator.xr</code> is missing).'
    }
    if (!xrCompatibleAdapter) {
      const detail = xrInitError ? ` (${xrInitError})` : ''
      return ja
        ? `WebGPU アダプタの <code>xrCompatible: true</code> 初期化に失敗しました${detail}。`
        : `WebGPU adapter failed <code>xrCompatible: true</code>${detail}.`
    }
    if (!immersiveSupported) {
      return ja
        ? 'この端末・ブラウザでは <code>immersive-vr</code> がサポートされていません。'
        : '<code>immersive-vr</code> is not supported on this browser/device.'
    }
    if (!hasGPUBinding) {
      const flagHint = isQuest
        ? (ja
          ? 'Meta Quest Browser の <code>chrome://flags</code> で WebGPU / WebGPU Developer Features / WebXR WebGPU を有効にしてください。'
          : 'On Meta Quest Browser, open <code>chrome://flags</code> and enable WebGPU / WebGPU Developer Features / WebXR WebGPU.')
        : (ja
          ? '<code>chrome://flags</code> で WebGPU Developer Features / WebXR WebGPU 対応を有効にしてください。'
          : 'Enable WebGPU Developer Features / WebXR WebGPU support in <code>chrome://flags</code>.')
      return ja
        ? `<strong>XRGPUBinding が未対応です。</strong>${flagHint}`
        : `<strong><code>XRGPUBinding</code> is unavailable.</strong> ${flagHint}`
    }
    return ''
  }

  async function refreshSupport() {
    updateButtonLabel(false)
    if (!window.isSecureContext || !xrNav.xr) {
      vrSupported = false
      btnVR.dataset.supported = 'false'
      setDiag(buildSupportDiagnostics(false))
      return
    }
    try {
      const immersive = await xrNav.xr.isSessionSupported('immersive-vr')
      const hasGPUBinding = typeof (globalThis as { XRGPUBinding?: unknown }).XRGPUBinding !== 'undefined'
      vrSupported = immersive && hasGPUBinding && xrCompatibleAdapter
      btnVR.dataset.supported = String(vrSupported)
      setDiag(vrSupported ? '' : buildSupportDiagnostics(immersive))
    } catch (err) {
      vrSupported = false
      btnVR.dataset.supported = 'false'
      setDiag(formatError(err))
    }
  }

  async function onSessionStarted(session: XRSession) {
    currentSession = session
    session.addEventListener('select', onSelect)

    const pose = walk.getPose()
    savedCameraState = {
      fov: camera.fov,
      aspect: camera.aspect,
      position: camera.position.clone(),
      rotation: camera.rotation.clone(),
      outputColorSpace: renderer.outputColorSpace as T.ColorSpace,
      toneMapping: renderer.toneMapping,
      toneMappingExposure: renderer.toneMappingExposure,
    }

    const xrScale = getParamScale()
    renderer.xr.setFramebufferScaleFactor(xrScale)
    renderer.xr.setReferenceSpaceType('local-floor')

    renderer.outputColorSpace = T.SRGBColorSpace
    renderer.toneMapping = T.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.08

    rigYaw = pose.yaw
    playerRig.position.set(pose.x, 0, pose.z)
    playerRig.rotation.set(0, rigYaw, 0)
    playerRig.add(camera)
    camera.position.set(0, 0, 0)
    camera.rotation.set(0, 0, 0)

    attachRigToScene(transit.age.value >= 0.5 ? futureScene : presentScene)

    await renderer.xr.setSession(session)
    renderer.xr.setFoveation?.(0.85)

    vrWater.visible = true
    walk.begin()
    ui.setVRPresenting(true)
    updateButtonLabel(true)
    setDiag('')
  }

  function onSessionEnded() {
    if (currentSession) {
      currentSession.removeEventListener('select', onSelect)
      currentSession = null
    }
    prevButtons.clear()
    turnLatched = false
    vrWater.visible = false
    veil.visible = false

    const pose = walk.getPose()
    walk.syncPose(pose.x, pose.z, rigYaw)

    playerRig.remove(camera)
    playerRig.removeFromParent()

    if (savedCameraState) {
      camera.position.copy(savedCameraState.position)
      camera.rotation.copy(savedCameraState.rotation)
      camera.fov = savedCameraState.fov
      camera.aspect = savedCameraState.aspect
      camera.coordinateSystem = T.WebGPUCoordinateSystem
      ;(camera as unknown as { _reversedDepth: boolean })._reversedDepth = true
      camera.updateProjectionMatrix()

      renderer.outputColorSpace = savedCameraState.outputColorSpace
      renderer.toneMapping = savedCameraState.toneMapping
      renderer.toneMappingExposure = savedCameraState.toneMappingExposure
      savedCameraState = null
    }

    ui.setVRPresenting(false)
    updateButtonLabel(false)
  }

  renderer.xr.addEventListener('sessionend', onSessionEnded)

  async function toggleVR() {
    if (currentSession) {
      await currentSession.end()
      return
    }
    if (!xrNav.xr || !vrSupported) {
      await refreshSupport()
      if (!vrSupported && !diagMessage) {
        setDiag(buildSupportDiagnostics(false))
      }
      return
    }
    try {
      setDiag('')
      const sessionOptions: XRSessionInit = {
        requiredFeatures: ['webgpu'],
        optionalFeatures: ['local-floor', 'bounded-floor', 'layers', 'hand-tracking'],
      }
      const session = await xrNav.xr.requestSession('immersive-vr', sessionOptions)
      await onSessionStarted(session)
    } catch (err) {
      if (currentSession) {
        try { await (currentSession as XRSession).end() } catch { /* ignore */ }
      }
      setDiag(`<strong>VR error:</strong> ${formatError(err)}`)
    }
  }

  btnVR.addEventListener('click', () => {
    void toggleVR()
  })

  window.addEventListener('languagechange', () => {
    if (!vrSupported && !currentSession) {
      void refreshSupport()
    }
  })

  void refreshSupport()

  function pollVRInput(dt: number, elapsed: number) {
    const session = currentSession
    if (!session) return

    let strafe = 0
    let forward = 0
    let fast = false

    for (let idx = 0; idx < session.inputSources.length; idx++) {
      const source = session.inputSources[idx]
      const gp = source.gamepad
      if (!gp) continue

      const key = `${source.handedness}:${idx}`
      const prev = prevButtons.get(key) ?? []
      const nowPressed = gp.buttons.map(b => !!b.pressed)

      // Edge-triggered A/X (button 4): toggle 2026 <-> 2126.
      if (nowPressed[4] && !prev[4]) {
        ui.acknowledgeTravel()
        transit.travel()
      }
      // Edge-triggered B/Y (button 5): reset player to starting platform position.
      if (nowPressed[5] && !prev[5]) {
        const pose = walk.restart()
        rigYaw = pose.yaw
        playerRig.position.set(pose.x, 0, pose.z)
        playerRig.rotation.set(0, rigYaw, 0)
      }
      prevButtons.set(key, nowPressed)

      const axX = gp.axes.length > 2 ? gp.axes[2] : (gp.axes[0] ?? 0)
      const axY = gp.axes.length > 3 ? gp.axes[3] : (gp.axes[1] ?? 0)

      if (source.handedness === 'left') {
        strafe = applyDeadzone(axX, 0.15)
        forward = applyDeadzone(-axY, 0.15)
        fast = !!(gp.buttons[1]?.pressed || gp.buttons[3]?.pressed)
      } else if (source.handedness === 'right') {
        if (!turnLatched && Math.abs(axX) >= 0.65) {
          rigYaw -= Math.sign(axX) * (Math.PI / 6)
          playerRig.rotation.y = rigYaw
          turnLatched = true
        } else if (turnLatched && Math.abs(axX) < 0.35) {
          turnLatched = false
        }
      }
    }

    // Derive horizontal walk direction from the current XR head pose.
    playerRig.updateMatrixWorld()
    const xrCam = renderer.xr.getCamera()
    worldQuat.multiplyQuaternions(playerRig.quaternion, xrCam.quaternion)
    lookDir.set(0, 0, -1).applyQuaternion(worldQuat)
    lookDir.y = 0
    if (lookDir.lengthSq() > 1e-6) lookDir.normalize()
    else lookDir.set(-Math.sin(rigYaw), 0, -Math.cos(rigYaw))

    const gazeYaw = Math.atan2(-lookDir.x, -lookDir.z)
    const next = walk.vrStep(dt, elapsed, strafe, forward, fast, lookDir.x, lookDir.z, gazeYaw)
    playerRig.position.set(next.x, 0, next.z)
    playerRig.rotation.y = rigYaw
  }

  function update(dt: number, elapsed: number) {
    pollVRInput(dt, elapsed)

    const age = transit.age.value
    const baseExposure = age >= 0.5 ? 1.15 : 1.08
    if (age > 0.005 && age < 0.995) {
      const pulse = Math.pow(Math.sin(age * Math.PI), 4)
      renderer.toneMappingExposure = Math.max(0.45, baseExposure - pulse * 0.58)
      veil.visible = true
      veilMat.opacity = pulse * 0.68
      veil.position.copy(renderer.xr.getCamera().position)
    } else {
      renderer.toneMappingExposure = baseExposure
      veil.visible = false
      veilMat.opacity = 0
    }

    syncXRCameraDepth(renderer)
  }

  return {
    update,
    getActiveScene,
    getPlayerZ: () => walk.getPose().z,
    get isPresenting() {
      return renderer.xr.isPresenting
    },
  }
}
