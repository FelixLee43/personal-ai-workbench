import type { Page, Sources } from "../../reader/contracts"
import { parsePage } from "../../reader/page"
import { buildIndex } from "../../reader/graph"
import { projectIndex } from "../../reader/view"
import { refreshReader } from "../../reader/refresh"
import type { ResearchData, Role, View } from "../api"
import type { Content } from "../shell/collection"
import { card, tab, uid, type Board, type Group, type Tree } from "../shell/layout"
import { buildIndex as catalog } from "../research/data"
import { makeArticle } from "./article"
import type { Article, Book, Grant } from "./contracts"

export const startId = "example-topic"
const roles: Role[] = [
  { id: "pilot-example", name: "示例研究统筹", access: "mock", projectId: null },
  { id: "pilot-general", name: "科研统筹", access: "mock", projectId: null },
]
export type Drafts = { [path: string]: string }
export type Edition = { data: ResearchData; book: Book }

async function digest(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join("")
}

// Reuse the real reader on every accepted trial edit. No original file is a write target.
export async function edition(
  source: Sources,
  drafts: Drafts = {},
  previous?: Edition,
): Promise<Edition> {
  const pages = new Map<string, Page>()
  const documents = source.documents.map(({ text, path }) => ({
    text: Object.hasOwn(drafts, path) ? drafts[path] : text,
    path,
  }))
  const checked = await refreshReader({
    readSources: async () => ({ value: { ...source, documents }, diagnostics: [] }),
    parsePage(doc) {
      const result = parsePage(doc)
      if (result.value) pages.set(doc.path, result.value)
      return result
    },
    buildIndex,
  })
  if (!checked.index) throw Error(checked.diagnostics[0]?.message ?? "无法重建试读资料")
  const index = checked.index
  const result = projectIndex(index, { initialId: startId })
  if (!result.value) throw Error(result.diagnostics[0]?.message ?? "无法生成试读视图")
  if (
    index.datasetId !== "airship-layout-pilot" ||
    index.records.length !== documents.length ||
    result.value.roles.length
  )
    throw Error("请使用本轮已核对的候选副本")
  const articles = new Map<string, Article>()
  for (const { text, path } of documents) {
    const page = pages.get(path)!
    const id = page.study!.id
    const prev = previous?.book.articles.get(id)
    if (previous && prev?.page.path !== path) throw Error("试改保留原研究标识")
    const article = prev?.text === text ? prev : makeArticle(page, text, await digest(text))
    articles.set(id, article)
  }
  const data = { ...result.value, roles, initial: { ...result.value.initial, roleId: roles[0].id } }
  return { book: { datasetId: data.id, version: data.version, articles }, data }
}

// The trial grants are explicit. Associating a board with another study never changes them.
export function audience(data: ResearchData, boards: readonly Board[]): Grant[] {
  const roots = new Set(["example-group"])
  const nodes = new Map(data.nodes.map((n) => [n.id, n]))
  const within = (id: string) => {
    for (let n = nodes.get(id); n; n = n.parentId ? nodes.get(n.parentId) : undefined)
      if (roots.has(n.id)) return true
    return false
  }
  const boardIds = boards.map((b) => b.id)
  return data.roles.map((role, i) => ({
    roleId: role.id,
    boardIds,
    studyIds: data.nodes
      .filter((n) => !n.reader?.navigation && (i === 1 || within(n.id)))
      .map((n) => n.id),
  }))
}

function group(view: View, pinned = false): Group {
  const t = tab(view, pinned)
  return { id: uid(), tabs: [t], current: t.id }
}
function split(axis: "x" | "y", ratio: number, a: Tree, b: Tree): Tree {
  return { id: uid(), axis, ratio, a, b }
}
export function fourPanes(seed: Content, data: ResearchData): Content {
  const b = seed.boards.list[0]
  const c = catalog(data)
  const joint = c.byEvent.get(startId + "#joint")
  const shortWindow = window.innerHeight < 850
  const cards = joint
    ? [
        {
          ...card(c.eventClip(joint), 16, 16),
          id: b.id + ":initial",
          w: Math.min(342, Math.max(242, window.innerWidth * 0.32 - 48)),
          h: Math.min(218, Math.max(148, window.innerHeight * 0.45 - 158)),
        },
      ]
    : []
  const board = { ...b, name: "示例研究讨论", nodeIds: [startId], cards }
  const top = split(
    "x",
    0.44,
    group({ kind: "board", boardId: b.id }),
    group({ kind: "timeline", revealId: startId }),
  )
  const right = split("y", shortWindow ? 0.5 : 0.45, top, group({ kind: "read", nodeId: startId }))
  const root = split("x", 0.25, group({ kind: "chat", roleId: data.roles[0].id }, true), right)
  return {
    boards: { list: [board] },
    layout: { root, collection: true, max: null, sidebar: { open: false, width: 232 } },
  }
}
