import type { ReaderStages, Report } from "./contracts"
import { hasErrors } from "./contracts"
import { readSources } from "./source"
import { parsePage } from "./page"
import { buildIndex } from "./graph"
import { refreshReader } from "./refresh"
import { projectIndex } from "./view"
import type { ProjectionOptions } from "./projection"
import type { ResearchIndex } from "./contracts"
import type { ResearchData } from "../workspace/api"

const native: ReaderStages = { readSources, parsePage, buildIndex }

// No index file or sample snapshot is an input. Validate both the complete
// catalog and its projection before offering anything to the active window.
export async function readCatalog(
  presentation: (index: ResearchIndex) => ProjectionOptions,
  stages: ReaderStages = native,
): Promise<Report<ResearchData>> {
  const result = await refreshReader(stages)
  const diagnostics = result.diagnostics.slice()
  if (!result.index) return { value: null, diagnostics }
  const index = result.index
  if (index.datasetId === "abc" || index.datasetId === "portfolio") {
    return {
      value: null,
      diagnostics: [
        ...diagnostics,
        {
          stage: "view",
          severity: "error",
          code: "reserved_id",
          message: "指南资料集标识与内置资料集重名",
        },
      ],
    }
  }
  if (!index.records.some((n) => !n.navigation)) {
    return {
      value: null,
      diagnostics: [
        ...diagnostics,
        {
          stage: "index",
          severity: "error",
          code: "empty_catalog",
          message: "未发现带有 study 声明的研究页，请核对指南范围。",
        },
      ],
    }
  }
  const view = projectIndex(index, presentation(index))
  diagnostics.push(...view.diagnostics)
  if (!view.value || hasErrors(diagnostics)) return { value: null, diagnostics }
  // Restore the preview affordances of a hand-curated snapshot without
  // adding inferred links, changing ownership or copying scientific content.
  const nodes = new Map(view.value.nodes.map((n) => [n.id, n]))
  for (const node of view.value.nodes) {
    if (node.reader) node.modifiedAt = result.modifiedAt?.[node.reader.at.path]
    if (!node.parentId || node.reader?.navigation) continue
    const parent = nodes.get(node.parentId)!
    const ids = (parent.previewIds ??= [])
    if (ids.length < 4) ids.push(node.id)
  }
  return { value: view.value, diagnostics }
}
