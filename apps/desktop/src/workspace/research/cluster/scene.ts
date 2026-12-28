import type { ClusterMarks, ClusterPoint, Fields, ResearchNode } from "../../api"
import { clusterLimit } from "../../clusterState"
import { entriesAt, markKey, skyRoots, type Catalog } from "../data"
import { hits, placeNames, regionLayout, regionPoints } from "./regions"

export type Camera = ClusterPoint & { zoom: number }
export type Frame = Camera & {
  scope: string | null
  selected: string | null
  viaProjectId: string | null
  density: 0 | 1 | 2
  motion: boolean
}
export type Size = { w: number; h: number }
export const home: Camera = { x: 0.5, y: 0.5, zoom: 1 }
export const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))
export const bound = (n: number) => clamp(n, -clusterLimit, clusterLimit)
export const children = (c: Catalog, id: string | null) =>
  id === null ? skyRoots(c.data) : entriesAt(c.data, id)
export const starName = (node: ResearchNode) => node.shortTitle ?? node.title

function participation(c: Catalog, id: string | null, project: unknown) {
  return c.data.relations?.find(
    (r) => r.kind === "participates" && r.nodeId === id && r.projectId === project,
  )
}

// With no tab history, a promoted object is reached directly from the sky.
// An explicit local entrance still uses its own placement, including participants.
function parentScope(c: Catalog, node: ResearchNode, project?: string, from?: string | null) {
  if (project) return project
  if (from === node.parentId) return node.parentId
  return c.data.sky && skyRoots(c.data).includes(node) ? null : node.parentId
}

export function destination(
  c: Catalog,
  id: string | null,
  marks: ClusterMarks,
  via?: string | null,
) {
  const n = id && c.nodes.get(id)
  if (!n) return { ...home, scope: null, selected: null, viaProjectId: null }
  const project = participation(c, n.id, via)?.projectId
  if (children(c, n.id).length)
    return { ...home, scope: n.id, selected: null, viaProjectId: project ?? null }
  // A leaf stays in the group it was clicked in. Its canonical parent never changes.
  const scope = parentScope(c, n, project, via)
  const position = marks[markKey(c.data, scope, n.id)]?.position
  return { ...home, ...position, scope, selected: n.id, viaProjectId: null }
}

// revealId is a hint for a fresh tab. A remount must keep subsequent navigation.
export function restore(
  c: Catalog,
  state: Fields,
  marks: ClusterMarks,
  project?: string | null,
  reveal?: string,
  via?: string,
  locateOnly = false,
): Frame {
  const { scope, selected, density, x, y, zoom } = state
  const preferences: Pick<Frame, "density" | "motion"> = {
    density: density === 0 || density === 2 ? density : 1,
    motion: state.motion !== false,
  }
  const entries = scope === null || typeof scope === "string" ? children(c, scope) : []
  if (scope === null || (typeof scope === "string" && entries.length)) {
    // A click may have selected a child preview without entering its host.
    const visible =
      selected === scope ||
      entries.some(
        (n) =>
          n.id === selected ||
          (typeof selected === "string" &&
            preferences.density > 0 &&
            (c.data.schema === 1
              ? c.nodes.get(selected)?.parentId === n.id
              : n.previewIds?.includes(selected))),
      )
    return {
      ...preferences,
      scope,
      selected: typeof selected === "string" && visible ? selected : null,
      viaProjectId: participation(c, scope, state.viaProjectId)?.projectId ?? null,
      x: typeof x === "number" && Number.isFinite(x) ? bound(x) : home.x,
      y: typeof y === "number" && Number.isFinite(y) ? bound(y) : home.y,
      zoom: typeof zoom === "number" && zoom >= 0.005 && zoom <= 4 ? zoom : home.zoom,
    }
  }
  const id =
    reveal && c.nodes.has(reveal)
      ? reveal
      : project && c.nodes.get(project)?.kind === "project"
        ? project
        : null
  if (id && locateOnly) {
    const scope = parentScope(c, c.nodes.get(id)!, participation(c, id, via)?.projectId)
    const star = stars(c, scope, marks).find((s) => s.node.id === id)
    if (star)
      return { ...preferences, ...home, ...star.position, scope, selected: id, viaProjectId: null }
    // An omitted top-level grouping has no star. Its own heading can still be inspected.
    if (children(c, id).length)
      return { ...preferences, ...home, scope: id, selected: id, viaProjectId: null }
  }
  return { ...preferences, ...destination(c, id, marks, via) }
}

export function zoomAt(camera: Camera, zoom: number, dx = 0, dy = 0): Camera {
  zoom = clamp(zoom, Math.min(camera.zoom, 0.1), 4)
  const shift = 1 / camera.zoom - 1 / zoom
  return { x: bound(camera.x + shift * dx), y: bound(camera.y + shift * dy), zoom }
}

// Reserve headroom for the centre and more room below for the title.
const field = { left: 0.135, right: 0.865, top: 0.14, bottom: 0.85 }
// Neutral coordinates belong to a parent, independent of the tab or its pixel size.
function initial(count: number): ClusterPoint[] {
  if (count === 1) return [{ x: 0.5, y: 0.5 }]
  if (count === 2)
    return [
      { x: 0.28, y: 0.33 },
      { x: 0.72, y: 0.65 },
    ]
  if (count === 3)
    return [
      { x: 0.245, y: 0.3 },
      { x: 0.754, y: 0.38 },
      { x: 0.46, y: 0.76 },
    ]
  // A golden-angle spiral leaves room between adjacent arms. Relax close pairs
  // in normalized space before applying overrides, so a drag never shifts peers.
  const angle = Math.PI * (3 - Math.sqrt(5))
  const points = Array.from({ length: count }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / count)
    const a = 2.8 + i * angle
    return { x: 0.5 + 0.48 * r * Math.cos(a), y: 0.5 + 0.47 * r * Math.sin(a) }
  })
  const gap = 0.88 / Math.sqrt(count)
  for (let pass = 0; pass < 8; ++pass) {
    for (let i = 1; i < count; ++i) {
      const p = points[i]
      for (let j = 0; j < i; ++j) {
        const q = points[j]
        const dx = p.x - q.x,
          dy = p.y - q.y
        const d = Math.hypot(dx, dy * 0.8)
        if (!d || d >= gap) continue
        const push = (gap - d) / (2 * d)
        p.x += dx * push
        p.y += dy * push
        q.x -= dx * push
        q.y -= dy * push
      }
    }
    for (const p of points) {
      p.x = clamp(p.x, field.left, field.right)
      p.y = clamp(p.y, field.top, field.bottom)
    }
  }
  return points
}

export function stars(c: Catalog, scope: string | null, marks: ClusterMarks) {
  const level = children(c, scope)
  const overview = scope === null ? c.data.sky : undefined
  const promoted = overview ? new Set(level.map((n) => n.id)) : undefined
  if (c.data.schema === 2) level.sort((a, b) => a.id.localeCompare(b.id, "en"))
  const points = overview ? regionPoints(overview, level) : initial(level.length)
  return level.map((node, i) => {
    const kids = children(c, node.id)
    const mark = marks[markKey(c.data, scope, node.id)]
    const candidates =
      c.data.schema === 1 ? kids : (node.previewIds ?? []).map((id) => c.nodes.get(id)!)
    return {
      node,
      overview,
      manual: !!mark?.position,
      kids,
      candidates: promoted ? candidates.filter((child) => !promoted.has(child.id)) : candidates,
      rank: mark?.rank ?? 1,
      position: mark?.position ?? points[i],
    }
  })
}

type Star = ReturnType<typeof stars>[number]

export function fit(layer: Star[]): Camera {
  const xs = layer.map((s) => s.position.x)
  const ys = layer.map((s) => s.position.y)
  const l = Math.min(...xs),
    r = Math.max(...xs),
    t = Math.min(...ys),
    b = Math.max(...ys)
  if (l >= 0.18 && r <= 0.82 && t >= 0.18 && b <= 0.82) return home
  if (
    layer.length >= 4 &&
    l >= field.left &&
    r <= field.right &&
    t >= field.top &&
    b <= field.bottom
  )
    return home
  return { x: (l + r) / 2, y: (t + b) / 2, zoom: Math.min(1, 0.64 / Math.max(r - l, b - t)) }
}

export function metrics({ w, h }: Size) {
  const compact = h < 150 || w < 310
  const scale = clamp(Math.min(w / 620, h / 390), 0.4, 1.34)
  return { w, h, compact, scale, lift: Math.round(6 + 7 * scale) }
}

const textWidth = (n: ResearchNode, px: number) => Math.ceil(starName(n).length * px)

// Plan at 100%. Pan and zoom only project this scene, never change its membership.
export function arrange(
  layer: Star[],
  density: Frame["density"],
  size: ReturnType<typeof metrics>,
) {
  const { w, h, compact, scale, lift } = size
  const crowded = layer.length >= 4
  const tight = crowded && (w < 400 || h < 190)
  const smallPreview = compact || (crowded && w < 600)
  const overview = layer[0]?.overview
  const dense = !overview && layer.length > 8 && (w * h) / layer.length < 14600
  const miniature = overview && crowded && h < 150
  const showCounts = !overview || !crowded || (w >= 450 && h >= 170)
  const groups = layer.map((star, i) => {
    const { node, kids, position, rank } = star
    const x = w * position.x,
      y = h * position.y - lift
    const radius = Math.round((kids.length ? 31 : 19) * scale * [0.8, 1, 1.22][rank])
    const hit =
      overview && crowded && h < 170 ? clamp(h * 0.16, 16, 28) : Math.max(28, radius * 2.2)
    const label = miniature
      ? node.status === "proposal"
        ? 9
        : 5
      : tight
        ? 9
        : Math.round(Math.max(11, radius * 0.9))
    const font = dense
      ? 12
      : miniature
        ? 11
        : compact || tight
          ? 12
          : [13, 15, 17][rank] + (w > 820 ? 1 : overview && w < 500 ? -1 : 0)
    const width = Math.ceil(Math.min(w * 0.48, textWidth(node, font) + (tight ? 4 : 8), 230))
    // In a region, optional counts yield to previews even on the rich setting.
    const count =
      !dense &&
      showCounts &&
      !!kids.length &&
      ((density === 2 && !overview) || (density > 0 && !star.candidates.length))
    const inline = count && (compact || (crowded && (h < 300 || y + label + font * 1.5 + 18 > h)))
    const flip = x > w * 0.75
    return {
      ...star,
      i,
      x,
      y,
      radius,
      hit,
      label,
      labelX: 0,
      font,
      width,
      count,
      inline,
      flip,
      previews: [] as {
        child: ResearchNode
        dx: number
        dy: number
        left: boolean
        width: number
      }[],
    }
  })

  if (overview) placeNames(groups, size)
  else if (layer.length > 6)
    placeNames(
      [...groups].sort((a, b) => b.rank - a.rank || b.kids.length - a.kids.length),
      size,
    )

  // Give every star a chance at one child before adding secondary previews.
  if (!density || (overview && crowded && (w < 260 || miniature))) return groups
  const { blocked } = regionLayout(overview, groups, size)
  const shown = new Set(layer.map((s) => s.node.id))
  for (let pass = 0; pass < [0, 1, 5][density]; ++pass) {
    for (const s of groups) {
      const child = s.candidates[pass]
      if (!child || shown.has(child.id)) continue
      const width = Math.min(
        h < 95 ? 48 : w * (w < 380 ? 0.28 : 0.36),
        textWidth(child, smallPreview ? 11 : 13) +
          (smallPreview ? 12 : 18) +
          (child.status === "proposal" ? 36 : 0),
        164,
      )
      const start = crowded ? Math.max(24, s.radius * 1.4) : Math.max(25, 60 * scale)
      let best = Infinity
      let plan
      for (let j = 0; j < 72; ++j) {
        const angle = s.i * 2.4 - 0.91 + (j * Math.PI) / 12
        const radius = start + Math.floor(j / 24) * Math.max(8, scale * 17)
        const left = Math.cos(angle) < 0
        const dx = Math.cos(angle) * radius + (left ? -1 : 1) * (width / 2 - 7)
        const dy = Math.sin(angle) * radius * 0.9
        const x = s.x + dx,
          y = s.y + dy
        const box = { x, y, rx: width / 2 + 3, ry: smallPreview ? 10 : 14 }
        if (
          x < box.rx ||
          x > w - box.rx ||
          y < box.ry ||
          y > h - box.ry ||
          blocked.some((b) => hits(box, b))
        )
          continue
        const distance = Math.hypot(dx, dy)
        if (
          groups.some(
            (g) => g !== s && Math.hypot(g.x - x, g.y - y) < distance * (compact ? 0.82 : 0.95),
          )
        )
          continue
        const score =
          j * 0.35 +
          (overview && dy > s.label - 5 ? 9 : 0) +
          s.previews.reduce(
            (cost, p) => cost + Math.max(0, 2 * start - Math.hypot(dx - p.dx, dy - p.dy)),
            0,
          )
        if (score < best) {
          best = score
          plan = { box, preview: { child, dx, dy, left, width } }
        }
      }
      if (plan) {
        shown.add(child.id)
        s.previews.push(plan.preview)
        blocked.push(plan.box)
      }
    }
  }
  if (overview && density === 2 && showCounts) {
    for (const s of groups) {
      if (!s.candidates.length || !s.width || s.label < 0) continue
      const y = s.y + s.label + s.font * 1.5 + 9
      const count = { x: s.x, y, rx: 38, ry: 9 }
      if (
        s.x >= count.rx &&
        s.x <= w - count.rx &&
        y + count.ry <= h &&
        !blocked.some((b) => hits(b, count))
      ) {
        s.count = true
        blocked.push(count)
      }
    }
  }
  return groups
}
