// Research reader v0.1. Plain data at every boundary; no React, file system or session types.
// A range refers to the original UTF-8 document. Lines are one-based and inclusive.
export type Origin = { path: string; line: number; endLine: number }
export type Diagnostic = {
  stage: "source" | "page" | "index" | "view"
  severity: "error" | "warning"
  code: string
  message: string
  at?: Origin
  related?: Origin[]
}
export type Report<T> = { value: T | null; diagnostics: Diagnostic[] }
export type Guide = {
  version: 1
  datasetId: string
  title: string
  include: string[]
  exclude: string[]
  // Optional compatibility bridge for old pages whose parent was a navigation group.
  groups?: string[]
}
export type Manifest = { root: string; guide: Guide; paths: string[] }
// Both messages travel through workspace/library. The manifest request takes no
// path from a page. Only the opt-in host environment selects its guide.
export type ReaderRequest =
  { kind: "reader_manifest" } | { kind: "markdown"; id: "local"; path: string }
export type DocumentSource = { path: string; text: string }
export type Sources = {
  root: string
  guide: Guide
  documents: DocumentSource[]
  modifiedAt?: Record<string, number>
}
export type Link = { label: string; href: string; at: Origin }
export type Heading = { title: string; path: string[]; at: Origin }
export type Claim = { target: string; detail: string }
export type EventInput = {
  id: string
  anchor: string[]
  continues?: string[]
  references?: string[]
}
export type LegacyEvent = [string, number, string, string, string[]]
// The parser expands heading references or old event tuples while it has the page text.
// All event references in this representation use the canonical studyId#localId form.
export type PageEvent = {
  id: string
  title: string
  detail: string
  at: Origin
  continues: string[]
  references: string[]
}
export type Declaration = {
  id: string
  at: Origin
  short?: string
  form?: string
  parent?: string | null
  navigation?: boolean
  proposal?: boolean
  owner?: string
  participates?: Claim[]
  uses?: Claim[]
  considering?: Claim[]
  events?: PageEvent[]
}
export type StudyInput = Omit<Declaration, "at" | "events"> & {
  events?: (EventInput | LegacyEvent)[]
}
export type Page = {
  path: string
  title: string
  summary: string
  headings: Heading[]
  links: Link[]
  study?: Declaration
}
export type Corpus = { root: string; guide: Guide; pages: Page[]; version: string }
export type ResearchRecord = {
  id: string
  title: string
  short?: string
  summary: string
  form?: string
  owner?: string
  proposal: boolean
  navigation: boolean
  parentId: string | null
  groupIds: string[]
  at: Origin
}
export type Reference = Link & { fromId: string; toId?: string; destination?: Origin }
export type DeclaredRelation = Claim & {
  fromId: string
  kind: "participates" | "uses" | "considering"
  at: Origin
}
export type IndexedEvent = PageEvent & { studyId: string; order: number }
export type ResearchIndex = {
  root: string
  datasetId: string
  title: string
  version: string
  records: ResearchRecord[]
  references: Reference[]
  relations: DeclaredRelation[]
  events: IndexedEvent[]
}
export type ReadSources = () => Promise<Report<Sources>>
export type ParsePage = (document: DocumentSource) => Report<Page>
export type BuildIndex = (corpus: Corpus) => Report<ResearchIndex>
export type ReaderStages = {
  readSources: ReadSources
  parsePage: ParsePage
  buildIndex: BuildIndex
}
export type Refresh = {
  state: "disabled" | "ready" | "stale" | "invalid"
  index: ResearchIndex | null
  modifiedAt?: Record<string, number>
  diagnostics: Diagnostic[]
}

export const validId = (v: unknown): v is string =>
  typeof v === "string" && /^[a-z][a-z0-9_-]{0,47}$/.test(v)
export const eventKey = (studyId: string, localId: string) => studyId + "#" + localId
export const hasErrors = (rows: readonly Diagnostic[]) =>
  rows.some((row) => row.severity === "error")
