// Research objects retain their identity across projects and views.
import type { ComponentType, PointerEvent } from "react"
import type { Diagnostic, Origin, Report, ResearchIndex, ResearchRecord } from "../reader/contracts"
import type { TemporaryChat } from "./session/temporary"
import type { ReadingPort, ReadingSession } from "./study/contracts"
import type { AssetFeature, AssetView } from "./assets/contracts"

export type Json = string | number | boolean | null | Json[] | { [field: string]: Json }
export type Fields = { [field: string]: Json }
export type Role = {
  id: string
  name: string
  projectId: string | null
  // Only the desktop composition root may add the temporary slot after parsing.
  access: "mock" | "read-only" | "temporary" | "study" | "team"
}
export type ResearchNode = {
  id: string
  // One formal home, or none. Other display entries never change this value.
  projectId: string | null
  parentId: string | null
  kind: "project" | "topic" | "direction" | "question"
  title: string
  summary: string
  next?: string
  roleId?: string
  materialIds?: string[]
  shortTitle?: string
  modifiedAt?: number
  status?: "current" | "proposal"
  source?: string
  previewIds?: string[]
  // A trial may group the same scientific objects differently from active projects.
  form?: string
  article?: string
  relatedIds?: string[]
  reader?: Pick<ResearchRecord, "navigation" | "groupIds" | "owner" | "at">
}
// A project may participate without owning a topic. Reading another project's
// material is a different action, even when both projects study the same thing.
export type ResearchRelation = {
  projectId: string
  detail: string
  source: string
} & (
  { kind: "participates"; nodeId: string } | { kind: "uses" | "considering"; materialId: string }
)
export type Progress = {
  id: string
  projectId: string | null
  source?: string
  questionId: string
  period: number
  title: string
  detail: string
  previous: { id: string; relation: "continues" | "reference" }[]
  reader?: { at: Origin; missingReferences?: string[] }
}
// A quotation captures its text and version when picked up, not when sent.
export type Clip = {
  sourceId: string
  projectId: string | null
  kind: "node" | "event" | "material" | "message" | "note" | "file"
  title: string
  text: string
  source: string
  version: string
  roleId?: string
  questionId?: string
  excerpt?: boolean
  paperRect?: number[]
  // A placement can point back to one existing annotation without copying ownership.
  annotationId?: string
}
// A sky is a projection of existing ids. A region has no research or storage identity.
export type SkyRegion = { id: string; title: string; nodeIds: string[] }
export type SkyOverview = { regions: SkyRegion[]; looseNodeIds: string[] }
export type ResearchData = {
  schema: 1 | 2
  sky?: SkyOverview
  studyTitle?: string
  studyFiles?: { title: string; path: string }[]
  reader?: Pick<ResearchIndex, "root" | "references" | "relations">
  id: string
  version: string
  roles: Role[]
  nodes: ResearchNode[]
  events: Progress[]
  materials: Clip[]
  relations?: ResearchRelation[]
  initial: {
    roleId?: string
    questionId?: string
    boardId: string
    materialId?: string
  }
}

// The initial target is only a navigation hint. Browsing never changes the
// active workspace directory, role or composer.
export type ClusterView = {
  kind: "cluster"
  revealId?: string
  // Locate a star in the containing field without descending into its children.
  locateOnly?: boolean
  // A hint for navigation and placement within the star map only.
  viaProjectId?: string
}
export type ClusterPoint = { x: number; y: number }
export type ClusterRank = 0 | 1 | 2
export type ClusterMark = { position?: ClusterPoint; rank?: ClusterRank }
export type ClusterMarks = Readonly<Record<string, ClusterMark>>
export type ClusterChange = {
  nodeId: string
  // Omission preserves a field. null restores its data-derived default.
  position?: ClusterPoint | null
  rank?: ClusterRank | null
}
export interface ClusterPort {
  projectId: string | null
  marks: ClusterMarks
  updateMarks(changes: readonly ClusterChange[]): void
}

export type ResearchView =
  | ClusterView
  | { kind: "timeline" | "tree"; revealId?: string }
  | { kind: "read"; nodeId: string; eventId?: string }
  | { kind: "source"; clip: Clip }
export type View =
  | ResearchView
  | AssetView
  | { kind: "papers"; revealId?: string }
  | {
      kind: "file"
      fileId: string
      name: string
      origin?: { id: string; path: string }
      version?: string
    }
  | { kind: "chat"; roleId: string }
  | { kind: "board"; boardId: string }
  | { kind: "blank" }

// A board's links are references for discovery, never a routing or permissions rule.
export type BoardSummary = { id: string; name: string; nodeIds?: string[] }
export type ResearchTarget = { nodeId: string; viaProjectId?: string }
export type ResearchCommand = ResearchTarget &
  (
    | { kind: "read"; placement: "reuse" | "tab" | "right" }
    | { kind: "locate"; view: "cluster" | "tree" | "timeline" }
    | { kind: "chat"; roleId: string }
    | { kind: "new-board" }
    | { kind: "link-board" | "open-board"; boardId: string }
  )
export interface ResearchActions {
  boards: readonly BoardSummary[]
  dispatch(command: ResearchCommand): void
}

// The shell translates intents into placements. No view gets a model-send callback.
export interface PanePort {
  reading?: ReadingPort
  data: ResearchData
  viewId: string
  actions?: ResearchActions
  open(view: View): void
  openMarkdown?(link: string): void
  openArticle?(nodeId: string, line: number): void
  reopenExcerpt?(clip: Clip): void
  quote(clip: Clip, explicitRoleId?: string): void
  place(clip: Clip): void
  beginDrag(event: PointerEvent<Element>, clip: Clip): void
}
export interface ResearchPaneProps extends PanePort {
  view: ResearchView
  // The shell owns shared positions. state/saveState belong to one tab.
  cluster?: ClusterPort
  state: Fields
  saveState(next: Fields): void
}
export interface ChatController {
  // null means that the user must choose a recipient. Explicit drops win over preferences.
  recipientFor(clip: Clip, explicitRoleId?: string): string | null
  focus(roleId: string): void
  attach(roleId: string, clip: Clip): void
}
export interface ChatPaneProps extends PanePort {
  modelPicker?: import("react").ReactNode
  roleId: string
  controller: ChatController
  changeRole(roleId: string): void
}

// Root is the shared collection for a dataset. Keep old project keys for compatibility.
export type CatalogScopeKey = `catalog:${string}:root` | `catalog:${string}:project:${string}`
export type ScopeKey =
  "abc:root" | "abc:project:A" | "abc:project:B" | "abc:project:C" | CatalogScopeKey
export type DocumentKey = ScopeKey | "abc:boards" | `abc:window:${string}`
export type DocumentBody = { schema: 1; data: Fields }
export type Snapshot = {
  key: DocumentKey
  revision: number
  body: DocumentBody | null
}
export type DocumentAction =
  | { kind: "read"; key: DocumentKey }
  | { kind: "patch"; key: ScopeKey; base: number; boards: Fields[]; marks?: ClusterMarks }
  | { kind: "save"; key: DocumentKey; base: number; body: DocumentBody }
export type Exchange = (action: DocumentAction, requestId: string) => Promise<Snapshot>
export interface WorkspaceStorage {
  patch?(key: ScopeKey, base: number, boards: Fields[], marks?: ClusterMarks): Promise<Snapshot>
  read(key: DocumentKey): Promise<Snapshot>
  save(key: DocumentKey, base: number, body: DocumentBody): Promise<Snapshot>
}
export class WorkspaceError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = "WorkspaceError"
    this.code = code
  }
}
export type WorkspaceSource = {
  data: ResearchData
  controller: ChatController
  storage: WorkspaceStorage
}
export interface ReaderPort {
  diagnostics: Diagnostic[]
  reload(): Promise<Report<WorkspaceSource>>
}
export interface WorkspaceProps {
  assets?: AssetFeature
  reading?: ReadingSession
  readerPort?: ReaderPort
  mode?: "codex" | "mock"
  data: ResearchData
  ResearchPane: ComponentType<ResearchPaneProps>
  ChatPane: ComponentType<ChatPaneProps>
  controller: ChatController
  storage: WorkspaceStorage
  close(): void
}
// Submission points for independent module builds and final composition.
export interface ShellModule {
  Workspace: ComponentType<WorkspaceProps>
}
export interface ResearchModule {
  ResearchPane: ComponentType<ResearchPaneProps>
  parseResearchData(value: unknown): ResearchData
}
export interface SessionModule {
  ChatPane: ComponentType<ChatPaneProps>
  createChatController(data: ResearchData, temporary?: TemporaryChat): ChatController
  createWorkspaceStorage(exchange: Exchange): WorkspaceStorage
}
