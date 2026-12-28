import type {
  ClusterMarks,
  Fields,
  ResearchData,
  ScopeKey,
  Snapshot,
  WorkspaceStorage,
} from "../api"
import { readClusterMarks } from "../clusterState"
import { catalogKey } from "../research/data"
import type { WindowViews } from "./resume"
import {
  groups,
  initialBoards,
  initialLayout,
  readBoards,
  readLayout,
  windowData,
  type Board,
  type Boards,
  type Layout,
} from "./layout"

export type Directory = { key: ScopeKey; id: string | null; label: string }
export function directories(data: ResearchData): Directory[] {
  function key(id: string | null): ScopeKey {
    if (data.schema === 2) return catalogKey(data, id)
    if (id === null) return "abc:root"
    if (id === "A" || id === "B" || id === "C") return `abc:project:${id}`
    throw Error("未知的 ABC 项目")
  }
  const projects = data.nodes.filter((n) => n.kind === "project")
  return [
    { key: key(null), id: null, label: "总目录" },
    ...projects.map(({ id, title, shortTitle }) => ({
      key: key(id),
      id,
      label: shortTitle ?? title,
    })),
  ]
}

export type Content = { layout: Layout; boards: Boards }
type Part = { scope: Directory; snapshot: Snapshot }
export type Version = { value: Content; parts: Part[]; legacy?: boolean }

export function withMarks(layout: Layout, marks: ClusterMarks | undefined) {
  return layout.clusterMarks === marks ? layout : { ...layout, clusterMarks: marks }
}

// All new boards live at the root. An old project board stays in its original
// document, including its raw id, card ids, name and independent part revision.
// Escape the prefix even for an old root id that looks like a qualified id.
function prefix(scope: Directory) {
  return "~" + scope.id + ":"
}
function localId(scope: Directory, id: string) {
  if (scope.id) return prefix(scope) + id
  return id.startsWith("~") ? "~" + id : id
}
function belongs(scope: Directory, id: string) {
  return scope.id ? id.startsWith(prefix(scope)) : !id.startsWith("~") || id.startsWith("~~")
}
function original(scope: Directory, b: Board) {
  if (!b.id.startsWith("~")) return b
  return { ...b, id: b.id.slice(scope.id ? prefix(scope).length : 1) }
}
function localBoards(scope: Directory, fields: Fields) {
  return readBoards(fields).list.map((b) => ({ ...b, id: localId(scope, b.id) }))
}
function localLayout(scope: Directory, layout: Layout) {
  if (layout.collection) return layout
  for (const g of groups(layout.root))
    g.tabs = g.tabs.map((t) => {
      const v = t.view
      if (v.kind === "board") return { ...t, view: { ...v, boardId: localId(scope, v.boardId) } }
      if (scope.id && v.kind === "cluster" && !v.revealId && !t.state.scope)
        return { ...t, view: { ...v, revealId: scope.id } }
      return t
    })
  return { ...layout, collection: true as const }
}

// Qualifiers are display-only. Never persist them, infer ownership from clips,
// or silently turn old project membership into a research link.
export function displayBoards(boards: Boards, scopes: Directory[]): Boards {
  const used = new Set<string>()
  return {
    list: boards.list.map((b) => {
      const project = scopes.find((s) => s.id && belongs(s, b.id))
      const label =
        project && !b.name.startsWith(project.label + " · ")
          ? project.label + " · " + b.name
          : b.name
      let name = label
      for (let suffix = 2; used.has(name); suffix++) name = label + " (" + suffix + ")"
      used.add(name)
      return name === b.name ? b : { ...b, name }
    }),
  }
}

export function empty(data: ResearchData, root: Directory): Content {
  const roleId =
    data.schema === 1
      ? (data.roles.find((r) => r.projectId === null)?.id ?? data.initial.roleId)
      : data.initial.roleId
  const local = { ...data, initial: { ...data.initial, roleId, boardId: root.key + ":first" } }
  const boards = initialBoards(local)
  const b = boards.list[0]
  b.name = "总目录 · 讨论 1"
  // Two fresh windows must agree on the unchanged starter board when each
  // saves a different new board before there is a root document.
  for (const [i, c] of b.cards.entries()) {
    c.id = b.id + ":card:" + i
    if (c.memo) {
      c.clip.source = b.name
      c.clip.sourceId = b.id + ":note:" + i
    }
  }
  return { layout: { ...initialLayout(local), collection: true }, boards }
}

export async function load(
  storage: WorkspaceStorage,
  scopes: Directory[],
  seed: Content,
  nodeIds: ReadonlySet<string>,
  views?: WindowViews,
): Promise<Version> {
  const parts = await Promise.all(
    scopes.map(async (scope) => {
      const snapshot = await storage.read(scope.key)
      if (snapshot.key !== scope.key || (snapshot.body && snapshot.body.data.scope !== scope.key))
        throw Error("面板归属不匹配")
      return { scope, snapshot }
    }),
  )
  const root = scopes[0]
  const d = parts[0].snapshot.body?.data
  let marks = (d?.layout as Fields | undefined)?.clusterMarks
  let list = d ? localBoards(root, d.boards as Fields) : seed.boards.list
  let layout = views?.read(root.key)
  let legacy = false
  if (!layout && views?.last) {
    const project = scopes.find((s) => s.id && s.key === views.last)
    const last = project && views.read(project.key)
    if (last) layout = localLayout(project, last)
  }
  if (!layout && d && !d.partVersions) layout = readLayout(d.layout as Fields)
  // The earliest ABC pair is the fallback only until a scoped root exists.
  // Keep those source records intact, including on explicit save.
  if (!d && root.key === "abc:root") {
    const [window, boards] = await Promise.all([
      storage.read("abc:window:main"),
      storage.read("abc:boards"),
    ])
    if (window.body || boards.body) {
      legacy = true
      if (window.body) {
        layout ??= readLayout(window.body.data)
        marks = window.body.data.clusterMarks
      }
      list = boards.body ? localBoards(root, boards.body.data) : [{ ...list[0], id: "discussion" }]
    }
  }
  if (!layout) {
    layout = structuredClone(seed.layout)
    for (const g of groups(layout.root))
      for (const t of g.tabs) if (t.view.kind === "board") t.view.boardId = list[0].id
  }
  const redirects = (storage as WorkspaceStorage & { aliases?: Map<string, string> }).aliases
  if (redirects?.size)
    for (const group of groups(layout.root))
      for (const t of group.tabs) {
        const v = t.view
        if (v.kind === "board" && redirects.has(v.boardId)) v.boardId = redirects.get(v.boardId)!
      }
  const projects = parts
    .slice(1)
    .flatMap(({ scope, snapshot }) =>
      snapshot.body ? localBoards(scope, snapshot.body.data.boards as Fields) : [],
    )
  return {
    parts,
    legacy,
    value: {
      boards: { list: [...list, ...projects] },
      layout: withMarks(
        localLayout(root, layout),
        marks === undefined ? undefined : readClusterMarks(marks, nodeIds),
      ),
    },
  }
}

// Preserve unsent edits (also when a save overlaps another edit). Unchanged
// boards take the latest content from the server, including other windows' work.
export function rebase(sent: Content, live: Content, remote: Content): Content {
  const before = new Map(sent.boards.list.map((b) => [b.id, b]))
  const edits = new Map(
    live.boards.list.filter((b) => before.get(b.id) !== b).map((b) => [b.id, b]),
  )
  const layout =
    live.layout === sent.layout
      ? remote.layout
      : withMarks(
          live.layout,
          live.layout.clusterMarks === sent.layout.clusterMarks
            ? remote.layout.clusterMarks
            : live.layout.clusterMarks,
        )
  if (!edits.size) return layout === remote.layout ? remote : { ...remote, layout }
  const remaining = new Map(edits)
  const list = remote.boards.list.map((b) => {
    remaining.delete(b.id)
    return edits.get(b.id) ?? b
  })
  return { layout, boards: { list: [...list, ...remaining.values()] } }
}

function replacePart(boards: Boards, scope: Directory, next: Board[]): Boards {
  const rest = boards.list.filter((b) => !belongs(scope, b.id))
  if (!scope.id) return { list: [...next, ...rest] }
  const start = boards.list.findIndex((b) => belongs(scope, b.id))
  rest.splice(start < 0 ? rest.length : start, 0, ...next)
  return { list: rest }
}

// A save touching multiple legacy documents has multiple independent receipts.
// Advance each confirmed part immediately so later failures cannot make a retry
// overwrite an already merged board or claim the whole collection was saved.
export async function persist(
  storage: WorkspaceStorage,
  base: Version,
  sent: Content,
  explicit: boolean,
  nodeIds: ReadonlySet<string>,
  separateWindow: boolean,
  current: () => Content,
  advance: (base: Version, live: Content) => void,
) {
  const before = new Map(base.value.boards.list.map((b) => [b.id, b]))
  const changed = sent.boards.list.filter((b) => before.get(b.id) !== b)
  const marksChanged = base.value.layout.clusterMarks !== sent.layout.clusterMarks
  let saved = base
  if (separateWindow && !marksChanged && sent.layout !== base.value.layout) {
    const value = { ...base.value, layout: sent.layout }
    saved = { ...base, value }
    const live = current()
    advance(saved, live.boards === value.boards && live.layout === sent.layout ? value : live)
  }
  for (const part of base.parts) {
    const { scope, snapshot } = part
    const root = !scope.id
    const changes = changed.filter((b) => belongs(scope, b.id))
    const { revision, body } = snapshot
    const initialize = explicit && !revision && !changed.length
    const saveLayout = !separateWindow && sent.layout !== base.value.layout
    if (!changes.length && !(root && (marksChanged || initialize || saveLayout))) continue
    const key = scope.key
    const list = sent.boards.list.filter((b) => belongs(scope, b.id))
    const toRaw = (b: Board) => original(scope, b)
    const patch = separateWindow && !!storage.patch
    const result = patch
      ? await storage.patch!(
          key,
          revision,
          (revision ? changes : list).map(toRaw),
          root && (marksChanged || base.legacy) ? (sent.layout.clusterMarks ?? {}) : undefined,
        )
      : await storage.save(key, revision, {
          schema: 1,
          data: {
            ...body?.data,
            scope: key,
            layout: root ? windowData(sent.layout) : body!.data.layout,
            boards: { list: list.map(toRaw) },
          },
        })
    const d = result.body?.data
    if (
      result.key !== key ||
      !d ||
      d.scope !== key ||
      result.revision < revision ||
      (patch ? !d.partVersions : result.revision > revision + 1)
    )
      throw Error("画布回执不完整")
    const remote = localBoards(scope, d.boards as Fields)
    const versions = d.partVersions as Fields | undefined
    const live = current()
    const submitted = new Map(list.map((b) => [b.id, b]))
    if (versions && live !== sent) {
      const overlap = live.boards.list.some(
        (b) =>
          belongs(scope, b.id) &&
          submitted.get(b.id) !== b &&
          !changes.some((c) => c.id === b.id) &&
          Number(versions["board/" + toRaw(b).id]) > revision,
      )
      if (
        overlap ||
        (root &&
          !marksChanged &&
          live.layout.clusterMarks !== sent.layout.clusterMarks &&
          Number(versions.stars) > revision)
      )
        throw Error("stale · 保存期间另一窗口修改了相同内容，请读取对照")
    }
    const layout = root
      ? withMarks(
          sent.layout,
          patch
            ? readClusterMarks((d.layout as Fields).clusterMarks, nodeIds)
            : sent.layout.clusterMarks,
        )
      : saved.value.layout
    const acknowledged = {
      layout: root ? sent.layout : saved.value.layout,
      boards: replacePart(saved.value.boards, scope, list),
    }
    saved = {
      parts: saved.parts.map((p) => (p === part ? { scope, snapshot: result } : p)),
      value: { layout, boards: replacePart(saved.value.boards, scope, remote) },
      legacy: !root && saved.legacy,
    }
    advance(saved, rebase(acknowledged, live, saved.value))
  }
}
