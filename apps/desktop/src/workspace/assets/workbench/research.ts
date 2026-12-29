// Read-only desktop trial. No role is inferred from a study, folder or old roster.
import { buildIndex } from "../../../reader/graph"
import { parsePage } from "../../../reader/page"
import { refreshReader } from "../../../reader/refresh"
import { projectIndex } from "../../../reader/view"
import type { Page, Sources } from "../../../reader/contracts"
import type { ResearchData, View } from "../../api"
import { makeArticle } from "../../study/article"
import { timeline } from "../../study/timeline/graph"
import { initial } from "../../study/timeline/state"
import type { Article, ReadingSession, ReadingPosition } from "../../study/contracts"
import { card, tab, uid, type Group, type Tree } from "../../shell/layout"
import type { Edition } from "../../study/pilotData"

const role = "local-discussion"

export async function researchEdition(sources: Sources): Promise<Edition> {
  if (sources.guide.datasetId !== "research-independent-edition")
    throw Error("请使用现行研究资料集")
  const pages = new Map<string, Page>()
  const result = await refreshReader({
    readSources: async () => ({ value: sources, diagnostics: [] }),
    parsePage(doc) {
      const parsed = parsePage(doc)
      if (parsed.value) pages.set(doc.path, parsed.value)
      return parsed
    },
    buildIndex,
  })
  const index = result.index
  if (!index || result.diagnostics.length)
    throw Error(result.diagnostics[0]?.message ?? "研究页校验失败")
  const id = index.records.find((n) => !n.navigation && !n.parentId)?.id
  if (!id) throw Error("研究资料集只有导航")
  const view = projectIndex(index, { initialId: id })
  if (!view.value || view.value.roles.length || view.diagnostics.length)
    throw Error("无法建立独立研究视图")
  const data: ResearchData = {
    ...view.value,
    initial: { ...view.value.initial, questionId: id, roleId: role },
    roles: [{ id: role, name: "本地讨论 · 模拟", projectId: null, access: "mock" }],
  }
  const articles = new Map<string, Article>()
  for (const { path, text } of sources.documents) {
    const page = pages.get(path)
    if (!page?.study) throw Error("研究页身份丢失")
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
    const version = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join(
      "",
    )
    articles.set(page.study.id, makeArticle(page, text, version))
  }
  return { data, book: { datasetId: data.id, version: data.version, articles } }
}

export function localOptions(data: ResearchData, preview = false) {
  const role = data.roles[0].id
  const group = (view: View, pin = false): Group => {
    const t = tab(view, pin)
    return { id: uid(), current: t.id, tabs: [t] }
  }
  const split = (axis: "x" | "y", ratio: number, a: Tree, b: Tree): Tree => ({
    id: uid(),
    axis,
    ratio,
    a,
    b,
  })
  const arrangement: NonNullable<ReadingSession["arrange"]> = (seed) => {
    const model = timeline(data)
    const first = preview && model.c.byEvent.values().next().value
    const cards = first ? [card(model.c.eventClip(first), 16, 16)] : []
    const board = { ...seed.boards.list[0], name: "研究讨论", nodeIds: [], cards }
    const overview = group({ kind: "timeline" })
    overview.tabs[0].state = {
      current: {
        ...initial(model, null),
        ...(preview
          ? { folded: [], compact: [] }
          : { folded: model.groups.filter((g) => g.steps.length > 1).map((g) => g.id) }),
      },
      undo: [],
      before: null,
    }
    const directory = group({ kind: "tree" })
    directory.tabs[0].state = { listVersion: 1, depth: 0 }
    const upper = split("x", 0.43, group({ kind: "board", boardId: board.id }), overview)
    const right = split("y", 0.45, upper, directory)
    const root = split("x", 0.26, group({ kind: "chat", roleId: role }, true), right)
    return {
      boards: { list: [board] },
      layout: {
        root,
        collection: true,
        max: null,
        sidebar: {
          open:
            typeof window !== "undefined" && !!window.localWorkbench && window.innerWidth >= 1240,
          width: 210,
        },
      },
    }
  }
  const access = (
    boards: Parameters<NonNullable<ReadingSession["grantsFor"]>>[0],
    position: ReadingPosition | null,
  ) =>
    data.roles[0]?.access === "study"
      ? []
      : [
          {
            roleId: role,
            studyIds:
              position && data.nodes.some((n) => n.id === position.studyId && !n.reader?.navigation)
                ? [position.studyId]
                : [],
            boardIds: boards.map((b) => b.id),
          },
        ]
  return { arrangement, access }
}
