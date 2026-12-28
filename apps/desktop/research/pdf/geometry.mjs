// Store original PDF points, independent of CSS zoom, display scaling, and rotation.
export const clamp = (n, min, max) => Math.min(Math.max(n, min), max)
const box = ([x1, y1], [x2, y2]) => [
  Math.min(x1, x2),
  Math.min(y1, y2),
  Math.max(x1, x2),
  Math.max(y1, y2),
]
export function pageFraction(viewport, [x1, y1, x2, y2]) {
  const [l, t, r, b] = box(
    viewport.convertToViewportPoint(x1, y1),
    viewport.convertToViewportPoint(x2, y2),
  )
  return [l / viewport.width, t / viewport.height, r / viewport.width, b / viewport.height]
}
export function position(viewport, rect) {
  const [l, t, r, b] = pageFraction(viewport, rect)
  return {
    left: l * 100 + "%",
    top: t * 100 + "%",
    width: (r - l) * 100 + "%",
    height: (b - t) * 100 + "%",
  }
}
export function points(viewport, bounds, { left, top, right, bottom }) {
  const point = (x, y) =>
    viewport.convertToPdfPoint(
      clamp((x - bounds.left) / bounds.width, 0, 1) * viewport.width,
      clamp((y - bounds.top) / bounds.height, 0, 1) * viewport.height,
    )
  return box(point(left, top), point(right, bottom)).map((n) => Math.round(n * 100) / 100)
}
export function orderedDrag(a, b) {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x),
    bottom: Math.max(a.y, b.y),
  }
}
export function segments(item) {
  return item.segments?.length ? item.segments : [{ page: item.page, rects: item.rects }]
}
export function pickSelection(root, registered) {
  const selection = window.getSelection()
  if (
    !root ||
    !selection?.rangeCount ||
    selection.isCollapsed ||
    !root.contains(selection.anchorNode) ||
    !root.contains(selection.focusNode)
  )
    return
  const range = selection.getRangeAt(0)
  const found = []
  for (const [page, { element, viewport, textLayer }] of registered) {
    if (!range.intersectsNode(element)) continue
    const bounds = element.getBoundingClientRect()
    const rects = [],
      lines = []
    for (const div of textLayer.textDivs) {
      const node = div.firstChild
      if (!node || node.nodeType !== Node.TEXT_NODE || !range.intersectsNode(node)) continue
      const local = new Range()
      local.selectNodeContents(node)
      if (range.startContainer === node) local.setStart(node, range.startOffset)
      if (range.endContainer === node) local.setEnd(node, range.endOffset)
      if (local.collapsed) continue
      const line = local.toString()
      if (!line) continue
      lines.push(line)
      if (div.nextSibling?.nodeName === "BR") lines.push("\n")
      if (!line.trim()) continue
      for (const r of local.getClientRects()) {
        if (!r.width || !r.height) continue
        rects.push(points(viewport, bounds, r))
      }
    }
    const text = lines.join("").trim()
    if (text && rects.length) found.push({ page, rects, text })
  }
  found.sort((a, b) => a.page - b.page)
  if (!found.length) return
  const { page, rects } = found[0]
  const result = { page, rects, type: "highlight", text: found.map((f) => f.text).join("\n\n") }
  if (found.length > 1) result.segments = found.map(({ page, rects }) => ({ page, rects }))
  return result
}

export function clipFrom(item, clipAt) {
  const base = clipAt(item.page)
  const parts = segments(item)
  const last = parts.at(-1).page
  const label =
    last === item.page ? "第 " + item.page + " 页" : "第 " + item.page + "–" + last + " 页"
  const area = item.type === "area" || item.type === "image"
  const text = [
    item.comment && "批注 · " + item.comment,
    item.text,
    area && "框选区域 · PDF 原坐标 [" + item.rects[0].join(", ") + "]",
    base.text,
  ]
    .filter(Boolean)
    .join("\n\n")
  return {
    ...base,
    text,
    excerpt: true,
    paperRect: item.rects?.[0],
    source:
      "PDF " +
      label +
      (item.pageLabel && String(item.pageLabel) !== String(item.page)
        ? " · 原页 " + item.pageLabel
        : "") +
      (area ? " · 区域" : ""),
  }
}

export function columnLayout(pages, ratios, width, estimated) {
  const top = [0, 12]
  for (let n = 1; n <= pages; n++)
    top.push(top[n] + Math.round(width * (ratios.get(n) ?? estimated)) + 14)
  const pageAt = (offset) => {
    let lo = 1,
      hi = pages
    while (lo < hi) {
      const middle = Math.ceil((lo + hi) / 2)
      if (top[middle] > offset) hi = middle - 1
      else lo = middle
    }
    return lo
  }
  return { top, pageAt, width, height: top[pages + 1] }
}
