import { useLayoutEffect, useRef, useState, type PointerEvent } from "react"
import type { Box, Drawing } from "./graph"
import type { Camera } from "./state"

export function useSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, set] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current!
    const observer = new ResizeObserver(() => {
      const w = el.clientWidth,
        h = el.clientHeight
      if (w && h) set((old) => (old.w === w && old.h === h ? old : { w, h }))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return { ref, ...size }
}

// Coordinates are offsets in the scaled scroll surface. Native scrollbars also
// expose the long vertical overview, independently of the article's reading pane.
export function useViewport(
  d: Drawing,
  saved: Camera | null,
  target: Box | undefined,
  focused: boolean,
  save: (v: Camera) => void,
) {
  const { ref, w, h } = useSize()
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const { cardWidth, cardHeight } = d
  const fit = d.count && w && h ? Math.min(1, w / d.width, h / d.height) : 1
  const rowWidth = Math.min(d.width, d.margin * 2 + 3 * cardWidth + 2 * d.gap)
  const z =
    saved?.z ??
    (focused ? Math.max(0.76, fit) : Math.max(0.8, Math.min(1, (w || 1) / (rowWidth || 1))))
  const left = focused ? Math.max(0, (w - d.width * z) / 2) : 0
  const top = focused ? Math.max(0, (h - d.height * z) / 2) : 0

  function locate(box?: Box): Camera {
    return {
      x: box ? Math.max(0, left + (box.x + cardWidth / 2) * z - w / 2) : 0,
      y: box ? Math.max(0, top + (box.y + cardHeight / 2) * z - h / 2) : 0,
      z,
    }
  }
  function clamp(v: Camera) {
    return {
      x: Math.max(0, Math.min(v.x, d.width * v.z - w)),
      y: Math.max(0, Math.min(v.y, d.height * v.z - h)),
      z: v.z,
    }
  }
  const camera = clamp(saved ?? locate(target))
  useLayoutEffect(() => {
    if (!w || !h) return
    const el = ref.current!
    el.scrollLeft = camera.x
    el.scrollTop = camera.y
  }, [ref, camera.x, camera.y, z, w, h, d.width, d.height])

  function zoom(factor: number, x = w / 2, y = h / 2) {
    const el = ref.current!
    const next = Math.min(4, Math.max(Math.min(fit, 0.2), z * factor))
    const dx = focused ? Math.max(0, (w - d.width * next) / 2) : 0
    const dy = focused ? Math.max(0, (h - d.height * next) / 2) : 0
    save(
      clamp({
        z: next,
        x: Math.max(0, ((el.scrollLeft + x - left) * next) / z + dx - x),
        y: Math.max(0, ((el.scrollTop + y - top) * next) / z + dy - y),
      }),
    )
  }
  const stage = {
    ref,
    onScroll() {
      if (!w || !h) return
      const el = ref.current!
      const x = el.scrollLeft,
        y = el.scrollTop
      if (Math.abs(x - camera.x) > 1 || Math.abs(y - camera.y) > 1) save({ x, y, z })
    },
    onPointerDown(e: PointerEvent<HTMLDivElement>) {
      if (e.button || !e.isPrimary || (e.target as Element).closest("button")) return
      const el = e.currentTarget,
        r = el.getBoundingClientRect()
      if (e.clientX - r.left >= el.clientWidth || e.clientY - r.top >= el.clientHeight) return
      drag.current = { id: e.pointerId, x: e.clientX + el.scrollLeft, y: e.clientY + el.scrollTop }
      el.setPointerCapture(e.pointerId)
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>) {
      const p = drag.current
      if (p?.id === e.pointerId) e.currentTarget.scrollTo(p.x - e.clientX, p.y - e.clientY)
    },
    onLostPointerCapture() {
      drag.current = null
    },
  }
  // React's wheel listener is passive. Cancel native trackpad scrolling only on the graph.
  useLayoutEffect(() => {
    const el = ref.current!
    function wheel(e: WheelEvent) {
      if (!e.deltaY || e.shiftKey || !d.count) return
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener("wheel", wheel, { passive: false })
    return () => el.removeEventListener("wheel", wheel)
  })
  function visible(box: Box) {
    const x = left + box.x * z - camera.x,
      y = top + box.y * z - camera.y
    return x + cardWidth * z > 0 && x < w && y + cardHeight * z > 0 && y < h
  }
  return { stage, camera, zoom, locate, fit, left, top, w, h, visible }
}
