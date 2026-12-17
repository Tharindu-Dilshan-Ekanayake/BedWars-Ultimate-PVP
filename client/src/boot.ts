/**
 * The boot screen (index.html, styled inline so nothing shows unstyled while the game's code and
 * stylesheet load): its step text and bar, then it fades out on the first frame and the menu shows.
 */
const root = () => document.getElementById('boot')

export const bootStep = (text: string, percent: number) => {
  const b = root()
  if (!b) return
  const timer = (window as unknown as { __bootTimer?: number }).__bootTimer
  if (timer) clearInterval(timer)
  ;(b.querySelector('.step') as HTMLElement).textContent = text
  ;(b.querySelector('.bar > div') as HTMLElement).style.width = `${percent}%`
  // the fort builds up as far as the bar (index.html .fort)
  b.style.setProperty('--p', `${percent}%`)
}

/**
 * The game cannot start: the boot screen says why and what to try, instead of a blank page or a bar
 * that never fills (index.html's __bootFail; it also catches a browser too old to read the game's code).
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
