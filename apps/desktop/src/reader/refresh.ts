import { hasErrors } from "./contracts"
import type { Diagnostic, Page, ReaderStages, Refresh, ResearchIndex, Sources } from "./contracts"

// A content stamp for preview freshness, never a research id. Ignore enumeration order.
async function stamp(sources: Sources) {
  const bytes = new TextEncoder().encode(
    JSON.stringify([sources.guide, sources.documents.map((d) => [d.path, d.text])]),
  )
  const hash = await crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("")
}

// One explicit pass, no watcher or hidden retries. The caller owns the prior successful
// result for this one input. Never mix pages from separate scans into a new catalog.
export async function refreshReader(
  stages: ReaderStages,
  previous?: ResearchIndex,
): Promise<Refresh> {
  const diagnostics: Diagnostic[] = []
  let fallback = previous
  let stage: Diagnostic["stage"] = "source"
  const invalid = (): Refresh => ({
    state: fallback ? "stale" : "invalid",
    index: fallback ?? null,
    diagnostics,
  })
  try {
    const read = await stages.readSources()
    diagnostics.push(...read.diagnostics)
    const sources = read.value
    if (!sources)
      return diagnostics.length ? invalid() : { state: "disabled", index: null, diagnostics }
    const { root, guide } = sources
    if (fallback && (fallback.root !== root || fallback.datasetId !== guide.datasetId))
      fallback = undefined
    const documents = [...sources.documents].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    )
    const version = await stamp({ root, guide, documents })
    stage = "page"
    const pages: Page[] = []
    for (const doc of documents) {
      const page = stages.parsePage(doc)
      diagnostics.push(...page.diagnostics)
      if (page.value) pages.push(page.value)
      else if (!hasErrors(page.diagnostics))
        diagnostics.push({
          stage,
          severity: "error",
          code: "missing_page",
          message: "解析未返回页面",
          at: { path: doc.path, line: 1, endLine: 1 },
        })
    }
    if (hasErrors(diagnostics)) return invalid()
    stage = "index"
    const built = stages.buildIndex({ root, guide, pages, version })
    diagnostics.push(...built.diagnostics)
    if (hasErrors(diagnostics)) return invalid()
    if (
      !built.value ||
      built.value.version !== version ||
      built.value.root !== root ||
      built.value.datasetId !== guide.datasetId
    ) {
      diagnostics.push({
        stage,
        severity: "error",
        code: "index_mismatch",
        message: "本次索引与读取来源不一致",
      })
      return invalid()
    }
    // Keep filesystem times out of the content stamp and research history.
    return { state: "ready", index: built.value, diagnostics, modifiedAt: sources.modifiedAt }
  } catch (error) {
    diagnostics.push({
      stage,
      severity: "error",
      code: "reader_failed",
      message: error instanceof Error ? error.message : String(error),
    })
    return invalid()
  }
}
