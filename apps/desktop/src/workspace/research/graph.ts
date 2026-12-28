import { addHistory, flowLayout } from "./flow"
import type { Clip, Progress } from "../api"
import { formalLevels, kinds, type Catalog } from "./data"

export type Item = {
  id: string
  title: string
  shortTitle?: string
  info: string
  project: string
  level: number
  parent: string | null
  children: Item[]
  first: number
  last: number
  members: Progress[]
  clip?: Clip
}
export type Frame = {
  from: number
  open: string[]
  scope: string | null
  selected: string | null
  camera: { x: number; y: number; z: number } | null
}
export function graph(c: Catalog, time: boolean) {
  const items = new Map<string, Item>()
  const levels = !time && c.data.reader ? formalLevels(c.nodes) : undefined
  const names = time
    ? ["阶段", "分支", "事件"]
    : levels
      ? []
      : c.data.studyTitle
        ? ["入口", "分题", "问题"]
        : ["项目", "课题", "方向", "问题"]
  const projects = c.data.nodes.filter((n) => n.kind === "project")
  const colors = new Map(
    projects.map((p, i) => [p.id, ["#126e61", "#4369a0", "#995334", "#825999"][i % 4]]),
  )
  if (!time) {
    for (const n of c.nodes.values()) {
      if (n.reader?.navigation) continue
      const level =
        levels?.get(n.id) ?? (c.data.studyTitle ? c.path(n).length - 1 : kinds.indexOf(n.kind))
      if (levels) names[level] = "第" + (level + 1) + "层"
      items.set(n.id, {
        id: n.id,
        title: n.title,
        shortTitle: n.shortTitle,
        info:
          n.form ??
          (c.data.schema === 1
            ? ""
            : [
                n.status === "proposal" ? "提议" : names[level],
                !levels && n.projectId === null && "无直属项目",
              ]
                .filter(Boolean)
                .join(" · ")),
        project: n.projectId ?? n.id,
        level,
        parent: n.parentId,
        children: [],
        first: 0,
        last: 0,
        members: [],
        clip: c.nodeClip(n),
      })
    }
  } else {
    addHistory(c, items)
  }
  for (const n of items.values()) if (n.parent !== null) items.get(n.parent)!.children.push(n)
  function ancestors(n: Item) {
    const path: Item[] = []
    while (n.parent !== null) {
      n = items.get(n.parent)!
      path.push(n)
    }
    return path.reverse()
  }
  function initial(reveal?: string): Frame {
    const target = time
      ? (c.byEvent.get(reveal ?? "") ?? c.events.find((e) => e.questionId === reveal))
      : c.nodes.get(reveal ?? c.data.initial.questionId ?? "")
    const item = target && items.get(target.id)
    return {
      from: time && !item ? (c.data.schema === 2 ? 2 : 1) : 0,
      open: item ? ancestors(item).map((n) => n.id) : [],
      scope: null,
      selected: reveal && item ? item.id : null,
      camera: null,
    }
  }
  return { items, names, colors, time, ancestors, initial, c }
}
export type Model = ReturnType<typeof graph>
export function roots(m: Model, f: Frame) {
  if (!m.time && m.c.data.reader) {
    // Reader levels are contiguous within each branch.
    const source = f.scope ? descendants(m.items.get(f.scope)!) : [...m.items.values()]
    return source.filter((n) => n.level === f.from)
  }
  return [...m.items.values()].filter((n) => {
    if (n.level < f.from) return false
    const parents = m.ancestors(n)
    return (
      (!f.scope || n.id === f.scope || parents.some((p) => p.id === f.scope)) &&
      !parents.some((p) => p.level >= f.from)
    )
  })
}
export function descendants(n: Item): Item[] {
  const branch = [],
    stack = [n]
  while (stack.length) {
    const item = stack.pop()!
    branch.push(item)
    for (let i = item.children.length - 1; i >= 0; i--) stack.push(item.children[i])
  }
  return branch
}
export type Box = {
  n: Item
  x: number
  y: number
  w: number
  h: number
  bar?: boolean
}
export type Edge = { path: string; ref: boolean; label: string }
export function layout(m: Model, f: Frame) {
  const boxes: Box[] = [],
    edges: Edge[] = [],
    leaves: Item[] = []
  const open = new Set(f.open)
  const starts = roots(m, f)
  let height = 10,
    width = 0
  if (!m.time) {
    const compact = m.c.data.schema === 2
    function visit(root: Item) {
      // Post-order layout without using a JS call frame per academic level.
      const stack = [{ n: root, children: [] as Box[] }]
      while (stack.length) {
        const { n, children } = stack.at(-1)!
        const child = open.has(n.id) && n.children[children.length]
        if (child) {
          stack.push({ n: child, children: [] })
          continue
        }
        stack.pop()
        const x = compact ? 10 + stack.length * 184 : 10 + (n.level - f.from) * 174,
          w = compact ? 152 : n.level === 3 ? 242 : 142
        const y = children.length ? (children[0].y + children.at(-1)!.y) / 2 : height
        if (!children.length) {
          height += 53
          leaves.push(n)
        }
        width = Math.max(width, x + w + 10)
        for (const b of children)
          edges.push({
            path: `M${x + w} ${y + 21} H${x + w + 16} V${b.y + 21} H${b.x}`,
            ref: false,
            label: n.title + " ／ " + b.n.title,
          })
        const box = { n, x, y, w, h: 42 }
        boxes.push(box)
        stack.at(-1)?.children.push(box)
      }
    }
    // Pack unconnected roots into rows. Expanded branches get their own
    // rows and only consume horizontal space for actual parent-child steps.
    let col = 0
    for (const n of starts) {
      if (!compact || (open.has(n.id) && n.children.length)) {
        if (col) height += 53
        col = 0
        visit(n)
      } else {
        boxes.push({ n, x: 10 + col * 162, y: height, w: 152, h: 42 })
        leaves.push(n)
        width = Math.max(width, 10 + ++col * 162)
        if (col === 3) {
          height += 53
          col = 0
        }
      }
    }
    if (col) height += 53
  } else {
    const bars: Item[] = []
    function visit(n: Item) {
      if (open.has(n.id) && n.children.length) {
        bars.push(n)
        n.children.forEach(visit)
      } else leaves.push(n)
    }
    starts.forEach(visit)
    const flow = flowLayout(m.c, leaves, bars, boxes, edges)
    width = flow.width
    height = flow.height
  }
  const levels = new Set(leaves.map((n) => n.level))
  return {
    width: Math.max(width, 1),
    height,
    boxes,
    edges,
    last: levels.size === 1 ? leaves[0].level : -1,
  }
}
