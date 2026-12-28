import { invoke } from "@tauri-apps/api/core"
import type { ActivityPage, ReadActivity, Roster } from "./collaboration/contracts"

export type Project = { id: string; name: string }
export type Thread = { id: string; title: string; project_id: string | null; updated_at: number }
export type TurnText = { id: string; role: "user" | "assistant"; text: string }
type Catalog = {
  kind: "codex_catalog"
  projects: Project[]
  threads: Thread[]
  notice: string | null
  directory?: { scope: string; roster: Roster }
}
type History = {
  kind: "codex_history"
  thread_id: string
  messages: TurnText[]
  next: string | null
}

export type TestSession = {
  kind: "test_chat"
  key: string
  revision: number
  messages: TurnText[]
  busy: boolean
  error: string | null
}
export type TestSummary = { key: string; title: string; busy: boolean }
type TestAction =
  | { kind: "new" }
  | { kind: "read"; key: string }
  | { kind: "send"; key: string; revision: number; text: string }
  | { kind: "list" }
  | { kind: "end"; key: string; revision: number }

async function exchange(
  command:
    | { kind: "codex_catalog" }
    | { kind: "codex_history"; thread_id: string; cursor: string | null; view?: "activity" }
    | { kind: "test_chat"; action: TestAction },
  id: string = crypto.randomUUID(),
) {
  const request = { version: 1, id, command }
  const response = await invoke<{
    id: string
    reply:
      | Catalog
      | History
      | { kind: "codex_activity"; page: ActivityPage }
      | TestSession
      | { kind: "test_list"; sessions: TestSummary[] }
      | { kind: "test_ended" }
      | { kind: "error"; fault: { message: string } }
  }>("exchange", { request })
  if (response.id !== request.id) throw Error("响应编号不匹配")
  if (response.reply.kind === "error") throw Error(response.reply.fault.message)
  return response.reply
}

export async function catalog() {
  const data = await exchange({ kind: "codex_catalog" })
  if (data.kind !== "codex_catalog") throw Error("无法读取项目清单")
  return data
}

export async function history(thread_id: string, cursor: string | null) {
  const data = await exchange({ kind: "codex_history", thread_id, cursor })
  if (data.kind !== "codex_history" || data.thread_id !== thread_id) throw Error("对话标识不匹配")
  if (cursor && data.next === cursor) throw Error("分页游标未更新")
  return data
}

export const activity: ReadActivity = async (thread_id, cursor) => {
  const data = await exchange({ kind: "codex_history", thread_id, cursor, view: "activity" })
  if (data.kind !== "codex_activity" || data.page.thread_id !== thread_id)
    throw Error("协作记录与当前对话不匹配")
  if (cursor && data.page.next === cursor) throw Error("协作记录分页游标未更新")
  return data.page
}

export async function testChat(
  action: Exclude<TestAction, { kind: "list" | "end" }>,
  requestId?: string,
) {
  const data = await exchange({ kind: "test_chat", action }, requestId)
  if (
    data.kind !== "test_chat" ||
    !data.key.startsWith("test:") ||
    (action.kind !== "new" && action.key !== data.key)
  )
    throw Error("测试对话标识不匹配")
  return data
}
export async function testList() {
  const data = await exchange({ kind: "test_chat", action: { kind: "list" } })
  if (data.kind !== "test_list") throw Error("无法读取测试对话")
  return data.sessions
}
export async function endTest({ key, revision }: TestSession) {
  const data = await exchange({ kind: "test_chat", action: { kind: "end", key, revision } })
  if (data.kind !== "test_ended") throw Error("无法确认对话已结束")
}
