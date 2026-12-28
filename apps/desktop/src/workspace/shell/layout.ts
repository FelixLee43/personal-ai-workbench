import type {
  BoardSummary,
  Clip,
  ClusterMarks,
  Fields,
  ResearchData,
  ResearchNode,
  View,
} from "../api"

export type Tab = { id: string; view: View; pinned: boolean; state: Fields }
export type Group = { id: string; tabs: Tab[]; current: string }
export type Split = {
  id: string
  axis: "x" | "y"
  ratio: number
  a: Tree
  b: Tree
}
export type Tree = Group | Split
export type Layout = {
  root: Tree
  max: string | null
  // Board references in this window include their legacy storage scope.
  collection?: true
  sidebar?: { open: boolean; width: number }
  clusterMarks?: ClusterMarks
}
export type Side = "left" | "right" | "top" | "bottom" | "center"
export type Card = {
  id: string
  clip: Clip
  memo: boolean
  x: number
  y: number
  w: number
  h: number
}
export type Board = BoardSummary & { cards: Card[] }
export type Boards = { list: Board[] }

export const uid = () => crypto.randomUUID()
export const tab = (view: View, pinned = false, state: Fields = {}): Tab => ({
  id: uid(),
  view,
  pinned,
  state,
})
const group = (...tabs: Tab[]): Group => ({ id: uid(), tabs, current: tabs[0].id })
const split = (axis: Split["axis"], a: Tree, b: Tree, ratio = 0.5): Split => ({
  id: uid(),
  axis,
  a,
  b,
  ratio,
})
export const card = (clip: Clip, x: number, y: number, memo = false): Card => ({
  id: uid(),
  clip: { ...clip },
  x,
  y,
  w: 274,
  h: 170,
  memo,
})
export const note = (name: string): Clip => ({
  kind: "note",
  title: "便笺",
  sourceId: uid(),
  source: name,
  projectId: null,
  version: "1",
  text: "",
})

export const graphKinds = ["cluster", "timeline", "tree"] as const
// Keep the persisted tree key so existing tabs open in the research list.
export const graphTitles = { cluster: "科研星团", timeline: "时间脉络", tree: "研究列表" }

export function initialLayout(
  { initial: i, schema, studyTitle }: ResearchData,
  projectId: string | null = null,
): Layout {
  const graphs = group(
    ...graphKinds
      .filter((kind) => schema === 2 || !projectId || kind !== "cluster")
      .map((kind) => tab({ kind })),
  )
  const start = i.questionId ?? projectId
  const read = group(start ? tab({ kind: "read", nodeId: start }) : tab({ kind: "blank" }))
  const board = group(tab({ kind: "board", boardId: i.boardId }))
  const work = studyTitle
    ? split("x", split("y", graphs, board, 0.62), read, 0.45)
    : split("x", split("y", graphs, read, 0.43), board, 0.6)
  return {
    root: i.roleId
      ? split("x", group(tab({ kind: "chat", roleId: i.roleId }, true)), work, 0.245)
      : work,
    max: null,
  }
}
export function initialBoards(data: ResearchData): Boards {
  const name = "讨论面板 1"
  const x = data.materials.find((m) => m.sourceId === data.initial.materialId)
  const cards = x
    ? [card(x, 16, 16), card(note(name), 16, 206, true)]
    : [card(note(name), 16, 16, true)]
  return {
    list: [{ id: data.initial.boardId, name, cards }],
  }
}

export const groups = (n: Tree): Group[] => ("tabs" in n ? [n] : [...groups(n.a), ...groups(n.b)])
export const owner = (n: Tree, id: string) => groups(n).find((g) => g.tabs.some((t) => t.id === id))
export const current = (g: Group) => g.tabs.find((t) => t.id === g.current)!
export function minimum(n: Tree): [number, number] {
  if ("tabs" in n) return [232, 170]
  const [w, h] = minimum(n.a),
    [u, v] = minimum(n.b)
  return n.axis === "x" ? [w + u + 6, Math.max(h, v)] : [Math.max(w, u), h + v + 6]
}

// Copy containers only. Unchanged panes keep their view and state identities.
export function draft(n: Tree): Tree {
  return "tabs" in n ? { ...n, tabs: [...n.tabs] } : { ...n, a: draft(n.a), b: draft(n.b) }
}
function prune(n: Tree): Tree | null {
  if ("tabs" in n) return n.tabs.length ? n : null
  const a = prune(n.a),
    b = prune(n.b)
  return a && b ? { ...n, a, b } : (a ?? b)
}
export function remove(l: Layout, id: string) {
  const g = owner(l.root, id)
  if (!g) return
  const i = g.tabs.findIndex((t) => t.id === id)
  g.tabs.splice(i, 1)
  if (g.current === id) g.current = g.tabs[Math.max(0, i - 1)]?.id ?? ""
  if (!g.tabs.length && l.max === g.id) l.max = null
  l.root = prune(l.root) ?? g
}
export function activate(l: Layout, g: Group, id: string) {
  g.current = id
  if (l.max !== g.id) l.max = null
}

// Keep only the removed tabs and the former split location. Never roll back
// changes to the other groups, the board or the conversation on reopen.
export type Closed = {
  groupId: string
  tabs: Tab[]
  index: number
  selected: string
  split?: {
    sibling: string
    axis: Split["axis"]
    first: boolean
    ratio: number
  }
}
export function closing(root: Tree, g: Group, single?: Tab): Closed | undefined {
  const tabs = single ? [single] : g.tabs
  if (!tabs.length || tabs.some((t) => t.pinned)) return
  const item: Closed = {
    groupId: g.id,
    tabs,
    index: single ? g.tabs.indexOf(single) : 0,
    selected: single?.id ?? g.current,
  }
  function locate(n: Tree): Closed["split"] {
    if ("tabs" in n) return
    const first = n.a.id === g.id
    if (first || n.b.id === g.id)
      return { sibling: (first ? n.b : n.a).id, axis: n.axis, first, ratio: n.ratio }
    return locate(n.a) ?? locate(n.b)
  }
  if (tabs.length === g.tabs.length) item.split = locate(root)
  return item
}
export function reopen(l: Layout, item: Closed, destination: string) {
  const existing = groups(l.root).find((g) => g.id === item.groupId)
  const site = item.split
  if (!existing && site) {
    let found = false
    const { sibling, first, axis, ratio } = site
    function insert(n: Tree): Tree {
      if (n.id === sibling) {
        found = true
        const restored: Group = { id: item.groupId, tabs: [...item.tabs], current: item.selected }
        return first ? split(axis, restored, n, ratio) : split(axis, n, restored, ratio)
      }
      if ("tabs" in n) return n
      return { ...n, a: insert(n.a), b: insert(n.b) }
    }
    l.root = insert(l.root)
    if (found) {
      l.max = null
      return
    }
  }
  const target = existing ?? groups(l.root).find((g) => g.id === destination) ?? groups(l.root)[0]
  target.tabs.splice(Math.min(item.index, target.tabs.length), 0, ...item.tabs)
  activate(l, target, item.selected)
}
export function dock(l: Layout, t: Tab, dest: string, side: Side = "center", before?: string) {
  const g = groups(l.root).find((x) => x.id === dest)
  if (!g || before === t.id) return
  const source = owner(l.root, t.id)
  if (source === g && g.tabs.length === 1) return
  remove(l, t.id)
  if (side === "center") {
    if (
      source &&
      source !== g &&
      g.tabs.length === 1 &&
      g.tabs[0].view.kind === "blank" &&
      !g.tabs[0].pinned
    )
      g.tabs.splice(0, 1)
    const i = g.tabs.findIndex((v) => v.id === before)
    g.tabs.splice(i < 0 ? g.tabs.length : i, 0, t)
    activate(l, g, t.id)
  } else {
    if (g.tabs.length === 0) {
      const blank = tab({ kind: "blank" })
      g.tabs.push(blank)
      g.current = blank.id
    }
    const other = group(t),
      first = side === "left" || side === "top"
    const replace = (n: Tree): Tree =>
      "tabs" in n
        ? n === g
          ? split(
              side === "left" || side === "right" ? "x" : "y",
              first ? other : g,
              first ? g : other,
            )
          : n
        : { ...n, a: replace(n.a), b: replace(n.b) }
    l.root = replace(l.root)
    l.max = null
  }
}
export function matching(v: View, w: View) {
  switch (v.kind) {
    case "papers":
      return w.kind === "papers" && v.revealId === w.revealId
    case "assets":
      return (
        w.kind === "assets" &&
        v.studyId === w.studyId &&
        v.revealId === w.revealId &&
        v.material?.id === w.material?.id &&
        v.material?.catalog === w.material?.catalog
      )
    case "cluster":
      // A second cluster is an independent camera, even in the same directory.
      return false
    case "blank":
      return false
    case "board":
      return w.kind === "board" && v.boardId === w.boardId
    case "chat":
      return w.kind === "chat" && v.roleId === w.roleId
    case "read":
      return w.kind === "read" && v.nodeId === w.nodeId
    case "file":
      return w.kind === "file" && v.fileId === w.fileId
    case "source":
      return w.kind === "source" && JSON.stringify(v.clip) === JSON.stringify(w.clip)
    default:
      return v.kind === w.kind && !v.revealId
  }
}
export function entryName(node: ResearchNode, compact = false) {
  const name = compact ? (node.shortTitle ?? node.title) : node.title
  const status = node.status === "proposal" ? "提议 · " : ""
  return status + name
}
export function title(v: View, data: ResearchData, boards: Boards) {
  switch (v.kind) {
    case "papers":
      return "文献库"
    case "blank":
      return "空白页"
    case "assets":
      return "科研资产"
    case "cluster":
    case "timeline":
    case "tree":
      return graphTitles[v.kind]
    case "board":
      return boards.list.find((b) => b.id === v.boardId)?.name ?? "面板未保存"
    case "file":
      return v.name
    case "chat":
      return data.roles.find((r) => r.id === v.roleId)?.name ?? "未知角色"
    case "read": {
      const node = data.nodes.find((n) => n.id === v.nodeId)
      return node ? entryName(node) : v.nodeId
    }
    case "source":
      return v.clip.title + (v.clip.excerpt ? " · 选段" : "")
  }
}

// A source opened from transient conversation text or a board note lives in memory only.
export function windowData(l: Layout): Fields {
  const copy = { ...l, root: draft(l.root) }
  for (const g of groups(copy.root)) {
    g.tabs = g.tabs.map((t) => {
      if (t.view.kind !== "timeline" && t.view.kind !== "tree") return t
      const scene = t.state
      if (!record(scene.current)) return t
      const frame = (v: Fields) => ({ ...(v.current as Fields), selected: null })
      const prev = scene.before as Fields | null
      // Keep the view and the way back from a focused branch, not every interaction.
      return {
        ...t,
        state: {
          ...(t.view.kind === "timeline" && scene.follow === true ? { follow: true } : {}),
          current: frame(scene),
          undo: [],
          before: prev ? { current: frame(prev), undo: [] } : null,
        },
      }
    })
    for (const t of [...g.tabs])
      if (t.view.kind === "source" && ["message", "note"].includes(t.view.clip.kind))
        remove(copy, t.id)
  }
  return copy
}

const str = (s: unknown) => typeof s === "string"
const record = (s: unknown) => !!s && typeof s === "object" && !Array.isArray(s)
const validClip = (c: Clip) =>
  record(c) &&
  (c.annotationId === undefined || str(c.annotationId)) &&
  [c.sourceId, c.title, c.text, c.source, c.version].every(str) &&
  (c.projectId === null || str(c.projectId)) &&
  ["node", "event", "material", "message", "note", "file"].includes(c.kind)
function validView(v: View) {
  if (!record(v)) return false
  switch (v.kind) {
    case "papers":
      return (
        v.revealId === undefined ||
        (str(v.revealId) &&
          /^[A-Za-z0-9_-]+(?:@\d+(?:@-?[\d.]+(?:,-?[\d.]+){3})?)?$/.test(v.revealId))
      )
    case "blank":
      return true
    case "assets":
      return (
        (v.material === undefined ||
          (record(v.material) &&
            str(v.material.id) &&
            str(v.material.catalog) &&
            !v.studyId &&
            !v.revealId)) &&
        (v.studyId === undefined || str(v.studyId)) &&
        (v.revealId === undefined || (str(v.revealId) && /^A[0-9]{4,}$/.test(v.revealId)))
      )
    case "timeline":
    case "tree":
      return v.revealId === undefined || str(v.revealId)
    case "cluster":
      return (
        (v.revealId === undefined || str(v.revealId)) &&
        (v.viaProjectId === undefined || str(v.viaProjectId)) &&
        (v.locateOnly === undefined || typeof v.locateOnly === "boolean")
      )
    case "read":
      return str(v.nodeId) && (v.eventId === undefined || str(v.eventId))
    case "file":
      return (
        str(v.name) &&
        str(v.fileId) &&
        (v.origin === undefined ||
          (record(v.origin) && str(v.origin.id) && str(v.origin.path) && str(v.version)))
      )
    case "source":
      return validClip(v.clip)
    case "board":
      return str(v.boardId)
    case "chat":
      return str(v.roleId)
    default:
      return false
  }
}
function unique() {
  const seen = new Set<string>()
  return (id: string) => str(id) && !!id && !seen.has(id) && !!seen.add(id)
}
export function readLayout(f: Fields): Layout {
  const l = f as Layout,
    check = unique()
  function valid(n: Tree): boolean {
    if (!record(n) || !check(n.id)) return false
    if ("tabs" in n)
      return (
        Array.isArray(n.tabs) &&
        n.tabs.every(
          (t) =>
            check(t.id) && typeof t.pinned === "boolean" && record(t.state) && validView(t.view),
        ) &&
        (!!current(n) || (n === l.root && !n.tabs.length && n.current === ""))
      )
    return (
      ["x", "y"].includes(n.axis) &&
      Number.isFinite(n.ratio) &&
      n.ratio > 0 &&
      n.ratio < 1 &&
      valid(n.a) &&
      valid(n.b)
    )
  }
  if (
    l.sidebar !== undefined &&
    (!record(l.sidebar) ||
      typeof l.sidebar.open !== "boolean" ||
      !Number.isFinite(l.sidebar.width) ||
      l.sidebar.width < 160 ||
      l.sidebar.width > 420)
  )
    throw Error("侧栏设置无效")
  if (!valid(l.root) || (l.max !== null && !groups(l.root).some((g) => g.id === l.max)))
    throw Error("窗口现场格式无效")
  // Old reading tabs can carry a route hint. Keep their independent panes and scroll positions.
  const root = draft(l.root)
  for (const g of groups(root))
    g.tabs = g.tabs.map((t) =>
      t.view.kind === "read" ? { ...t, view: { kind: "read", nodeId: t.view.nodeId } } : t,
    )
  return { ...l, root }
}
export function readBoards(f: Fields): Boards {
  const boards = f as Boards,
    check = unique()
  if (
    !Array.isArray(boards.list) ||
    !boards.list.length ||
    !boards.list.every(
      (b) =>
        check(b.id) &&
        str(b.name) &&
        (b.nodeIds === undefined ||
          (Array.isArray(b.nodeIds) &&
            b.nodeIds.every(str) &&
            new Set(b.nodeIds).size === b.nodeIds.length)) &&
        Array.isArray(b.cards) &&
        b.cards.every(
          (c) =>
            check(c.id) &&
            typeof c.memo === "boolean" &&
            validClip(c.clip) &&
            [c.x, c.y, c.w, c.h].every(Number.isFinite) &&
            c.x >= 0 &&
            c.y >= 0 &&
            c.w > 0 &&
            c.h > 0,
        ),
    )
  )
    throw Error("面板格式无效")
  return boards
}
