import { useMemo, useLayoutEffect, useRef, useState, useCallback } from "react"
import { columnLayout, pageFraction } from "./geometry.mjs"

// Virtualize off-screen pages, leaving one page of overscan both ways. Pages
// in a selection are kept mounted until the selection ends.
export function useViewport(box, doc, estimated, page, zoom, change) {
  const count = doc.numPages
  const [size, resize] = useState({ width: 0, height: 0 })
  const [ratios, update] = useState(new Map())
  const width = Math.max(120, Math.round(((size.width - 26) * zoom) / 100))
  const layout = useMemo(() => {
    const next = columnLayout(count, ratios, width, estimated)
    // Even at a low zoom a jump to a short last page must be able to put
    // that specific page at the reading edge, not the previous page.
    next.height = Math.max(next.height, next.top[count] + size.height)
    return next
  }, [count, ratios, width, estimated, size.height])
  const previous = useRef(null)
  const anchor = useRef(null)
  const active = useRef(page)
  const pending = useRef(null)
  const registered = useRef(new Map())
  const interval = useRef(null)
  const [visible, range] = useState({ first: page, last: page })
  const measure = useCallback(
    (n, ratio) => update((old) => (old.get(n) === ratio ? old : new Map(old).set(n, ratio))),
    [],
  )
  const register = useCallback((n, layer) => {
    if (!layer) {
      registered.current.delete(n)
      return
    }
    registered.current.set(n, layer)
    const rect = pending.current
    if (rect?.page === n && rect.rect) {
      const fraction = pageFraction(layer.viewport, rect.rect)[1]
      if (box.current) {
        const el = box.current
        const pageEl = layer.element.closest(".pr-page")
        el.scrollTop = pageEl.offsetTop + pageEl.clientHeight * fraction - el.clientHeight * 0.24
      }
      pending.current = null
    }
  }, [])
  useLayoutEffect(() => {
    const el = box.current
    const refresh = () => {
      if (!el.clientWidth || !el.clientHeight) return
      resize((old) =>
        old.width === el.clientWidth && old.height === el.clientHeight
          ? old
          : { width: el.clientWidth, height: el.clientHeight },
      )
    }
    const observer = new ResizeObserver(refresh)
    observer.observe(el)
    refresh()
    return () => observer.disconnect()
  }, [])
  function updateView() {
    const el = box.current
    if (!el?.clientHeight || !size.width) return
    const y = el.scrollTop
    const at = layout.pageAt(y)
    anchor.current = { at, fraction: (y - layout.top[at]) / (layout.top[at + 1] - layout.top[at]) }
    const n = layout.pageAt(y + Math.min(el.clientHeight * 0.26, 100))
    if (n !== active.current) {
      active.current = n
      change({ page: n })
    }
    let first = Math.max(1, layout.pageAt(y) - 1)
    let last = Math.min(count, layout.pageAt(y + el.clientHeight) + 1)
    if (interval.current) {
      first = Math.min(first, interval.current)
      last = Math.max(last, interval.current)
    }
    range((old) => (old.first === first && old.last === last ? old : { first, last }))
  }
  function go(n, rect) {
    if (!Number.isInteger(n) || n < 1 || n > count || !box.current) return
    const el = box.current
    const layer = registered.current.get(n)
    const fraction = rect && layer ? pageFraction(layer.viewport, rect)[1] : 0
    pending.current = rect && !layer ? { page: n, rect } : null
    el.scrollTop = Math.max(
      0,
      layout.top[n] -
        10 +
        (rect && layer
          ? (layout.top[n + 1] - layout.top[n] - 14) * fraction - el.clientHeight * 0.24
          : 0),
    )
    if (!rect) el.scrollLeft = 0
    active.current = n
    change({ page: n })
    updateView()
  }
  useLayoutEffect(() => {
    const el = box.current
    if (!size.width || !el?.clientHeight) return
    const old = previous.current
    const current = el.scrollTop
    const n = anchor.current?.at ?? old?.pageAt(current)
    if (!old || page !== active.current) {
      active.current = page
      el.scrollTop = Math.max(0, layout.top[page] - 10)
    } else if (old !== layout) {
      const ratio =
        anchor.current?.fraction ?? (current - old.top[n]) / (old.top[n + 1] - old.top[n])
      el.scrollTop = layout.top[n] + ratio * (layout.top[n + 1] - layout.top[n])
    }
    previous.current = layout
    updateView()
  }, [layout, size, page])
  return {
    layout,
    registered,
    register,
    measure,
    visible,
    go,
    updateView,
    interval,
    ready: size.width > 0,
  }
}
