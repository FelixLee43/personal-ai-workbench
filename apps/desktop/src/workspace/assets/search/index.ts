import type { AssetEntry, AssetHit, AssetNode, CreateAssetSearch } from "../contracts"

type Field = Exclude<AssetHit["field"], "filter">
type Value = { field: Field; text: string; folded: string }
type Match = { value: Value; rank: number; offset: number }
type Row = {
  node: AssetNode
  root: string
  owner?: AssetEntry
  values: Value[]
  ancestors: string[]
}

const priority: Record<Field, number> = {
  id: 0,
  name: 1,
  shortName: 2,
  alias: 3,
  heading: 4,
  relation: 5,
  version: 6,
  scope: 7,
  category: 8,
  path: 9,
}
const tier = Object.keys(priority).length

function normalize(text: string) {
  return text.normalize("NFKC").replaceAll("\\", "/").replace(/\s+/gu, " ").trim()
}

function indexNode(node: AssetNode) {
  const values: Value[] = []
  function add(field: Field, ...strings: (string | undefined)[]) {
    for (const raw of strings) {
      if (!raw) continue
      const text = normalize(raw)
      if (text) values.push({ field, text, folded: text.toLowerCase() })
    }
  }

  add("name", node.name)
  add("scope", node.scope)
  if (node.kind === "material" || node.kind === "asset") {
    add("path", node.path, node.sourceView)
    add("heading", ...(node.headings ?? []))
  }
  if (node.kind === "asset") {
    const { reading } = node
    add("id", node.key)
    add("shortName", node.shortName)
    add("alias", ...node.aliases)
    add("category", node.subcategory)
    add("heading", reading.name, reading.topic, ...(reading.headings ?? []))
    add("path", reading.document, reading.view, reading.anchor)
    add("version", node.edition, node.state)
    for (const related of node.related) {
      add("heading", related.name)
      add("path", related.path)
    }
    for (const version of node.versions) {
      add("version", version.version, version.name, version.state)
      add("path", version.path)
    }
  } else if (node.kind === "reference") {
    add("relation", node.relation, node.target)
  }
  return values.sort((a, b) => priority[a.field] - priority[b.field])
}

// Preserve the match in long paths. The panel receives a single line of plain text.
function excerpt(text: string, offset = 0) {
  const chars = Array.from(
    text
      .replace(/[\p{Cc}\u2028\u2029]/gu, " ")
      .replaceAll("<", "＜")
      .replaceAll(">", "＞"),
  )
  if (chars.length <= 60) return chars.join("")
  const at = Array.from(text.slice(0, offset)).length
  const start = Math.max(0, Math.min(at - 12, chars.length - 60))
  return (
    (start ? "…" : "") +
    chars.slice(start, start + 60).join("") +
    (start + 60 < chars.length ? "…" : "")
  )
}

function match({ values, ancestors }: Row, phrase: string, terms: string[]) {
  // A complete old name can contain spaces and also occur in a version record.
  const whole = values.find((value) => value.folded === phrase)
  if (whole) return { score: priority[whole.field], value: whole, offset: 0 }

  let score = tier
  let best: Match | undefined
  let alias: Match | undefined
  for (const term of terms) {
    let found: Match | undefined
    for (const value of values) {
      const offset = value.folded.indexOf(term)
      if (offset === -1) continue
      const exact = value.folded === term
      const rank = priority[value.field] + (exact ? 0 : offset === 0 ? tier : 2 * tier)
      if (!found || rank < found.rank) found = { value, rank, offset }
    }
    // An ancestor can qualify a direct hit, but cannot produce a hit on its own.
    if (!found) {
      if (terms.length === 1 || !ancestors.some((text) => text.includes(term))) return
      score += 3 * tier
      continue
    }
    score += found.rank
    if (found.value.field === "alias" && (!alias || found.rank < alias.rank)) alias = found
    if (!best || found.rank < best.rank) best = found
  }
  // Keep the old-name cue even when a second keyword is the exact ID.
  const reason = alias ?? best
  if (reason) return { score, value: reason.value, offset: reason.offset }
}

export const createAssetSearch: CreateAssetSearch = (catalog) => {
  // Canonical preorder is the tie-breaker. Only the tree passes down asset facets.
  const rows: Row[] = []
  function visit(key: string, root: string, ancestors: string[], parentAsset?: AssetEntry) {
    const node = catalog.nodes.get(key)!
    const owner = node.kind === "asset" ? node : parentAsset
    rows.push({ node, root, owner, values: indexNode(node), ancestors })
    if (!node.children.length) return
    const path = [...ancestors, normalize(node.name).toLowerCase()]
    if (node.kind === "asset") path.push(node.key.toLowerCase())
    for (const child of node.children) visit(child, root, path, owner)
  }
  for (const root of catalog.roots) visit(root, root, [])

  return {
    query({ text, root, maturity, maintenance, relation, studyId }) {
      const phrase = normalize(text).toLowerCase()
      const terms = [...new Set(phrase.split(" ").filter(Boolean))]
      if (!terms.length && !root && !maturity && !maintenance && !relation && !studyId) return []

      const targets = studyId
        ? new Set(catalog.byStudy.get(studyId)?.flatMap((citation) => citation.targets))
        : undefined
      const selected = rows.filter(
        ({ node, root: category, owner }) =>
          (!root || category === root) &&
          (!maturity || owner?.maturity.includes(maturity)) &&
          (!maintenance || maintenance === owner?.maintenance) &&
          (!relation || (node.kind === "reference" && node.relation === relation)) &&
          (!targets || targets.has(node.key)),
      )
      if (!terms.length) {
        const reason = excerpt(
          [
            root && catalog.nodes.get(root)?.name,
            maturity,
            maintenance,
            relation,
            studyId && "研究直接引用",
          ]
            .filter(Boolean)
            .join(" · "),
        )
        return selected.map(({ node }) => ({
          key: node.key,
          field: "filter" as const,
          excerpt: reason,
        }))
      }

      const hits = []
      for (const row of selected) {
        const result = match(row, phrase, terms)
        if (!result) continue
        const { node } = row
        const { score, value, offset } = result
        const reason = (value.field === "alias" ? "旧名 · " : "") + excerpt(value.text, offset)
        const hit: AssetHit = { key: node.key, field: value.field, excerpt: reason }
        const exactId = node.kind === "asset" && terms.includes(node.key.toLowerCase())
        hits.push({ hit, score, exactId, reference: node.kind === "reference" })
      }
      hits.sort(
        (a, b) =>
          Number(b.exactId) - Number(a.exactId) ||
          a.score - b.score ||
          Number(a.reference) - Number(b.reference),
      )
      return hits.map(({ hit }) => hit)
    },
  }
}
