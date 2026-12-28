import type { Progress, ResearchData, ResearchNode } from "../../api"
import { buildIndex } from "../../research/data"

export type Step = {
  event: Progress
  study: ResearchNode
  prev: Step[]
  next: Step[]
  run: Step[]
}

export type Group = {
  id: string
  steps: Step[]
  studies: ResearchNode[]
  forks: number
  joins: number
}

export function studyTitle(study: ResearchNode) {
  return (study.status === "proposal" ? "提议 · " : "") + (study.shortTitle ?? study.title)
}

export function timeline(data: ResearchData) {
  const c = buildIndex(data)
  const steps = new Map<string, Step>()
  for (const event of data.events)
    steps.set(event.id, {
      event,
      study: c.nodes.get(event.questionId)!,
      prev: [],
      next: [],
      run: [],
    })

  const references = []
  for (const step of steps.values()) {
    for (const link of step.event.previous) {
      const source = steps.get(link.id)!
      if (link.relation === "reference") {
        references.push({ from: source, to: step })
      } else {
        step.prev.push(source)
        source.next.push(step)
      }
    }
  }

  // Weak components keep every root of a join. The validated reader supplies a DAG.
  const visited = new Set<Step>()
  const groups: Group[] = []
  const byEvent = new Map<string, Group>()
  for (const start of steps.values()) {
    if (visited.has(start)) continue
    const pending = [start],
      ordered: Step[] = []
    const incoming = new Map<Step, number>()
    while (pending.length) {
      const s = pending.pop()!
      if (visited.has(s)) continue
      visited.add(s)
      if (!s.prev.length) ordered.push(s)
      incoming.set(s, s.prev.length)
      pending.push(...s.prev, ...s.next)
    }

    // A run can compress only one-to-one steps in one article. Keep every
    // junction visible and never use dates, reference edges or project ancestry.
    for (const s of ordered) {
      const p = s.prev[0]
      if (
        s.prev.length === 1 &&
        s.next.length <= 1 &&
        p.next.length === 1 &&
        p.prev.length <= 1 &&
        s.study === p.study
      )
        s.run = p.run
      s.run.push(s)
      for (const next of s.next) {
        const remaining = incoming.get(next)! - 1
        incoming.set(next, remaining)
        if (!remaining) ordered.push(next)
      }
    }
    const group = {
      id: start.event.id,
      steps: ordered,
      studies: [...new Set(ordered.map((s) => s.study))],
      forks: ordered.filter((s) => s.next.length > 1).length,
      joins: ordered.filter((s) => s.prev.length > 1).length,
    }
    groups.push(group)
    for (const s of ordered) byEvent.set(s.event.id, group)
  }
  // Put the branching paths first, then simple chains, then isolated records.
  groups.sort(
    (a, b) =>
      b.forks + b.joins - a.forks - a.joins ||
      Number(a.steps.length === 1) - Number(b.steps.length === 1),
  )
  const runs = [...steps.values()].filter((s) => s.run[0] === s && s.run.length > 1)
  return { c, groups, byEvent, steps, references, runs }
}

export type Timeline = ReturnType<typeof timeline>

const regular = { cardWidth: 194, cardHeight: 80, gap: 54, margin: 20 }
const narrow = { cardWidth: 124, cardHeight: 88, gap: 30, margin: 12 }

export type Box = {
  x: number
  y: number
  steps: Step[]
}
type Edge = { from: Step; to: Step; path: string }
type Row = { group: Group; y: number; collapsed: boolean }
type Vertex = Box & { col: number; prev: Vertex[]; next: Vertex[] }

// Lay out each component independently. Rank by explicit dependencies, then
// draw parallel paths side by side vertically. A shared result has one box.
function arrange(
  group: Group,
  compact: Set<string>,
  top: number,
  boxes: Box[],
  edges: Edge[],
  metrics: typeof regular,
) {
  const { cardWidth, cardHeight, gap, margin } = metrics
  const pitchX = cardWidth + gap,
    pitchY = cardHeight + 24
  const cols: Vertex[][] = []
  const owner = new Map<Step, Vertex>()
  const vertices: Vertex[] = []
  for (const s of group.steps) {
    if (owner.has(s)) continue
    const steps = compact.has(s.run[0].event.id) ? s.run : [s]
    const prev = s.prev.map((p) => owner.get(p)!)
    const col = Math.max(0, ...prev.map((v) => v.col + 1))
    const v: Vertex = { col, steps, prev, next: [], x: 0, y: 0 }
    for (const parent of prev) parent.next.push(v)
    for (const item of steps) owner.set(item, v)
    vertices.push(v)
  }
  // Move shorter inbound paths up against a join without inventing dummy nodes.
  for (let i = vertices.length - 1; i >= 0; i--) {
    const v = vertices[i]
    if (v.next.length) v.col = Math.min(...v.next.map((n) => n.col)) - 1
  }
  for (const v of vertices) (cols[v.col] ??= []).push(v)
  const lanes = Math.max(...cols.map((col) => col.length))
  const height = lanes * pitchY - (pitchY - cardHeight)
  for (const col of cols) {
    const center = (v: Vertex) => v.prev.reduce((sum, p) => sum + p.y, 0) / (v.prev.length || 1)
    col.sort((a, b) => center(a) - center(b))
    for (const [i, v] of col.entries()) {
      v.x = margin + v.col * pitchX
      v.y = top + ((lanes - col.length) / 2 + i) * pitchY
      boxes.push(v)
    }
  }
  const port = (v: Vertex, peers: Vertex[], other: Vertex) =>
    v.y +
    cardHeight / 2 +
    (peers.indexOf(other) - (peers.length - 1) / 2) * Math.min(17, (cardHeight - 16) / peers.length)
  for (const v of vertices) {
    v.prev.sort((a, b) => a.y - b.y)
    v.next.sort((a, b) => a.y - b.y)
  }
  let bottom = top + height
  for (const a of vertices) {
    for (const b of a.next) {
      const x = a.x + cardWidth,
        u = b.x - 4
      const y = port(a, a.next, b),
        t = port(b, b.prev, a)
      const bend = gap / 2 - 2
      let path = `M${x} ${y}`
      if (b.col > a.col + 1) {
        // A shortcut past another event takes its own clear lane below the row.
        bottom += 14
        path += ` H${x + 18} V${bottom} H${u - 18} V${t} H${u}`
      } else path += ` C${x + bend} ${y} ${u - bend} ${t} ${u} ${t}`
      edges.push({ from: a.steps.at(-1)!, to: b.steps[0], path })
    }
  }
  return { bottom, width: 2 * margin + cols.length * pitchX - (pitchX - cardWidth) }
}

export type Scope = {
  study: string | null
  focus: string | null
  folded: string[]
  compact: string[]
}

export function layout(m: Timeline, scope: Scope, paneWidth: number) {
  const metrics = paneWidth < 570 ? narrow : regular
  const { cardWidth, cardHeight, margin } = metrics
  const columns = Math.max(
    1,
    Math.min(4, Math.floor((paneWidth - 2 * margin + 16) / (cardWidth + 16))),
  )
  const groups = m.groups.filter((g) =>
    scope.focus
      ? g.id === scope.focus
      : !scope.study || g.studies.some((s) => s.id === scope.study),
  )
  const chains = groups.filter((g) => g.steps.length > 1)
  const singles = groups.filter((g) => g.steps.length === 1)
  const boxes: Box[] = [],
    rows: Row[] = [],
    edges: Edge[] = []
  const compact = new Set(scope.compact)
  let y = 0,
    width = Math.max(1, Math.min(360, paneWidth))
  for (const group of chains) {
    const collapsed = scope.folded.includes(group.id)
    rows.push({ group, y, collapsed })
    y += 44
    if (!collapsed) {
      const row = arrange(group, compact, y, boxes, edges, metrics)
      y = row.bottom + 18
      width = Math.max(width, row.width)
    }
  }
  const singleTop = y
  if (singles.length) {
    y += 44
    width = Math.max(width, 2 * margin + Math.min(columns, singles.length) * (cardWidth + 16) - 16)
    singles.forEach((g, i) =>
      boxes.push({
        steps: g.steps,
        x: margin + (i % columns) * (cardWidth + 16),
        y: y + Math.floor(i / columns) * (cardHeight + 16),
      }),
    )
    y += Math.ceil(singles.length / columns) * (cardHeight + 16)
  }

  // Only exposed endpoints get a dashed link. Its geometry never affects the scene.
  const exposed = new Map(
    boxes.filter((b) => b.steps.length === 1).map((b) => [b.steps[0].event.id, b]),
  )
  const references: Edge[] = []
  for (const { from, to } of m.references) {
    const a = exposed.get(from.event.id),
      b = exposed.get(to.event.id)
    if (!a || !b) continue
    const x = a.x + cardWidth / 2,
      u = b.x + cardWidth / 2
    const sy = a.y + cardHeight,
      ty = b.y + cardHeight
    const via = sy === ty ? "" : " H8 V" + (ty + 8)
    const path = `M${x} ${sy} v8${via} H${u} v-8`
    references.push({ from, to, path })
  }
  const all = groups.flatMap((g) => g.steps)
  const links = all.flatMap((s) => s.prev.map((p) => p.study !== s.study))
  return {
    ...metrics,
    boxes,
    rows,
    edges,
    references,
    exposed,
    singleTop,
    singles,
    width,
    height: y,
    count: all.length,
    total: links.length,
    cross: links.filter(Boolean).length,
  }
}
export type Drawing = ReturnType<typeof layout>
