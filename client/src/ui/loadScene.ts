/**
 * The loading look, as the boot screen has it (index.html #boot): the night sky over the void, the four
 * teams' islands, and the wool bridge that is built across as it loads (the screen's --p: how far). The
 * entering screen (ui/enterScreen.ts) and the connect screen (ui/index.ts) use it. Its rules are in
 * index.html's style (.ls ...) and its art in index.html's #bw-art symbols: both stay with the page.
 */

/** the sky: stars, the moon, clouds drifting under the islands */
export const LOAD_SKY =
  '<div class="ls-stars"></div><i class="ls-moon"></i><i class="ls-cloud c1"></i><i class="ls-cloud c2"></i><i class="ls-cloud c3"></i>'

/** the game's name in blocks (#bw-logo; Pixelify Sans's B reads as a G that big) */
export const LOAD_LOGO =
  '<div class="ls-logo"><svg viewBox="0 0 63 8" role="img" aria-label="Bed Battles"><use href="#bw-logo" width="63" height="8"/></svg></div>'

/** a bed from the side (#bw-bed) in the svg's color; `flip`: its head on the right */
export const bedArt = (cls: string, flip = false) =>
  `<svg class="${cls}" viewBox="0 0 20 10" aria-hidden="true"><use href="#bw-bed" width="20" height="10"${flip ? ' transform="matrix(-1 0 0 1 20 0)"' : ''}/></svg>`

const island = (cls: string, mirror: boolean) =>
  `<svg class="isl ${cls}" viewBox="0 0 16 16"><use href="#bw-isl" width="16" height="16"${mirror ? ' transform="matrix(-1 0 0 1 16 0)"' : ''}/></svg>`

/** the line under the name: the four teams' colours round it */
export const loadTag = (text: string) =>
  `<div class="ls-tag"><i class="t1"></i><i class="t2"></i><span>${text}</span><i class="t3"></i><i class="t4"></i></div>`

/** Red's island, the bridge (and its builder) to Blue's, Green's and Yellow's further off */
export const LOAD_SCENE =
  '<div class="bw-scene" aria-hidden="true">' +
  island('back g', false) +
  island('back y', true) +
  island('r', false) +
  '<div class="bridge"><b></b><div class="walker"><svg viewBox="0 0 12 20"><use href="#bw-guy" width="12" height="20"/></svg></div></div>' +
  island('b', true) +
  '</div>'

/** the tips shown while it loads (index.html's list, which the boot screen shows first) */
export const loadTips = (): readonly string[] => (window as unknown as { __bootTips?: string[] }).__bootTips ?? []
