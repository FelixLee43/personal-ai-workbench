import type { ProjectIndex } from "../projection"
import type { Diagnostic, Origin } from "../contracts"
import type { ResearchData } from "../../workspace/api"
import { parseResearchData, sourceRange } from "../../workspace/research/data"

function failed(code: string, message: string, at?: Origin, related?: Origin[]) {
  const error: Diagnostic = { stage: "view", severity: "error", code, message }
  if (at) error.at = at
  if (related) error.related = related
  return { value: null, diagnostics: [error] }
}

// The shell addresses every readable page by node ID. Only research records
// participate in the formal tree, timeline focus, and star placement.
export const projectIndex: ProjectIndex = (index, { sky, initialId } = {}) => {
  try {
    const { root, records, references, relations } = index
    for (const rows of [records, index.events]) {
      const seen = new Map<string, Origin>()
      for (const { id, at } of rows) {
        const prior = seen.get(id)
        if (prior) return failed("duplicate_id", "标识重复 · " + id, at, [prior])
        seen.set(id, at)
      }
    }
    if (initialId !== undefined) {
      const focus = records.find((n) => n.id === initialId)
      if (!focus || focus.navigation)
        return failed("invalid_focus", "找不到初始研究 · " + initialId, focus?.at)
    }
    // One shortcut per target. The original list retains every link occurrence.
    const related = new Map<string, Set<string>>()
    for (const { fromId, toId } of references) {
      if (!toId || toId === fromId) continue
      const ids = related.get(fromId) ?? new Set<string>()
      ids.add(toId)
      related.set(fromId, ids)
    }
    const diagnostics: Diagnostic[] = []
    for (const { at } of records)
      if (root.includes("#") || at.path.includes("#"))
        diagnostics.push({
          stage: "view",
          severity: "warning",
          code: "ambiguous_article_path",
          message: "路径含井号，无法在当前阅读栏直接打开原文",
          at,
        })
    const eventIds = new Set(index.events.map((e) => e.id))
    const data: ResearchData = {
      schema: 2,
      id: index.datasetId,
      version: index.version,
      studyTitle: index.title,
      reader: { root, references, relations },
      ...(sky !== undefined ? { sky } : {}),
      roles: [],
      materials: [],
      relations: [],
      nodes: records.map((n) => ({
        id: n.id,
        parentId: n.parentId,
        projectId: null,
        kind: n.navigation ? "topic" : "question",
        title: n.title,
        summary: n.summary,
        ...(n.short ? { shortTitle: n.short } : {}),
        ...(n.form ? { form: n.form } : {}),
        status: n.proposal ? "proposal" : "current",
        article: root + "/" + n.at.path,
        source: sourceRange(n.at),
        relatedIds: [...(related.get(n.id) ?? [])],
        reader: {
          at: n.at,
          navigation: n.navigation,
          groupIds: n.groupIds,
          ...(n.owner ? { owner: n.owner } : {}),
        },
      })),
      events: index.events.map((e) => {
        // A missing citation is a warning upstream. Keep its key visible
        // without drawing a line to an invented event.
        const missingReferences = e.references.filter((id) => !eventIds.has(id))
        if (missingReferences.length)
          diagnostics.push({
            stage: "view",
            severity: "warning",
            code: "unplaced_reference",
            message: "缺少旁证，仅保留标识 · " + missingReferences.join("、"),
            at: e.at,
          })
        return {
          id: e.id,
          questionId: e.studyId,
          projectId: null,
          title: e.title,
          detail: e.detail,
          period: e.order,
          source: sourceRange(e.at),
          reader: { at: e.at, ...(missingReferences.length ? { missingReferences } : {}) },
          previous: [
            ...e.continues.map((id) => ({ id, relation: "continues" as const })),
            ...e.references
              .filter((id) => eventIds.has(id))
              .map((id) => ({ id, relation: "reference" as const })),
          ],
        }
      }),
      initial: {
        boardId: "catalog:" + index.datasetId + ":root:first",
        ...(initialId !== undefined ? { questionId: initialId } : {}),
      },
    }
    return { value: structuredClone(parseResearchData(data)), diagnostics }
  } catch (error) {
    if (error instanceof Error) {
      const { at, related } = error as Error & Pick<Diagnostic, "at" | "related">
      return failed("invalid_projection", error.message, at, related)
    }
    return failed("invalid_projection", "无法生成研究视图")
  }
}
