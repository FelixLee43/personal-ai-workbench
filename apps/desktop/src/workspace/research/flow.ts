import type { Catalog } from "./data"
import type { Item, Box, Edge } from "./graph"
import { projectName } from "./labels"

// A stage follows one uninterrupted path. Forks, joins and project changes
// start new stages. Within a stage, each change of question starts a branch.
export function addHistory(c: Catalog, items: Map<string, Item>) {
  const next = new Map<string, number>()
  for (const link of c.links)
    if (link.relation === "continues") {
      next.set(link.from.id, (next.get(link.from.id) ?? 0) + 1)
    }
  const stage = new Map<string, string>()
  const branch = new Map<string, string>()
  function group(level: number, first: string) {
    let id = JSON.stringify([level, first])
    while (c.byEvent.has(id)) id = "_" + id
    return id
  }
  for (const e of c.events) {
    const question = c.nodes.get(e.questionId)!
    const project = c.data.reader
      ? ""
      : (c.data.studyTitle && question.parentId && c.nodes.get(question.parentId)?.shortTitle) ||
        projectName(c, e.projectId, true)
    const subject = question.shortTitle ?? question.title.split("　")[0]
    const prev = e.previous.filter((l) => l.relation === "continues")
    const parent = prev.length === 1 ? c.byEvent.get(prev[0].id) : undefined
    const follows = parent && parent.projectId === e.projectId && next.get(parent.id) === 1
    const s = follows ? stage.get(parent.id)! : group(0, e.id)
    const b =
      follows && parent.questionId === e.questionId ? branch.get(parent.id)! : group(1, e.id)
    stage.set(e.id, s)
    branch.set(e.id, b)
    for (const id of [s, b]) {
      const level = id === s ? 0 : 1
      let n = items.get(id)
      if (!n) {
        n = {
          id,
          parent: level === 0 ? null : s,
          title: e.title,
          info: "",
          project: e.projectId ?? e.questionId,
          level,
          children: [],
          first: e.period,
          last: e.period,
          members: [],
        }
        items.set(id, n)
      }
      n.members.push(e)
      n.last = e.period
      n.title = level === 0 ? n.members[0].title : e.title
      n.info =
        (project ? project + " · " : "") +
        (level === 0 ? "阶段" : subject) +
        " · " +
        n.members.length +
        " 项"
    }
    items.set(e.id, {
      id: e.id,
      parent: b,
      title: e.title,
      info: c.data.studyTitle ? subject : project + " · " + subject,
      project: e.projectId ?? e.questionId,
      level: 2,
      children: [],
      first: e.period,
      last: e.period,
      members: [e],
      clip: c.eventClip(e),
    })
  }
}

type Point = {
  box: Box
  incoming: Point[]
  outgoing: Point[]
  lane: number
  bars: Item[]
}
type Link = { a: Point; b: Point; ref: boolean; label: string }

// Build paths from causal links only. References may run backwards on the
// canvas and never force unrelated research to move into a shared column.
export function flowLayout(
  c: Catalog,
  leaves: Item[],
  expanded: Item[],
  boxes: Box[],
  edges: Edge[],
) {
  const points: Point[] = [],
    anchor = new Map<string, Point>()
  for (const n of leaves) {
    const w = Math.min(
      220,
      Math.max(c.data.schema === 2 ? 176 : 140, Array.from(n.title).length * 15 + 48),
    )
    const p: Point = {
      box: { n, x: 0, y: 0, w, h: 56 },
      incoming: [],
      outgoing: [],
      lane: -1,
      bars: [],
    }
    points.push(p)
    for (const e of n.members) anchor.set(e.id, p)
  }
  for (const n of expanded) anchor.get(n.members[0].id)?.bars.push(n)
  const links = new Map<string, Link>()
  for (const { from, to, relation } of c.links) {
    const a = anchor.get(from.id),
      b = anchor.get(to.id)
    if (!a || !b || a === b) continue
    const ref = relation === "reference"
    const key = JSON.stringify([a.box.n.id, b.box.n.id, ref])
    const keyField = c.data.schema === 2 ? "title" : "id"
    const label = from[keyField] + (ref ? " 旁证 " : " 承接至 ") + to[keyField]
    const prior = links.get(key)
    if (prior) {
      prior.label += "、" + label
      continue
    }
    links.set(key, { a, b, ref, label })
    if (!ref) {
      a.outgoing.push(b)
      b.incoming.push(a)
    }
  }

  // An unbranched path shares a baseline. At joins follow the first predecessor;
  // the other inputs still have their own visible arrows.
  points.sort((a, b) => a.box.n.first - b.box.n.first)
  let rows = 0
  const starts = points.filter((p) => !p.incoming.length)
  for (const start of starts) {
    const stack = [start]
    while (stack.length) {
      const p = stack.pop()!
      if (p.lane < 0) p.lane = rows++
      const children = p.outgoing.filter((v) => v.incoming[0] === p)
      if (children.length) children[0].lane = p.lane
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i])
    }
  }
  const top = Array<number>(rows).fill(0)
  for (const p of points) top[p.lane] = Math.max(top[p.lane], p.bars.length * 27)
  let height = 12,
    width = 0
  const y = top.map((offset, i) => {
    height += offset + (i ? 34 : 0)
    const pos = height
    height += 56
    return pos
  })
  for (const p of points) {
    const v = p.box
    const turn = p.incoming[0]
    const order = turn ? turn.outgoing.indexOf(p) : starts.indexOf(p)
    const gap = turn
      ? Math.max(
          ...p.incoming.map(
            (a) =>
              a.box.x +
              a.box.w +
              (a.outgoing.length > 1 || p.incoming.length > 1
                ? 64
                : a.box.n.members.at(-1)?.questionId !== v.n.members[0].questionId
                  ? 57
                  : 40),
          ),
        )
      : 14
    v.x = gap + Math.max(0, order) * (turn ? 23 : 37)
    const fan = p.outgoing.filter((a) => a.incoming[0] === p)
    const fork = fan.length > 1
    v.y = y[p.lane] + (fork ? 22 : p.incoming.length > 1 && !p.outgoing.length ? 20 : 0)
    // Keep short labels for expanded groups close to their own first event.
    p.bars.forEach((n, i) =>
      boxes.push({ n, bar: true, x: v.x, y: v.y - (p.bars.length - i) * 27, w: v.w, h: 23 }),
    )
    boxes.push(v)
    width = Math.max(width, v.x + v.w + 14)
    height = Math.max(height, v.y + v.h)
  }
  for (const { a, b, ref, label } of links.values()) {
    const s = a.box,
      t = b.box
    let path: string
    if (ref) {
      const down = t.y > s.y
      const start = s.x + s.w * 0.54,
        end = t.x + t.w * 0.42
      const sy = s.y + (down || a.lane === b.lane ? s.h : -a.bars.length * 27)
      const ty = t.y + (down ? -b.bars.length * 27 : t.h)
      const gy = a.lane === b.lane ? Math.max(s.y, t.y) + s.h + 18 : (sy + ty) / 2
      path = `M${start} ${sy} C${start} ${gy} ${end} ${gy} ${end} ${ty}`
      height = Math.max(height, gy + 4)
    } else {
      const x = s.x + s.w,
        u = t.x - 3
      const sy =
        s.y +
        s.h / 2 +
        (a.outgoing.indexOf(b) - (a.outgoing.length - 1) / 2) * Math.min(11, 40 / a.outgoing.length)
      const ty =
        t.y +
        t.h / 2 +
        (b.incoming.indexOf(a) - (b.incoming.length - 1) / 2) * Math.min(11, 40 / b.incoming.length)
      const bend = Math.min(55, (u - x) * 0.49)
      if (a.lane !== b.lane && u - x > 120) {
        // A shorter branch can join a longer one. Cross the intervening
        // cards in the gutter instead of drawing behind their labels.
        const upper = a.lane < b.lane ? s : t,
          lower = a.lane < b.lane ? b : a
        const via = (upper.y + upper.h + lower.box.y - lower.bars.length * 27) / 2
        path = `M${x} ${sy} C${x + 34} ${sy} ${x + 13} ${via} ${x + 41} ${via} H${u - 41} C${u - 13} ${via} ${u - 34} ${ty} ${u} ${ty}`
      } else path = `M${x} ${sy} C${x + bend} ${sy} ${u - bend} ${ty} ${u} ${ty}`
    }
    edges.push({ path, ref, label })
  }
  return { width: Math.max(1, width), height: height + 16 }
}
