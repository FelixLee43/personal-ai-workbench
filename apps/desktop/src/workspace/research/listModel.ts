import type { Fields, ResearchNode } from "../api"
import { formalLevels, type Catalog } from "./data"

export const modes = {
  hierarchy: "按归属",
  region: "按星域",
  form: "按研究性质",
  owner: "按负责人",
  recent: "最近更新",
  flat: "全部平铺",
}
export const columns = {
  form: "研究性质",
  summary: "当前判断",
  parent: "上级研究",
  owner: "负责人",
  region: "所属星域",
  events: "进展记录",
  links: "关联研究",
  updated: "文件更新",
}
export type Mode = keyof typeof modes
export type Column = keyof typeof columns
export const columnKeys = Object.keys(columns) as Column[]
export const modeKeys = Object.keys(modes) as Mode[]
export const sorts = {
  default: "默认顺序",
  name: "研究名称",
  updated: "文件更新",
  events: "进展记录",
  links: "关联研究",
}
export type Sort = keyof typeof sorts
export type ListState = {
  listVersion: 1
  mode: Mode
  query: string
  filter: "all" | "proposal" | "current" | "events"
  visible: Column[]
  sort: Sort
  descending: boolean
  from: number
  depth: number
  exceptions: string[]
  groups: string[]
  focus: string
  selected: string
  scroll: number
}
export const shortName = (n: ResearchNode) => n.shortTitle || n.title
const kindNames = { project: "项目", topic: "课题", direction: "方向", question: "研究问题" }
const byName = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" })
const date = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})
const earlier = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})
function modified(time: number | undefined) {
  if (time === undefined) return ""
  return (new Date(time).getFullYear() === new Date().getFullYear() ? date : earlier).format(time)
}

// One record per research object. Neither a second entrance nor a citation changes parentage.
export function listModel(c: Catalog) {
  const { data, nodes } = c
  const levels = formalLevels(nodes)
  const names = new Map(data.roles.map((r) => [r.id, r.name]))
  const regions = new Map<string, string[]>()
  const relations = new Map<string, Set<string>>()
  const events = new Map<string, number>()
  const children = new Map<string | null, string[]>()
  for (const r of data.sky?.regions ?? [])
    for (const id of r.nodeIds) {
      const a = regions.get(id) ?? []
      a.push(r.title)
      regions.set(id, a)
    }
  for (const id of data.sky?.looseNodeIds ?? []) regions.set(id, ["域外研究"])
  for (const event of data.events)
    events.set(event.questionId, (events.get(event.questionId) ?? 0) + 1)
  function pair(a: string, b: string) {
    if (a === b || !levels.has(a) || !levels.has(b)) return
    for (const [id, other] of [
      [a, b],
      [b, a],
    ]) {
      const refs = relations.get(id) ?? new Set<string>()
      refs.add(other)
      relations.set(id, refs)
    }
  }
  for (const rel of data.relations ?? [])
    if (rel.kind === "participates") pair(rel.projectId, rel.nodeId)
  for (const rel of data.reader?.relations ?? [])
    if (rel.kind === "participates") pair(rel.fromId, rel.target)
  for (const n of nodes.values()) {
    if (!levels.has(n.id)) continue
    const siblings = children.get(n.parentId) ?? []
    siblings.push(n.id)
    children.set(n.parentId, siblings)
    for (const id of n.relatedIds ?? []) pair(n.id, id)
  }
  let max = 0
  const rows = new Map<string, Row>()
  for (const n of nodes.values()) {
    const level = levels.get(n.id)
    if (level === undefined) continue
    max = Math.max(level, max)
    const parent = n.parentId ? shortName(nodes.get(n.parentId)!) : ""
    const form = n.form ?? kindNames[n.kind]
    const owner = n.reader?.owner || (n.roleId && names.get(n.roleId)) || ""
    // A combined label keeps a multi-region object in a single row.
    const region = regions.get(n.id)?.join(" / ") ?? ""
    const title = shortName(n)
    const time = n.modifiedAt
    const cells = {
      form,
      owner,
      parent,
      region,
      summary: n.summary,
      events: events.has(n.id) ? String(events.get(n.id)) : "",
      links: relations.has(n.id) ? String(relations.get(n.id)!.size) : "",
      updated: modified(time),
    }
    const search = [
      n.id,
      title,
      n.title,
      n.summary,
      owner,
      form,
      region,
      parent,
      n.status === "proposal" ? "提议" : "",
    ]
      .join(" ")
      .toLowerCase()
    rows.set(n.id, { node: n, title, level, cells, search, children: children.get(n.id) ?? [] })
  }
  return {
    rows,
    max,
    hasTime: [...rows.values()].some((r) => r.node.modifiedAt !== undefined),
    hasRegions: regions.size > 0,
  }
}
export type Row = {
  node: ResearchNode
  title: string
  level: number
  cells: Record<Column, string>
  search: string
  children: string[]
}
export type Model = ReturnType<typeof listModel>
export type Line =
  | { kind: "group"; id: string; name: string; count: number; open: boolean }
  | { kind: "row"; row: Row; indent: number; context: boolean; open?: boolean }

const nonnegative = (s: unknown) =>
  typeof s === "number" && Number.isFinite(s) && s >= 0 ? Math.floor(s) : 0
const strings = (s: unknown) =>
  Array.isArray(s) ? s.filter((v): v is string => typeof v === "string") : []
export function listState(raw: Fields, model: Model, reveal?: string): ListState {
  // Keep an old graph's branch and expansion choices, never its pixel coordinates.
  const old =
    raw.current && typeof raw.current === "object" && !Array.isArray(raw.current) ? raw.current : {}
  const saved = raw.listVersion === 1 ? raw : {}
  const valid = (id: unknown) => (typeof id === "string" && model.rows.has(id) ? id : "")
  const mode = modeKeys.find((k) => k === saved.mode) ?? "hierarchy"
  const visible = columnKeys.filter((k) => strings(saved.visible).includes(k))
  const legacy = raw.listVersion !== 1 && Array.isArray(old.open)
  const from = Math.min(nonnegative(saved.from ?? old.from), model.max)
  return {
    listVersion: 1,
    mode:
      (mode === "recent" && !model.hasTime) || (mode === "region" && !model.hasRegions)
        ? "hierarchy"
        : mode,
    query: typeof saved.query === "string" ? saved.query : "",
    visible: Array.isArray(saved.visible) ? visible : ["form", "summary"],
    filter:
      saved.filter === "proposal" || saved.filter === "current" || saved.filter === "events"
        ? saved.filter
        : "all",
    sort:
      typeof saved.sort === "string" && Object.hasOwn(sorts, saved.sort)
        ? (saved.sort as Sort)
        : "default",
    descending: saved.descending === true,
    from,
    depth: legacy
      ? from
      : saved.depth === undefined || saved.depth === -1
        ? -1
        : Math.max(from, Math.min(model.max, nonnegative(saved.depth))),
    exceptions: strings(legacy ? old.open : saved.exceptions).filter((id) => valid(id)),
    groups: strings(saved.groups),
    focus: valid(saved.focus ?? old.scope),
    selected: valid(saved.selected ?? old.selected ?? reveal),
    scroll: nonnegative(saved.scroll),
  }
}

export function listLines(model: Model, s: ListState) {
  const hierarchy = s.mode === "hierarchy"
  const sort = s.mode === "recent" ? "updated" : s.sort
  const desc = s.mode === "recent" || s.descending
  const compare = (a: Row, b: Row) => {
    if (sort === "default") return 0
    if (sort === "name") return byName.compare(a.title, b.title) * (desc ? -1 : 1)
    if (sort === "updated" && (a.node.modifiedAt === undefined || b.node.modifiedAt === undefined))
      return Number(a.node.modifiedAt === undefined) - Number(b.node.modifiedAt === undefined)
    const number = (r: Row) => (sort === "updated" ? r.node.modifiedAt! : Number(r.cells[sort]))
    return (number(a) - number(b)) * (desc ? -1 : 1)
  }
  const focus = model.rows.get(s.focus)
  const descendants = new Set<string>()
  if (focus) {
    const pending = [focus.node.id]
    while (pending.length) {
      const id = pending.pop()!
      descendants.add(id)
      for (const child of model.rows.get(id)!.children) pending.push(child)
    }
  }
  const from = hierarchy ? (focus?.level ?? s.from) : 0
  const words = s.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = new Set<string>()
  const included = new Set<string>()
  for (const row of model.rows.values()) {
    const n = row.node
    if (row.level < from || (focus && !descendants.has(n.id))) continue
    if (
      (s.filter === "proposal" && n.status !== "proposal") ||
      (s.filter === "current" && n.status === "proposal") ||
      (s.filter === "events" && !row.cells.events)
    )
      continue
    if (!words.every((w) => row.search.includes(w))) continue
    matches.add(n.id)
    let cursor: Row | undefined = row
    while (cursor && cursor.level >= from && !included.has(cursor.node.id)) {
      included.add(cursor.node.id)
      cursor = hierarchy && cursor.node.parentId ? model.rows.get(cursor.node.parentId) : undefined
    }
  }
  const lines: Line[] = []
  const all = [...model.rows.values()].filter((r) => included.has(r.node.id))
  if (hierarchy) {
    const exceptions = new Set(s.exceptions)
    const stack = all
      .filter((r) => r.level === from)
      .sort(compare)
      .reverse()
    while (stack.length) {
      const row = stack.pop()!
      const id = row.node.id
      const children = row.children
        .filter((id) => included.has(id))
        .map((id) => model.rows.get(id)!)
        .sort(compare)
      const open = (s.depth === -1 || row.level < s.depth) !== exceptions.has(id)
      lines.push({
        kind: "row",
        row,
        indent: row.level - from,
        context: !matches.has(id),
        open: children.length ? open : undefined,
      })
      if (open) for (let i = children.length - 1; i >= 0; i--) stack.push(children[i])
    }
  } else if (s.mode === "form" || s.mode === "region" || s.mode === "owner") {
    const groups = new Map<string, Row[]>()
    for (const row of all) {
      const key =
        row.cells[s.mode] ||
        (s.mode === "owner" ? "未登记负责人" : s.mode === "region" ? "未指定星域" : "未注明性质")
      const batch = groups.get(key) ?? []
      batch.push(row)
      groups.set(key, batch)
    }
    const folded = new Set(s.groups)
    for (const [name, batch] of groups) {
      const id = s.mode + "|" + name
      const open = !folded.has(id)
      lines.push({ kind: "group", id, name, count: batch.length, open })
      if (open)
        for (const row of batch.sort(compare))
          lines.push({ kind: "row", row, indent: 0, context: false })
    }
  } else
    for (const row of all.sort(compare)) lines.push({ kind: "row", row, indent: 0, context: false })
  return { lines, matches: matches.size }
}
