import { createHash } from "node:crypto"
import { lstatSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

const digest = (text) => createHash("sha256").update(text).digest("hex")
const read = (path) => {
  if (!lstatSync(path).isFile()) throw Error("需要普通文件 " + path)
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path))
}

// The preview has an isolated corpus. Never follow a path from a study, or
// export the local checkout path to the browser.
export function intake(home) {
  const root = join(home, "研究")
  if (![home, root].every((p) => lstatSync(p).isDirectory())) throw Error("无效的示例目录")
  const marker = read(join(root, "读取指南.md")).match(/<!--\s*reader\s+(\{[^\n]*\})\s*-->/)
  if (!marker) throw Error("缺少 reader 声明")
  const guide = JSON.parse(marker[1])
  if (guide.version !== 1 || !Array.isArray(guide.include) || !Array.isArray(guide.exclude))
    throw Error("读取指南格式有误")
  const documents = []
  function scan(dir) {
    const folder = join(root, dir)
    if (!lstatSync(folder).isDirectory()) throw Error("无效的研究子目录 " + dir)
    for (const name of readdirSync(folder).sort()) {
      if (name.startsWith(".") || guide.exclude.includes(name)) continue
      const path = dir + "/" + name
      const file = join(root, path)
      const stat = lstatSync(file)
      if (stat.isDirectory()) scan(path)
      else if (stat.isFile() && /\.md$/i.test(name)) documents.push({ path, text: read(file) })
    }
  }
  for (const name of guide.include) {
    if (typeof name !== "string" || !/^[^./\\:][^/\\:]*$/.test(name)) throw Error("无效的读取范围")
    if (!guide.exclude.includes(name)) scan(name)
  }
  return {
    sources: { root: "/sample/研究", guide, documents },
    markdown: read(join(home, "测量方法.md")),
  }
}

// One Markdown work package. Its second-level A headings are stable identifiers.
function catalog(markdown) {
  const file = "测量方法.md"
  const lines = markdown.split(/\r?\n/)
  const title = lines[0].match(/^# (.+)$/)?.[1]
  if (!title) throw Error("缺少工作包标题")
  const rows = []
  for (const [i, line] of lines.entries()) {
    const match = line.match(/^## (A\d+) (.+)$/)
    if (!match) continue
    const [, key, name] = match
    rows.push({
      kind: "asset",
      key,
      name,
      parent: "methods",
      children: [],
      line: i + 1,
      scope: title,
      path: file,
      subcategory: title,
      state: "示例",
      related: [],
      maturity: ["示例"],
      maintenance: "试读",
      versions: [],
      aliases: [],
      shortName: name,
      headings: [name],
      edition: "示例",
      reading: { document: file, view: file, anchor: key + " " + name },
    })
  }
  if (!rows.length) throw Error("工作包没有技术章节")
  const root = {
    kind: "category",
    key: "methods",
    name: title,
    parent: null,
    children: rows.map((r) => r.key),
    line: 1,
    scope: "",
  }
  return {
    kind: "research-asset-tree",
    schemaVersion: 2,
    source: file,
    sha256: digest(markdown),
    roots: [root.key],
    nodes: [root, ...rows],
    facets: { maturity: ["示例"], maintenance: ["试读"], relations: [] },
  }
}

export async function prepare(lib, { sources, markdown }, strict = true) {
  const { book } = await lib.edition(sources)
  const studies = [],
    records = []
  const tree = catalog(markdown)
  const alerts = []
  let edges = 0,
    cross = 0,
    events = 0
  for (const { id, page, version } of book.articles.values()) {
    studies.push({
      id,
      title: page.title,
      path: page.path,
      navigation: !!page.study.navigation,
      sha256: version,
      originalSha256: version,
    })
    for (const event of page.study.events ?? []) {
      events++
      edges += event.continues.length
      cross += event.continues.filter((e) => !e.startsWith(id + "#")).length
    }
    for (const kind of ["uses", "considering"]) {
      for (const { target, detail } of page.study[kind] ?? []) {
        const item = tree.nodes.find((n) => n.kind === "asset" && n.key === target)
        if (!item) {
          if (strict) throw Error("未知资产 " + target)
          alerts.push(target)
        }
        records.push({
          studyId: id,
          path: item?.path ?? target,
          anchor: item?.reading.anchor ?? "",
          targets: item ? [target] : [],
          mentions: [{ kind, description: detail, line: page.study.at.line }],
        })
      }
    }
  }
  const links = {
    kind: "asset-research-citations",
    schemaVersion: 1,
    catalogSha256: tree.sha256,
    datasetId: book.datasetId,
    studyRoot: sources.root,
    records,
    studies: Object.fromEntries(
      studies.map((s) => [s.id, { name: s.title, path: s.path, navigation: s.navigation }]),
    ),
  }
  const source = {
    datasetId: book.datasetId,
    version: book.version,
    studies,
    markdown,
    treeJson: JSON.stringify(tree),
    linksJson: JSON.stringify(links),
  }
  const checked = await lib.readAssetCatalog(source)
  if (!checked.value || checked.diagnostics.length)
    throw Error(checked.diagnostics[0]?.message ?? "资产校验失败")
  const counts = {
    research: book.datasetId,
    assets: tree.source,
    studyEdition: book.version,
    assetEdition: tree.sha256,
    pages: studies.length,
    events,
    edges,
    cross,
    items: tree.nodes.length - 1,
    nodes: tree.nodes.length,
    citations: records.length,
    packages: 1,
  }
  const payload = {
    sources,
    source,
    counts,
    alerts,
    docs: { [tree.source]: markdown },
    editionId: digest(book.version + tree.sha256),
  }
  lib.extend(checked.value, payload)
  return { payload, counts }
}
