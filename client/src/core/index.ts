import * as THREE from 'three'
import { quality } from '../bloxity/quality'
import { isMobile } from '../utils'

export default class Core {
  constructor() {
    this.camera = new THREE.PerspectiveCamera()
    // a laptop with two graphics chips: ask for the strong one (browsers otherwise often draw on the weak
    // built-in one). Phones and tablets keep the default (battery)
    this.renderer = new THREE.WebGLRenderer({ powerPreference: isMobile ? 'default' : 'high-performance' })
    // the shader error check asks the GPU for the compile result at once: the CPU waits for each
    // shader to finish (a stall per new shader on a slow phone). Kept in development only
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV
    this.scene = new THREE.Scene()
    this.ambient = new THREE.AmbientLight(0xffffff, 0.8)
    this.sun = new THREE.DirectionalLight(0xffffff, 0.75)
    this.initScene()
    this.initRenderer()
    this.initCamera()
  }

  camera: THREE.PerspectiveCamera
  scene: THREE.Scene
  renderer: THREE.WebGLRenderer
  /** lights for entities (mobs, players, items); terrain uses baked light */
  ambient: THREE.AmbientLight
  sun: THREE.DirectionalLight
  contextLost = false

  initCamera = () => {
    this.camera.fov = 70
    this.camera.aspect = window.innerWidth / window.innerHeight
    this.camera.near = 0.05
    this.camera.far = 500
    this.camera.updateProjectionMatrix()
    this.camera.position.set(8, 80, 8)
    this.camera.lookAt(100, 60, 100)

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight
      this.camera.updateProjectionMatrix()
    })
  }

  initScene = () => {
    // the scene itself never moves. With its matrix rebuilt every frame (three's default) every object in
    // it had its world matrix worked out again too, a hundred-odd still ones included; what moves still
    // rebuilds its own (and flags what hangs from it)
    this.scene.matrixAutoUpdate = false
    this.scene.add(this.ambient)
    this.sun.position.set(60, 100, 30)
    this.scene.add(this.sun)
  }

  initRenderer = () => {
    this.renderer.setSize(window.innerWidth, window.innerHeight)
    document.body.appendChild(this.renderer.domElement)

    // pixel ratio follows the quality preset (LOW = 1)
    // and the adaptive resolution scale (a weak GPU draws fewer pixels, the page stretches them)
    // (one resize of the drawing buffer, and only when the ratio really changed: each one makes the GPU
    // stop and wait, a visible hitch; setPixelRatio and then setSize did it twice, on any quality change)
    const pixels = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, quality.get().dpr) * quality.scale
      if (ratio === this.renderer.getPixelRatio()) return
      this.renderer.setDrawingBufferSize(window.innerWidth, window.innerHeight, ratio)
    }
    quality.onChange(pixels)
    quality.onScale(pixels)

    window.addEventListener('resize', () => {
      this.renderer.setSize(window.innerWidth, window.innerHeight)
    })

    // WebGL context loss: stop drawing until the browser restores it
    const canvas = this.renderer.domElement
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault()
      this.contextLost = true
      console.warn('[core] WebGL context lost')
    })
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false
      console.warn('[core] WebGL context restored')
    })
  }
}
