/** Movement mode; speeds live in the controller (Java values). */
export enum Mode {
  walking = 'walking',
  flying = 'flying'
}

export default class Player {
  mode = Mode.walking

  setMode(mode: Mode) {
    this.mode = mode
  }
}
