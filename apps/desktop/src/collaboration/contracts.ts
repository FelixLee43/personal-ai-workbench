// Wire fields mirror wb_contracts::activity. A page contains observations, not permissions.
export type ActivityTarget = {
  thread_id: string
  turn_id: string | null
  status: string | null
}
export type ActivityItem = {
  id: string
  kind:
    "user" | "reply" | "sent" | "received" | "wait" | "subagent" | "tool" | "change" | "approval"
  text: string
  truncated: boolean
  status: string | null
  source_thread_id: string | null
  targets: ActivityTarget[]
}
export type ActivityTurn = {
  id: string
  status: string
  started_at_ms: number | null
  items: ActivityItem[]
}
export type ActivityPage = {
  thread_id: string
  turns: ActivityTurn[]
  next: string | null
  warnings: string[]
}
export type ReadActivity = (threadId: string, cursor: string | null) => Promise<ActivityPage>

// Scope names one trusted service/account context. An absent scope cannot identify a person.
export type ThreadRef = { scope: string; threadId: string }
export type Binding = ThreadRef & {
  owner: string
  name: string
  role: "primary" | "branch" | "former"
  duties: string
  entry: string | null
}
export type Roster = { version: 1; bindings: Binding[] }
export type Identity =
  | { state: "matched"; binding: Binding }
  | { state: "unregistered" | "ambiguous" | "invalid"; reason: string }
export type ResolveIdentity = (roster: unknown, ref: ThreadRef) => Identity

// Explicit links only. Several exchanges can belong to one task. Neither implies a research edge.
export type ItemRef = ThreadRef & { turnId: string; itemId: string }
export type StudyRef = { datasetId: string; studyId: string; eventId?: string }
export type TaskLink = {
  source: ItemRef
  taskId: string
  title: string
  studies: StudyRef[]
}
export type CollaborationProps = {
  threadId: string
  readActivity: ReadActivity
  threadTitle?: (threadId: string) => string | undefined
  openThread?: (threadId: string) => void
  directory?: { scope: string; roster: unknown; resolve: ResolveIdentity; links: TaskLink[] }
}
