import * as THREE from 'three'
import { quality } from '../../bloxity/quality'

const DEV = import.meta.env.DEV

/**
 * Display current FPS. Hidden unless Boxity's show_fps setting is on; always feeds the quality
 * store so it can follow the frame rate (resolution, preset, view distance).
 *
 * Dev builds also have a performance overlay (F3, or `?perf` in the address): frame times, draw
 * calls and triangles (now and the second's peak), geometries, textures, shader programs, the
 * quality state and the JS heap. Updated once a second; production builds leave it out.
 */
export default class FPS {
  constructor(renderer?: THREE.WebGLRenderer) {
    this.renderer = renderer ?? null
    this.fps.className = 'fps hidden'
    this.fps.innerHTML = `FPS: 60`
    document.body.appendChild(this.fps)
    if (DEV) {
      this.perf = /[?&]perf\b/.test(location.search)
      window.addEventListener('keydown', e => {
        if (e.key !== 'F3') return
        e.preventDefault()
        this.perf = !this.perf
        this.show()
      })
      this.show()
    }
  }

  renderer: THREE.WebGLRenderer | null
  /** the render distance in use (the UI sets it: options, preset, realm) */
  viewChunks: () => number = () => quality.get().renderDistance
  gap = performance.now()
  fps = document.createElement('div')
  count = 0
  visible = false
  /** dev: the performance overlay */
  private perf = false
  private last = performance.now()
  private worst = 0
  private peakCalls = 0
  private peakTris = 0

  setVisible(v: boolean) {
    this.visible = v
    this.show()
  }

  private show() {
    this.fps.classList.toggle('hidden', !this.visible && !this.perf)
    this.fps.classList.toggle('perf', this.perf)
  }

  update = () => {
    this.count++
    const now = performance.now()
    if (DEV && this.perf) {
      // the frame just drawn (info is reset once per frame, before drawing)
      this.worst = Math.max(this.worst, now - this.last)
      const r = this.renderer?.info.render
      if (r) {
        this.peakCalls = Math.max(this.peakCalls, r.calls)
        this.peakTris = Math.max(this.peakTris, r.triangles)
      }
    }
    this.last = now
    if (now - this.gap > 1000) {
      quality.reportFps(this.count, now)
      const info = this.renderer?.info
      if (DEV && this.perf && info) {
        const q = quality.get()
        const k = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)}k` : String(n))
        const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory
        this.fps.textContent =
          `FPS ${this.count}   frame ${((now - this.gap) / this.count).toFixed(1)} ms, worst ${this.worst.toFixed(1)} ms\n` +
          `draw calls ${info.render.calls} (peak ${this.peakCalls})   triangles ${k(info.render.triangles)} (peak ${k(this.peakTris)})\n` +
          `geometries ${info.memory.geometries}   textures ${info.memory.textures}   programs ${info.programs?.length ?? 0}\n` +
          `quality ${q.name}   resolution ${Math.round(quality.scale * 100)} %   view ${this.viewChunks()} chunks` +
          (mem ? `   JS heap ${Math.round(mem.usedJSHeapSize / 1048576)} MB` : '')
      } else if (this.visible) {
        const r = info?.render
        this.fps.innerHTML = r && DEV ? `FPS: ${this.count} | calls ${r.calls} | tris ${r.triangles} | ${quality.get().name}` : `FPS: ${this.count}`
      }
      this.gap = now
      this.count = 0
      this.worst = 0
      this.peakCalls = 0
      this.peakTris = 0
    }
  }
}
