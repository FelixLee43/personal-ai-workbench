// The host supplies one immutable edition. No directory discovery or file-opening API here.
import type { ComponentType } from "react"
import type { Clip, Fields, PanePort } from "../api"

export type StudyStamp = {
  id: string
  title: string
  path: string
  navigation: boolean
  sha256: string // Current article, before any local draft.
  originalSha256?: string // Research original recorded when the reverse lookup was made.
  reviewSha256?: string // Article with links rewritten for the asset review.
}
export type AssetInput = {
  datasetId: string // Research dataset, paired with version.
  version: string
  studies: readonly StudyStamp[]
  markdown: string // Raw UTF-8 text of the authoritative catalog, without line-ending conversion.
  treeJson: string
  linksJson: string
}
type NodeBase = {
  key: string
  name: string
  parent: string | null
  children: readonly string[]
  line: number
  scope: string
}
export type AssetEntry = NodeBase & {
  kind: "asset"
  path: string
  subcategory: string
  state: string
  related: readonly { name: string; path: string }[]
  maturity: readonly string[]
  maintenance: string
  versions: readonly {
    version: string
    name: string
    path: string
    state: string
  }[]
  aliases: readonly string[]
  shortName: string
  reading: {
    document: string
    view: string
    anchor: string
    topic?: string
    name?: string
    sha256?: string
    headings?: readonly string[]
  }
  headings: readonly string[]
  edition: string
  sourceView?: string
}
export type AssetNode =
  | (NodeBase & { kind: "category" | "group" })
  | AssetEntry
  | (NodeBase & {
      kind: "material"
      path: string
      sourceView?: string
      openMode?: "locate"
      headings?: readonly string[]
    })
  | (NodeBase & { kind: "reference"; target: string; relation: string })

export type AssetCitation = {
  resolution?: "matched" | "identified" | "ambiguous" | "unmatched" | "invalid-anchor"
  candidateAssets?: readonly string[]
  studyId: string
  studyTitle: string
  match: "exact" | "source" | "changed" | "missing"
  path: string
  anchor: string // Target material's anchor. Never a position in the research article.
  targets: readonly string[]
  mentions: readonly {
    kind: "link" | "uses" | "considering"
    description: string
    line: number
  }[]
}
export type AssetCatalog = {
  datasetId: string
  version: string
  sha256: string // Catalog identity. Only A numbers can survive a change of edition.
  roots: readonly string[]
  nodes: ReadonlyMap<string, AssetNode>
  paths: ReadonlyMap<string, readonly string[]> // Root through the node itself, with no reference hops.
  facets: {
    maturity: readonly string[]
    maintenance: readonly string[]
    relations: readonly string[]
  }
  citations: readonly AssetCitation[]
  byStudy: ReadonlyMap<string, readonly AssetCitation[]>
  byTarget: ReadonlyMap<string, readonly AssetCitation[]> // Direct target only, including materials.
}
export type AssetIssue = {
  severity: "warning" | "error"
  code: string
  message: string
  key?: string
}
export type AssetResult<T> = {
  value: T | null
  diagnostics: readonly AssetIssue[]
}
export type ReadAssetCatalog = (input: AssetInput) => Promise<AssetResult<AssetCatalog>>

export type AssetQuery = {
  text: string
  root?: string // category key
  maturity?: string
  maintenance?: string
  relation?: string
  studyId?: string // directly cited targets
}
export type AssetHit = {
  key: string // actual hit, including a reference or material
  field:
    | "id"
    | "name"
    | "shortName"
    | "alias"
    | "heading"
    | "path"
    | "scope"
    | "category"
    | "relation"
    | "version"
    | "filter"
  excerpt: string // plain text, never HTML
}
export type AssetSearch = { query(input: AssetQuery): readonly AssetHit[] }
export type CreateAssetSearch = (catalog: AssetCatalog) => AssetSearch

export type AssetView = {
  kind: "assets"
  studyId?: string
  revealId?: string
  // A material has a position only within one catalogue. Keep it distinct from a stable A number.
  material?: { id: string; catalog: string }
}
export type AssetPanelProps = {
  dragAsset?(
    event: Parameters<PanePort["beginDrag"]>[0],
    key: string,
    selection?: { text: string; source: string; title?: string },
  ): void
  useAsset?: (key: string, destination: "board" | "draft") => void
  catalog: AssetCatalog
  search: AssetSearch
  view: AssetView
  viewId: string
  state: Fields
  saveState(next: Fields): void
  openStudy(studyId: string): void
}
export type AssetFeature = {
  paperTarget?: (clip: Clip) => string | undefined
  Papers?: ComponentType<
    PanePort & { state: Fields; saveState(next: Fields): void; revealId?: string }
  >
  reference?: (key: string) => Clip | undefined
  catalog: AssetCatalog
  search: AssetSearch
  Panel: ComponentType<AssetPanelProps>
}
export type AssetModules = {
  readAssetCatalog: ReadAssetCatalog
  createAssetSearch: CreateAssetSearch
  AssetPanel: ComponentType<AssetPanelProps>
}
export type ConnectAssets = (
  source: AssetInput,
  modules: AssetModules,
) => Promise<AssetResult<AssetFeature>>
