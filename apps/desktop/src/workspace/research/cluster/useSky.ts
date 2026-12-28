import { useLayoutEffect, useRef, useState } from "react"
import type { PointerEvent as Pointer, RefObject } from "react"
import type { ClusterChange, ClusterPoint } from "../../api"
import { bound, zoomAt, type Camera, type Frame, type Size, type stars } from "./scene"

export function useSize(stage: RefObject<HTMLDivElement | null>) {
  const [size, resize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = stage.current!
    const measure = () => {
      const w = el.clientWidth,
        h = el.clientHeight
      if (w && h) resize((old) => (old.w === w && old.h === h ? old : { w, h }))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [stage])
  return size
}

export function useTravel(
  stage: RefObject<HTMLDivElement | null>,
  scope: Frame["scope"],
  motion: boolean,
  size: Size,
) {
  const before = useRef<Map<string, DOMRect> | null>(null)
  function stop() {
    before.current = null
    const running = stage.current
      ?.getAnimations({ subtree: true })
      .filter((a) => a.id === "rc-flight")
    running?.forEach((a) => a.cancel())
    return !!running?.length
  }
  function prepare() {
    stop()
    if (!motion || matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const old = new Map<string, DOMRect>()
    for (const el of stage.current!.querySelectorAll<HTMLElement>("[data-anchor]"))
      old.set(el.dataset.anchor!, el.getBoundingClientRect())
    before.current = old
  }
  useLayoutEffect(() => {
    const old = before.current
    if (!old) return
    before.current = null
    const field = stage.current!
    const bounds = field.getBoundingClientRect()
    // A preview becomes the corresponding main star. Other children depart from their parent.
    for (const el of field.querySelectorAll<HTMLElement>("[data-anchor]")) {
      const match = old.get(el.dataset.anchor!)
      const source = match ?? old.get(el.dataset.host!) ?? old.get(scope ?? "")
      const end = el.getBoundingClientRect()
      const dx = source ? source.x - end.x : (end.x - bounds.x - bounds.width / 2) * 0.22
      const dy = source ? source.y - end.y : (end.y - bounds.y - bounds.height / 2) * 0.22
      el.animate(
        [
          {
            transform: `translate(${dx}px, ${dy}px) scale(${source ? 0.35 : 1.25})`,
            opacity: match ? 0.6 : 0,
          },
          { transform: "none", opacity: 1 },
        ],
        { id: "rc-flight", duration: 410, easing: "cubic-bezier(.18,.72,.22,1)" },
      )
    }
  }, [scope, stage])
  useLayoutEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)")
    const cancel = () => stop()
    media.addEventListener("change", cancel)
    return () => {
      media.removeEventListener("change", cancel)
      stop()
    }
  }, [size, motion])
  return { prepare, stop }
}

type Drag = {
  pointerId: number
  nodeId?: string
  origin: ClusterPoint
  start: ClusterPoint
  moved: boolean
}

export function useGestures(
  stage: RefObject<HTMLDivElement | null>,
  size: Size & { lift: number },
  frame: Frame,
  layer: ReturnType<typeof stars>,
  save: (f: Frame) => void,
  update: (changes: ClusterChange[]) => void,
  stop: () => boolean,
) {
  const drag = useRef<Drag | null>(null)
  const skipClick = useRef(false)
  const [draft, setDraft] = useState<{ nodeId?: string; point: ClusterPoint } | null>(null)
  const wheel = useRef<Camera | null>(null)
  const [zooming, setZooming] = useState<Camera | null>(null)
  const timer = useRef<number | undefined>(undefined)

  function clearWheel() {
    clearTimeout(timer.current)
    wheel.current = null
    setZooming(null)
  }
  function finishWheel() {
    if (wheel.current) {
      save({ ...frame, ...wheel.current })
      clearWheel()
    }
  }
  function cancel() {
    if (!drag.current) return false
    skipClick.current = true
    drag.current = null
    setDraft(null)
    return true
  }
  useLayoutEffect(() => {
    cancel()
    window.addEventListener("blur", cancel)
    return () => window.removeEventListener("blur", cancel)
  }, [size, frame.scope])
  useLayoutEffect(() => () => clearTimeout(timer.current), [])
  useLayoutEffect(() => {
    const el = stage.current!
    function onWheel(e: WheelEvent) {
      if (e.altKey || e.metaKey || e.ctrlKey || !e.deltaY) return
      e.preventDefault()
      if (drag.current) return
      stop()
      const rect = el.getBoundingClientRect()
      const camera = wheel.current ?? frame
      const ratio = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016))
      wheel.current = zoomAt(
        camera,
        camera.zoom * ratio,
        (e.clientX - rect.x) / size.w - 0.5,
        (e.clientY - rect.y + size.lift) / size.h - 0.5,
      )
      setZooming(wheel.current)
      clearTimeout(timer.current)
      timer.current = window.setTimeout(finishWheel, 140)
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  })

  function down(e: Pointer<HTMLDivElement>) {
    if (e.button !== 0 || !e.isPrimary || drag.current) return
    stop()
    finishWheel()
    skipClick.current = false
    const button = (e.target as Element).closest("button")
    if (button && !button.dataset.node && !button.dataset.preview) return
    const item = layer.find((s) => s.node.id === (button?.dataset.node ?? button?.dataset.host))
    if (!button) e.currentTarget.focus({ preventScroll: true })
    ;(button ?? e.currentTarget).setPointerCapture(e.pointerId)
    drag.current = {
      pointerId: e.pointerId,
      nodeId: item?.node.id,
      origin: item?.position ?? zooming ?? frame,
      start: { x: e.clientX, y: e.clientY },
      moved: false,
    }
  }
  function move(e: Pointer<HTMLDivElement>, final = false) {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    const dx = e.clientX - d.start.x,
      dy = e.clientY - d.start.y
    if (final) {
      drag.current = null
      setDraft(null)
    }
    if (!d.moved && Math.hypot(dx, dy) < 5) return
    d.moved = skipClick.current = true
    const sign = d.nodeId ? 1 : -1
    const point = {
      x: bound(d.origin.x + (sign * dx) / (size.w * frame.zoom)),
      y: bound(d.origin.y + (sign * dy) / (size.h * frame.zoom)),
    }
    if (!final) setDraft({ nodeId: d.nodeId, point })
    else if (d.nodeId) update([{ nodeId: d.nodeId, position: point }])
    else save({ ...frame, ...point })
  }
  return {
    camera: draft && !draft.nodeId ? { ...frame, ...draft.point } : (zooming ?? frame),
    draft,
    cancel,
    clearWheel,
    events: {
      onPointerDown: down,
      onPointerMove: (e: Pointer<HTMLDivElement>) => move(e),
      onPointerUp: (e: Pointer<HTMLDivElement>) => move(e, true),
      onLostPointerCapture: cancel,
      onPointerCancel: cancel,
      onPointerLeave: finishWheel,
      onContextMenuCapture: cancel,
      onClickCapture: (e: React.MouseEvent) => {
        if (skipClick.current && e.detail) e.stopPropagation()
      },
    },
  }
}
