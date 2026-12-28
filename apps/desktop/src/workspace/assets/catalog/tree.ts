import type { AssetCatalog, AssetNode } from "../contracts"
import {
  distinct,
  fail,
  fields,
  line,
  list,
  oneOf,
  optional,
  sha256,
  string,
  strings,
  text,
} from "./fields"

const base = fields({
  key: text,
  kind: oneOf("category", "group", "asset", "material", "reference"),
  name: text,
  parent: (value, at) => (value === null ? null : text(value, at)),
  children: distinct,
  line,
  scope: string,
})

const asset = fields({
  path: text,
  subcategory: text,
  state: text,
  related: list(fields({ name: text, path: text })),
  maturity: distinct,
  maintenance: text,
  versions: list(fields({ version: text, name: text, path: text, state: text })),
  aliases: strings,
  shortName: text,
  reading: fields({
    document: text,
    view: text,
    anchor: string,
    topic: optional(text),
    name: optional(text),
    sha256: optional(sha256),
    headings: optional(strings),
  }),
  headings: strings,
  edition: text,
  sourceView: optional(text),
})

const material = fields({
  path: text,
  sourceView: optional(text),
  openMode: optional(oneOf("locate")),
  headings: optional(strings),
})
const reference = fields({ target: text, relation: text })

function readNode(value: unknown, at: string): AssetNode {
  const common = base(value, at)
  const { kind } = common
  if ((kind === "asset") !== /^A[0-9]+$/.test(common.key))
    fail("invalid_asset_id", `${at}.key 的 A 编号与节点类型不符`, common.key)
  switch (kind) {
    case "asset":
      return { ...common, kind, ...asset(value, at) }
    case "material":
      return { ...common, kind, ...material(value, at) }
    case "reference":
      if (common.children.length) fail("reference_children", "转查节点不能有子项", common.key)
      return { ...common, kind, ...reference(value, at) }
    default:
      return { ...common, kind }
  }
}

const treeFields = fields({
  source: text,
  roots: distinct,
  nodes: list(readNode),
  facets: fields<AssetCatalog["facets"]>({
    maturity: distinct,
    maintenance: distinct,
    relations: distinct,
  }),
})

function checkNode(node: AssetNode, nodes: Map<string, AssetNode>, facets: AssetCatalog["facets"]) {
  const { key } = node
  if (node.kind === "reference") {
    if (nodes.get(node.target)?.kind !== "asset")
      fail("invalid_reference", `转查目标 ${node.target} 不存在或不是资产`, key)
    if (!facets.relations.includes(node.relation))
      fail("unknown_relation", "转查关系未列入 facets.relations", key)
  } else if (node.kind === "asset") {
    if (!facets.maintenance.includes(node.maintenance))
      fail("unknown_maintenance", "维护建议未列入 facets.maintenance", key)
    if (node.maturity.some((m) => !facets.maturity.includes(m)))
      fail("unknown_maturity", "证据成熟度未列入 facets.maturity", key)
  }
  if (node.parent !== null && !nodes.has(node.parent))
    fail("missing_parent", `找不到父项 ${node.parent}`, key)
}

function buildPaths(roots: string[], nodes: Map<string, AssetNode>) {
  for (const key of roots) {
    const root = nodes.get(key)
    if (!root || root.kind !== "category" || root.parent !== null)
      fail("invalid_root", "根节点必须是存在且没有父项的分类", key)
  }
  const paths = new Map<string, readonly string[]>()
  // Push children in reverse for preorder traversal. Never follow reference targets.
  const pending = roots.slice().reverse()
  while (pending.length) {
    const key = pending.pop()!
    const node = nodes.get(key)!
    if (node.parent !== null && node.kind === "category")
      fail("nested_category", "分类必须位于根层", key)
    const ancestors = node.parent === null ? [] : paths.get(node.parent)!
    const path = [...ancestors, key]
    paths.set(key, path)
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i]
      const target = nodes.get(child)
      if (!target) fail("missing_child", `找不到子项 ${child}`, key)
      if (target.parent !== key) {
        if (path.includes(child)) fail("parent_cycle", `子项 ${child} 回指自身或上级`, key)
        fail("parent_mismatch", `子项 ${child} 的父项声明不符`, key)
      }
      pending.push(child)
    }
  }
  // Distinguish a disconnected parent cycle from an omitted root or child.
  for (const key of nodes.keys()) {
    if (paths.has(key)) continue
    const chain = new Set<string>()
    let cursor: string | null = key
    while (cursor !== null && !paths.has(cursor)) {
      if (chain.has(cursor)) fail("parent_cycle", "目录父子关系成环", cursor)
      chain.add(cursor)
      cursor = nodes.get(cursor)!.parent
    }
    fail("unreachable_node", "节点无法从 roots 沿 children 到达", key)
  }
  return paths
}

export function readTree(value: unknown, lineCount: number) {
  const { roots, nodes: rows, facets } = treeFields(value, "tree")
  if (!rows.length || !roots.length) fail("empty_tree", "目录缺少节点或根分类")
  const nodes = new Map<string, AssetNode>()
  for (const node of rows) {
    if (nodes.has(node.key)) fail("duplicate_node", "目录节点标识重复", node.key)
    if (node.line > lineCount) fail("invalid_line", "节点行号超出目录主表", node.key)
    nodes.set(node.key, node)
  }
  for (const node of rows) checkNode(node, nodes, facets)
  const paths = buildPaths(roots, nodes)
  return { roots, nodes, paths, facets }
}
