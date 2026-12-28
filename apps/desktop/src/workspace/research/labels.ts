import type { Clip, Progress, ResearchData } from "../api"
import type { Catalog } from "./data"

export function projectName(c: Catalog, id: string | null, compact = false) {
  if (c.data.schema === 1) return id ?? "全局"
  if (id === null) return "无直属项目"
  const project = c.nodes.get(id)
  if (project?.kind !== "project") return "原项目未收录"
  return compact ? (project.shortTitle ?? project.title) : project.title
}

export function eventName(c: Catalog, e: Progress) {
  return c.data.schema === 1 ? e.id + " · " + e.title : e.title
}

// The page declaration's line is for diagnostics. The full catalog stamp
// stays on the clip for comparison, but should not crowd out the research.
export function sourceLabel(data: ResearchData, clip: Clip) {
  if (clip.excerpt && (clip.kind === "node" || clip.kind === "event") && clip.questionId)
    return clip.source
  if (clip.sourceId.startsWith("paper:")) return clip.source + " · 原文 ↗"
  if (clip.sourceId.startsWith("material:")) return clip.source
  if (
    clip.kind === "message" &&
    clip.roleId?.startsWith("team:") &&
    clip.sourceId.startsWith("team:")
  )
    return clip.source + " · 原对话 ↗"
  if (clip.kind === "material" && /^asset:A\d+$/.test(clip.sourceId))
    return clip.source + " · " + clip.version.slice(0, 10)
  if (!data.reader || (clip.kind !== "node" && clip.kind !== "event"))
    return clip.source + " · " + clip.version
  const path = clip.kind === "node" ? clip.source.replace(/#L\d+(?:-L\d+)?$/, "") : clip.source
  return clip.version === data.version ? path : path + " · 旧索引 " + clip.version.slice(0, 8)
}
