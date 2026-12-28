export function sliceChapter(text, node) {
  if (typeof text !== "string") throw Error("缺少技术正文 " + node.key)
  const lines = text.split(/\r?\n/)
  const start = node.line - 1
  if (lines[start] !== "## " + node.reading.anchor) throw Error("技术章节与目录不匹配 " + node.key)
  let end = start + 1
  while (end < lines.length && !/^#{1,2} /.test(lines[end])) end++
  return lines.slice(start, end).join("\n").trim()
}

export function extend(catalog, data) {
  const chapters = new Map()
  for (const n of catalog.nodes.values()) {
    if (n.kind === "asset") chapters.set(n.key, sliceChapter(data.docs[n.reading.document], n))
  }
  for (const row of catalog.citations) row.resolution = row.targets.length ? "matched" : "unmatched"
  return { ...catalog, chapters }
}

export function extendedSearch(catalog, createAssetSearch) {
  const nodes = new Map(catalog.nodes)
  for (const [key, text] of catalog.chapters) {
    const node = nodes.get(key)
    const headings = text
      .split("\n")
      .filter((l) => /^#{3,6} /.test(l))
      .map((l) => l.replace(/^#+ /, ""))
    nodes.set(key, { ...node, headings: [...node.headings, ...headings] })
  }
  return createAssetSearch({ ...catalog, nodes })
}

export function wire(data, readAssetCatalog, createAssetSearch, AssetPanel) {
  return {
    AssetPanel,
    async readAssetCatalog(input) {
      const result = await readAssetCatalog(input)
      return result.value ? { ...result, value: extend(result.value, data) } : result
    },
    createAssetSearch: (catalog) => extendedSearch(catalog, createAssetSearch),
  }
}
