import type { ClusterPoint, ResearchNode, SkyOverview } from "../../api"
import type { Size } from "./scene"

// Work in the same unit field as saved marks. Each column has either floor(n/k)
// or ceil(n/k) rows. Offset adjacent columns so that the groups read as clusters.
export function regionPoints(sky: SkyOverview, nodes: ResearchNode[]) {
  const membership = new Map<string, number[]>()
  for (const [i, region] of sky.regions.entries()) {
    for (const id of region.nodeIds) {
      const indices = membership.get(id) ?? []
      indices.push(i)
      membership.set(id, indices)
    }
  }
  // Shared stars occupy the space between their regions. The caller supplies
  // stable id order for ties; neither membership nor catalog order is mutated.
  const centre = (indices: number[]) => indices.reduce((a, b) => a + b, 0) / indices.length
  const inside = nodes.filter((n) => membership.has(n.id))
  inside.sort((a, b) => centre(membership.get(a.id)!) - centre(membership.get(b.id)!))
  const loose = nodes.filter((n) => !membership.has(n.id))
  const split = !!(inside.length && loose.length)
  const count = nodes.length
  const cols = Math.max(split ? 2 : 1, Math.round(Math.sqrt(count * 1.35)))
  const boundary = split
    ? Math.min(cols - 1, Math.max(1, Math.round((cols * inside.length) / count)))
    : inside.length
      ? cols
      : 0
  const points = new Map<string, ClusterPoint>()
  const gap = split ? 0.24 / cols : 0
  const pitch = Math.min(0.42, (0.68 - gap) / Math.max(1, cols - 1))
  function place(items: ResearchNode[], start: number, columns: number) {
    for (let j = 0; j < columns; ++j) {
      const col = start + j
      const first = Math.round((j * items.length) / columns)
      const rows = Math.round(((j + 1) * items.length) / columns) - first
      const mid = 0.5 + (col - (cols - 1) / 2) * pitch + (start ? gap : -gap) / 2
      const step = Math.min(start ? 0.42 : 0.32, 0.62 / Math.max(1, rows - 1))
      for (let r = 0; r < rows; ++r) {
        const phase = col * 2.4 + r * 3.8
        const dx = Math.min(0.021, pitch * 0.1) * Math.sin(phase - 0.7)
        const dy = (rows === 1 ? 0.12 : step * 0.08) * Math.cos(phase - 0.5)
        points.set(items[first + r].id, {
          x: cols === 1 ? 0.5 : Math.max(0.135, Math.min(0.86, mid + dx)),
          y: count === 1 ? 0.5 : 0.5 + (r - (rows - 1) / 2) * step + dy,
        })
      }
    }
  }
  place(inside, 0, boundary)
  place(loose, boundary, cols - boundary)
  return nodes.map((n) => points.get(n.id)!)
}

export type Box = ClusterPoint & { rx: number; ry: number }
export const hits = (a: Box, b: Box) =>
  Math.abs(a.x - b.x) < a.rx + b.rx && Math.abs(a.y - b.y) < a.ry + b.ry

type Anchor = ClusterPoint & {
  node: ResearchNode
  manual: boolean
  label: number
  labelX?: number
  font: number
  width: number
  hit: number
  count: boolean
  inline: boolean
  flip: boolean
}

function nameBox(s: Anchor, margin = 2) {
  const extra = s.count && !s.inline ? 9 : 0
  // The 11px miniature title uses a tighter line height in regions.css.
  const ry = s.font * (s.font === 11 ? 0.6 : 0.75) + extra
  return {
    x: s.x + (s.labelX ?? 0),
    y: s.y + s.label + ry,
    rx: Math.max(s.width / 2, extra ? 38 : 0) + margin,
    ry,
  }
}

const tagBox = (s: Anchor) => ({
  x: s.x + (s.flip ? -24 : 24),
  y: s.y,
  rx: 13,
  ry: 9,
})

// Reserve every hit target first. A label may move or shorten; a mark may not.
export function placeNames(stars: Anchor[], { w, h }: Size) {
  const blocked: Box[] = stars.map(({ x, y, hit }) => ({ x, y, rx: hit / 2, ry: hit / 2 }))
  for (const s of stars) {
    if (!s.inline && s.node.status !== "proposal") continue
    const tag = tagBox(s)
    if (blocked.some((b) => b.x !== s.x && hits(b, tag))) s.flip = !s.flip
    blocked.push(tagBox(s))
  }
  for (const s of stars) {
    const available = (b: Box) => {
      if (s.y >= 0 && s.y < h && (b.y < b.ry || b.y + b.ry > h + 2)) return 0
      // A manual mark may be on the old viewport edge, now centred by Locate.
      let half = s.manual ? b.rx : Math.min(b.x, w - b.x)
      for (const other of blocked) {
        if (s.x === other.x && s.y === other.y) continue
        if (Math.abs(b.y - other.y) + 0.01 < b.ry + other.ry)
          half = Math.min(half, Math.abs(b.x - other.x) - other.rx)
      }
      return Math.max(0, Math.min(b.rx, half))
    }
    function roomForName() {
      const box = nameBox(s)
      return { box, below: available(box), upper: available({ ...box, y: 2 * s.y - box.y }) }
    }
    let { box, below, upper } = roomForName()
    // A title takes precedence over the optional child count in a tight region.
    if (s.node.reader && s.count && !s.inline && Math.max(below, upper) < box.rx) {
      s.count = false
      ;({ box, below, upper } = roomForName())
    }
    // Keep a crowded name close to its star, with enough room for a useful prefix.
    if (w >= 310 && !s.manual && Math.max(upper, below) < Math.min(box.rx, s.font * 3.5)) {
      let offset = 0
      for (const dx of [-8, 8, -16, 16, -22, 22]) {
        s.labelX = dx
        const option = roomForName()
        const half = Math.max(option.below, option.upper)
        if (half > Math.abs(dx) + 5 && half > Math.max(upper, below) + 2) {
          offset = dx
          upper = option.upper
          below = option.below
        }
      }
      s.labelX = offset
    }
    if (upper > below) s.label = -s.label - 2 * box.ry
    const room = Math.max(below, upper)
    s.width = room > s.font ? Math.min(s.width, Math.floor(room * 2) - 2) : 0
    if (!s.width && !s.inline) s.count = false
    if (s.width) blocked.push(nameBox(s))
  }
}

// Reserve domain names after primary labels and before child previews.
// Called in neutral coordinates, independent of this tab's pan and zoom.
export function regionLayout(
  sky: SkyOverview | undefined,
  stars: Anchor[],
  size: Size & { scale: number },
) {
  const { w, h, scale } = size
  const rx = Math.min(w * 0.113, 128 * scale)
  const ry = Math.min(h * 0.15, 96 * scale)
  const blocked: Box[] = []
  const centres = new Map<string, ClusterPoint>()
  for (const s of stars) {
    if (sky) centres.set(s.node.id, { x: s.x, y: s.y })
    blocked.push({ x: s.x, y: s.y, rx: s.hit / 2 + 2, ry: s.hit / 2 + 2 })
    if (s.width) blocked.push(nameBox(s, sky ? 2 : 4))
    if (s.inline || s.node.status === "proposal")
      blocked.push(sky ? tagBox(s) : { x: s.x + (s.flip ? -26 : 26), y: s.y, rx: 16, ry: 10 })
  }
  function caption(title: string, points: ClusterPoint[]) {
    const small = w < 500 || h < 250
    const font = small ? 11 : 13
    const width = Math.min(w * 0.5, 240, (font + 2) * title.length + (small ? 8 : 52))
    const left = Math.min(...points.map((p) => p.x))
    const right = Math.max(...points.map((p) => p.x))
    const top = Math.min(...points.map((p) => p.y))
    const bottom = Math.max(...points.map((p) => p.y))
    const mid = (left + right) / 2
    const half = width / 2 + 2,
      line = font * 0.8
    for (const y of [
      Math.max(line + Math.min(6, h * 0.025), top - ry * 0.74),
      top,
      top + ry,
      (top + bottom) / 2,
      bottom + ry,
    ]) {
      for (const f of [0, -0.25, 0.25, -0.5, 0.5]) {
        const x = mid + (right - left) * f
        const box = { x, y, rx: half, ry: line }
        if (
          x < half ||
          x > w - half ||
          y < line ||
          y > h - line ||
          blocked.some((b) => hits(box, b))
        )
          continue
        blocked.push(box)
        return { x, y, width, fontSize: font }
      }
    }
  }
  const areas = (sky?.regions ?? []).map((region) => {
    const points = region.nodeIds.map((id) => centres.get(id)!)
    return { region, points, label: caption(region.title, points) }
  })
  return { blocked, areas, rx, ry }
}

// Expand each member, then round the convex hull through edge midpoints.
// This also works for a single member, collinear points and identical marks.
export function halo(points: ClusterPoint[], rx: number, ry: number) {
  const rim = points
    .flatMap(({ x, y }) =>
      Array.from({ length: 12 }, (_, i) => {
        const angle = (i * Math.PI) / 6
        return { x: x + rx * Math.cos(angle), y: y + ry * Math.sin(angle) }
      }),
    )
    .sort((a, b) => a.x - b.x || a.y - b.y)
  const turn = (a: ClusterPoint, b: ClusterPoint, p: ClusterPoint) =>
    (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
  function half(rim: ClusterPoint[]) {
    const chain: ClusterPoint[] = []
    for (const p of rim) {
      while (chain.length > 1 && turn(chain.at(-2)!, chain.at(-1)!, p) <= 0) chain.pop()
      chain.push(p)
    }
    chain.pop()
    return chain
  }
  const hull = [...half(rim), ...half(rim.reverse())]
  const mid = (a: ClusterPoint, b: ClusterPoint) => `${(a.x + b.x) / 2} ${(a.y + b.y) / 2}`
  return (
    `M${mid(hull.at(-1)!, hull[0])}` +
    hull.map((p, i) => `Q${p.x} ${p.y} ${mid(p, hull[(i + 1) % hull.length])}`).join("") +
    "Z"
  )
}
