import type { PointerEvent as ReactPointer } from "react"

// Observe on window so the initiating element can unmount (e.g. a selection menu).
export function track(
  e: ReactPointer,
  move: (p: PointerEvent) => void,
  end: (p: PointerEvent | null) => void,
  threshold = 4,
) {
  if (e.button !== 0 || !e.isPrimary) return
  const { pointerId, clientX, clientY } = e
  const listeners = new AbortController()
  const options = { capture: true, signal: listeners.signal }
  const start = e.currentTarget instanceof Element ? e.currentTarget : (e.target as Element)
  let moved = false
  function update(p: PointerEvent) {
    if (p.pointerId !== pointerId) return
    if (!moved && Math.hypot(p.clientX - clientX, p.clientY - clientY) < threshold) return
    if (!moved && window.researchDesk && start.isConnected) {
      try {
        start.setPointerCapture(pointerId)
      } catch {
        /* released */
      }
    }
    moved = true
    p.preventDefault()
    move(p)
  }
  function finish(p: PointerEvent | null) {
    if (p && p.pointerId !== pointerId) return
    listeners.abort()
    if (moved && p) {
      const stop = (click: MouseEvent) => {
        click.preventDefault()
        click.stopImmediatePropagation()
      }
      window.addEventListener("click", stop, { capture: true, once: true })
      setTimeout(() => window.removeEventListener("click", stop, true), 0)
    }
    end(moved ? p : null)
  }
  const cancel = () => finish(null)
  window.addEventListener("pointermove", update, options)
  window.addEventListener("pointerup", finish, options)
  window.addEventListener(
    "pointercancel",
    (p) => {
      if (p.pointerId === pointerId) cancel()
    },
    options,
  )
  window.addEventListener("blur", cancel, { signal: listeners.signal })
  window.addEventListener(
    "keydown",
    (k) => {
      if (k.key === "Escape") cancel()
    },
    options,
  )
}
