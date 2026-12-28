import type { Fields, Json } from "../../api"
import type { AssetCatalog, AssetNode, AssetPanelProps, AssetQuery } from "../contracts"

export const maxText = 256
const maxHistory = 12

export type Position = {
  query: AssetQuery
  expanded: string[]
  selected: string
  listTop: number
  detailTop: number
  reading: boolean
  filters: boolean
}
type Trail = { current: Position; back: Position[] }

export function ancestors(catalog: AssetCatalog, key: string) {
  return (catalog.paths.get(key) ?? []).slice(0, -1).map((k) => catalog.nodes.get(k)!)
}

export function label(node: AssetNode) {
  return node.kind === "asset" ? node.key + " " + node.name : node.name
}

export function expandable(node?: AssetNode) {
  return node && node.kind !== "reference" && node.children.length > 0
}

function start(studyId?: string): Position {
  return {
    query: studyId ? { text: "", studyId } : { text: "" },
    expanded: [],
    selected: "",
    listTop: 0,
    detailTop: 0,
    reading: false,
    filters: false,
  }
}

// An explicit hop leaves the search scope. Only open real ancestors, never follow another
// reference. A negative offset asks the mounted list to bring this row into view once.
function reveal(catalog: AssetCatalog, key: string, expanded: string[] = []): Position {
  const parents = ancestors(catalog, key).map((n) => n.key)
  return {
    ...start(),
    expanded: [...new Set([...expanded, ...parents])],
    selected: key,
    reading: true,
    listTop: -1,
  }
}

export function visit(
  catalog: AssetCatalog,
  key: string,
  current: Position,
  back: Position[],
): Trail {
  return {
    current: reveal(catalog, key, current.expanded),
    back: [...back, current].slice(-maxHistory),
  }
}

function record(v: Json): v is Fields {
  return !!v && typeof v === "object" && !Array.isArray(v)
}

function restore(value: Json, c: AssetCatalog, studyId?: string): Position | null {
  if (!record(value) || !record(value.query)) return null
  const { query: q, expanded, selected, listTop, detailTop } = value
  if (
    typeof q.text !== "string" ||
    !Array.isArray(expanded) ||
    typeof selected !== "string" ||
    (selected && !c.nodes.has(selected)) ||
    (q.studyId && q.studyId !== studyId)
  )
    return null
  const query: AssetQuery = { text: q.text.slice(0, maxText) }
  if (q.studyId && studyId) query.studyId = studyId
  const { maturity, maintenance, relations } = c.facets
  const options = { root: c.roots, maturity, maintenance, relation: relations }
  for (const key of ["root", "maturity", "maintenance", "relation"] as const) {
    const v = q[key]
    if (typeof v === "string" && options[key].includes(v)) query[key] = v
  }
  const offset = (v: Json) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0)
  return {
    query,
    selected,
    expanded: [
      ...new Set(
        expanded.filter((k): k is string => typeof k === "string" && !!expandable(c.nodes.get(k))),
      ),
    ],
    listTop: offset(listTop),
    detailTop: offset(detailTop),
    filters: value.filters === true,
    reading: value.reading === true && !!selected,
  }
}

function stable(c: AssetCatalog, key: Json | undefined): key is string {
  return typeof key === "string" && /^A[0-9]{4,}$/.test(key) && c.nodes.get(key)?.kind === "asset"
}

export function identity({ catalog, view }: AssetPanelProps) {
  return {
    datasetId: catalog.datasetId,
    sha256: catalog.sha256,
    version: catalog.version,
    entry: JSON.stringify(
      view.material
        ? ["material", view.material.id, view.material.catalog]
        : [view.studyId, view.revealId],
    ),
  }
}

export function initial(p: AssetPanelProps): Trail {
  const {
    catalog: c,
    state,
    view: { studyId, revealId },
  } = p
  if (state.datasetId === c.datasetId && state.entry === identity(p).entry) {
    if (state.sha256 === c.sha256 && state.version === c.version) {
      const current = restore(state.current, c, studyId)
      if (current) {
        const back = Array.isArray(state.back)
          ? state.back
              .slice(-maxHistory)
              .map((v) => restore(v, c, studyId))
              .filter((v) => v !== null)
          : []
        return { current, back }
      }
    } else if (!studyId && record(state.current) && stable(c, state.current.selected)) {
      return { current: reveal(c, state.current.selected), back: [] }
    }
  }
  const current = start(studyId)
  const material = p.view.material
  if (material?.catalog === c.sha256 && c.nodes.get(material.id)?.kind === "material")
    return { current: reveal(c, material.id), back: [] }
  if (stable(c, revealId)) return { current: reveal(c, revealId), back: studyId ? [current] : [] }
  return { current, back: [] }
}
