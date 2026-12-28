// Shared boundary for the offline reading pilot. The index, board and conversation
// remain separate sources. Only the host can choose a corpus and mock audience.
import type { Heading, Page } from "../../reader/contracts"
import type { ResearchData, ResearchPaneProps } from "../api"
import type { Content } from "../shell/collection"
import type { Board } from "../shell/layout"

export type Section = Heading & {
  // Inclusive, one-based, through the last line before the next peer/ancestor.
  lastLine: number
  eventIds: string[] // canonical studyId#localId, never a heading or date
}
export type Article = {
  id: string
  version: string
  page: Page
  text: string // original Markdown, including the study declaration
  sections: Section[]
}
export type Book = {
  datasetId: string
  version: string
  articles: ReadonlyMap<string, Article>
}
export type PassageAnchor = {
  kind: "article"
  studyId: string
  heading: string[]
  line: number
  endLine: number
  eventId?: string
  before?: string
  after?: string
}
export type CardAnchor = { kind: "card"; boardId: string; cardId: string }
export type Annotation = {
  id: string
  target: PassageAnchor | CardAnchor
  quote: string // evidence as selected. Moving its display never replaces it.
  version: string // source version at capture
  body: string
  updatedAt: number // Unix milliseconds
}
export type ReadingPosition = { viewId: string; studyId: string; eventId?: string }
export type Grant = {
  roleId: string // an isolated mock conversation only
  studyIds: readonly string[]
  boardIds: readonly string[]
}
export type EntryStamp = {
  id: string
  kind: "annotation" | "note" | "card" | "board"
  title: string
  revision: string // content only. No body, layout or position.
}
export type Notice = {
  added: EntryStamp[]
  changed: EntryStamp[]
  removed: EntryStamp[]
  // First view of an accessible collection: just the directory entry.
  directories: string[]
}
export type ReadingState = {
  annotations: Annotation[]
  visibleBoards: string[]
  // Last delivered directory for each mock role. Never a history of edits.
  delivered: { roleId: string; entries: EntryStamp[] }[]
}
export function initialReadingState(): ReadingState {
  return { annotations: [], visibleBoards: [], delivered: [] }
}
export type ReadingSession = {
  live?: import("./live").LiveStudy
  book: Book
  // Optional trial-only configuration. The ordinary shell keeps its own defaults.
  arrange?: (initial: Content) => Content
  grantsFor?: (boards: readonly Board[]) => readonly Grant[]
  projection?: ResearchData
  rememberReader?: boolean
  state: ReadingState
  update: (change: (before: ReadingState) => ReadingState) => void
  grants: readonly Grant[]
  // Only a timeline explicitly following the reader may reposition itself.
  position: ReadingPosition | null
  reportPosition: (position: ReadingPosition | null) => void
  // Optional scratch revision. Never a path or a filesystem write capability.
  revise?: (studyId: string, baseVersion: string, text: string) => Promise<void>
}
export type ReadingPort = ReadingSession & {
  // The split workspace tracks the visible article. Standalone previews stay passive.
  trackOnShow?: boolean
  boards: readonly Board[]
  // Explicit navigation to an already open tab, not a scroll notification.
  jump?: { eventId?: string; line?: number; consume(): void }
}
export type ArticlePaneProps = ResearchPaneProps & {
  reading: ReadingPort
  view: { kind: "read"; nodeId: string; eventId?: string }
}
export type TimelinePaneProps = ResearchPaneProps & {
  reading: ReadingPort
  view: { kind: "timeline"; revealId?: string }
}
