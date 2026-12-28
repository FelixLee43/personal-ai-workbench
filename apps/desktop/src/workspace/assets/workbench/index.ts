import type { AssetIssue, ConnectAssets } from "../contracts"

// Only the composition root knows the three implementations. A failed catalog
// must not prevent reading, or silently substitute a different edition.
export const connectAssets: ConnectAssets = async (source, modules) => {
  let diagnostics: readonly AssetIssue[] = []
  function fail(code: string, message: string) {
    const issue: AssetIssue = { severity: "error", code, message }
    return { value: null, diagnostics: [...diagnostics, issue] }
  }

  try {
    const result = await modules.readAssetCatalog(source)
    diagnostics = result.diagnostics
    if (diagnostics.some((issue) => issue.severity === "error")) return { value: null, diagnostics }
    const catalog = result.value
    if (!catalog) return fail("asset_catalog_empty", "未读到科研资产目录。")
    if (catalog.datasetId !== source.datasetId || catalog.version !== source.version)
      return fail("asset_edition_mismatch", "资产目录与研究资料集或版本不匹配。")
    const search = modules.createAssetSearch(catalog)
    if (!modules.AssetPanel || typeof search?.query !== "function")
      return fail("asset_modules_missing", "科研资产搜索或面板不可用。")
    return { value: { catalog, search, Panel: modules.AssetPanel }, diagnostics }
  } catch {
    return fail("asset_setup_failed", "科研资产目录加载失败，请核对本次独立副本和接入模块。")
  }
}
