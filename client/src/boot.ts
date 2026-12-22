/**
 * The boot screen (index.html, styled inline so nothing shows unstyled while the game's code and
 * stylesheet load): its step text, percent and bridge, then it fades out once the player is in a room.
 */
const root = () => document.getElementById('boot')

export const bootStep = (text: string, percent: number) => {
  const b = root()
  if (!b) return
  const timer = (window as unknown as { __bootTimer?: number }).__bootTimer
  if (timer) clearInterval(timer)
  ;(b.querySelector('.step') as HTMLElement).textContent = text
  const pct = b.querySelector('.pct')
  if (pct) pct.textContent = `${Math.round(percent)}%`
  // the bridge is built as far (index.html .ls)
  b.style.setProperty('--p', `${percent}%`)
}

/**
 * The game cannot start: the boot screen says why and what to try, instead of a blank page or a bar
 * that never ends (index.html's __bootFail; it also catches a browser too old to read the game's code).
 */
export const bootFail = (why: 'webgl' | 'old') => {
  ;(window as unknown as { __bootFail?: (why: string) => void }).__bootFail?.(why)
}

export const bootDone = () => {
  const b = root()
  document.body.classList.add('ready')
  if (!b) return
  bootStep('Ready', 100)
  b.classList.add('gone')
  setTimeout(() => b.remove(), 700)
}
