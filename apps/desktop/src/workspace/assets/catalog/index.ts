import type { AssetInput, AssetIssue, ReadAssetCatalog } from "../contracts"
import { readCitations, readStamps } from "./citations"
import { CatalogError, fail, fields, object, sha256, text } from "./fields"
import { readTree } from "./tree"

const readInput = fields<AssetInput>({
  datasetId: text,
  version: text,
  studies: readStamps,
  markdown: text,
  treeJson: text,
  linksJson: text,
})

function parse(raw: string, field: string, kind: string, version: number) {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    fail("invalid_json", `${field} 不是合法的 JSON`)
  }
  const data = object(value, field)
  if (data.kind !== kind || data.schemaVersion !== version)
    fail("invalid_schema", `${field} 需要 ${kind} v${version}`)
  return data
}

async function digest(markdown: string) {
  // TextEncoder silently replaces unpaired surrogates. Never hash a repaired edition.
  if (/[\uD800-\uDFFF]/u.test(markdown)) fail("invalid_utf8", "目录主表含无法按 UTF-8 编码的字符")
  try {
    const bytes = new TextEncoder().encode(markdown)
    const hash = await globalThis.crypto.subtle.digest("SHA-256", bytes)
    return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("")
  } catch {
    fail("digest_unavailable", "当前环境无法计算目录主表的 SHA-256 摘要")
  }
}

export const readAssetCatalog: ReadAssetCatalog = async (input) => {
  const diagnostics: AssetIssue[] = []
  try {
    const { datasetId, version, studies, markdown, treeJson, linksJson } = readInput(input, "input")
    const tree = parse(treeJson, "treeJson", "research-asset-tree", 2)
    const links = parse(linksJson, "linksJson", "asset-research-citations", 1)
    const hash = await digest(markdown)
    if (sha256(tree.sha256, "tree.sha256") !== hash)
      fail("tree_digest_mismatch", "目录树与主表的 UTF-8 字节摘要不一致")
    if (sha256(links.catalogSha256, "links.catalogSha256") !== hash)
      fail("links_digest_mismatch", "反查表与主表的 UTF-8 字节摘要不一致")

    const catalog = readTree(tree, markdown.split(/\r\n?|\n/).length)
    const citations = readCitations(links, studies, catalog.nodes, diagnostics)
    return { value: { datasetId, version, sha256: hash, ...catalog, ...citations }, diagnostics }
  } catch (error) {
    if (!(error instanceof CatalogError)) throw error
    return { value: null, diagnostics: [error.issue] }
  }
}
