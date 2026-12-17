import * as THREE from 'three'

/**
 * PointerLockControls with a `pointerSpeed` multiplier (three r137's version
 * has none), so Boxity's camera_sensitivity setting can drive look speed.
 * Same API surface the game already uses: lock / unlock / isLocked /
 * moveForward / moveRight / getDirection, plus 'lock' / 'unlock' events.
 */
const _euler = new THREE.Euler(0, 0, 0, 'YXZ')
const _vector = new THREE.Vector3()
const _PI_2 = Math.PI / 2
const _changeEvent = { type: 'change' }
const _lockEvent = { type: 'lock' }
const _unlockEvent = { type: 'unlock' }

export default class PointerLockControls extends THREE.EventDispatcher {
  constructor(camera: THREE.Camera, domElement: HTMLElement) {
    super()
    this.camera = camera
    this.domElement = domElement
    this.connect()
  }

  camera: THREE.Camera
  domElement: HTMLElement
  isLocked = false
  minPolarAngle = 0
  maxPolarAngle = Math.PI
  /** look sensitivity multiplier (Options: Sensitivity; Boxity camera_sensitivity 0.1 - 5) */
  pointerSpeed = 1
  /** Options: Invert Mouse (moving the mouse up looks down) */
  invertY = false

  private onMouseMove = (event: MouseEvent) => {
    if (!this.isLocked) return
    const movementX = event.movementX || 0
    const movementY = event.movementY || 0
    _euler.setFromQuaternion(this.camera.quaternion)
    _euler.y -= movementX * 0.002 * this.pointerSpeed
    _euler.x -= movementY * 0.002 * this.pointerSpeed * (this.invertY ? -1 : 1)
    _euler.x = Math.max(
      _PI_2 - this.maxPolarAngle,
      Math.min(_PI_2 - this.minPolarAngle, _euler.x)
    )
    this.camera.quaternion.setFromEuler(_euler)
    this.dispatchEvent(_changeEvent)
  }

  private onPointerlockChange = () => {
    if (this.domElement.ownerDocument.pointerLockElement === this.domElement) {
      this.dispatchEvent(_lockEvent)
      this.isLocked = true
    } else {
      this.dispatchEvent(_unlockEvent)
      this.isLocked = false
    }
  }

  /** (refused without a click first, or a click too soon after leaving it: the next click locks, nothing to report as an error) */
  private onPointerlockError = () => {
    console.warn('PointerLockControls: the pointer was not locked (the next click locks it)')
  }

  connect() {
    const doc = this.domElement.ownerDocument
    doc.addEventListener('mousemove', this.onMouseMove)
    doc.addEventListener('pointerlockchange', this.onPointerlockChange)
    doc.addEventListener('pointerlockerror', this.onPointerlockError)
  }

  disconnect() {
    const doc = this.domElement.ownerDocument
    doc.removeEventListener('mousemove', this.onMouseMove)
    doc.removeEventListener('pointerlockchange', this.onPointerlockChange)
    doc.removeEventListener('pointerlockerror', this.onPointerlockError)
  }

  dispose() {
    this.disconnect()
  }

  getDirection(v: THREE.Vector3) {
    return v.set(0, 0, -1).applyQuaternion(this.camera.quaternion)
  }

  moveForward(distance: number) {
    // move forward parallel to the xz-plane, assuming camera.up is y-up
    _vector.setFromMatrixColumn(this.camera.matrix, 0)
    _vector.crossVectors(this.camera.up, _vector)
    this.camera.position.addScaledVector(_vector, distance)
  }

  moveRight(distance: number) {
    _vector.setFromMatrixColumn(this.camera.matrix, 0)
    this.camera.position.addScaledVector(_vector, distance)
  }

  lock() {
    // newer browsers answer with a promise: a refusal (no click first) is not an unhandled error
    const asked = this.domElement.requestPointerLock() as unknown as Promise<void> | undefined
    asked?.catch?.(() => {})
  }

  unlock() {
    this.domElement.ownerDocument.exitPointerLock()
  }
}
