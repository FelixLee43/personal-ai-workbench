import { invoke, isTauri } from "@tauri-apps/api/core"

export type Key = { project_id: string; task_id: string }
export type Scope =
  | { kind: "global" }
  | { kind: "project"; project_id: string }
  | { kind: "member"; project_id: string; member_id: string }
export type Spec = {
  key: Key
  member_id: string
  session_id: string
  created_by: string
  source: string
  text: string
}
export type Status =
  | { kind: "queued" | "dispatching" | "running" }
  | { kind: "waiting"; question: { id: string; revision: number; text: string } }
  | { kind: "delivered"; result: string }
  | { kind: "failed" | "unknown"; reason: string }
export type Task = {
  spec: Spec
  created_seq: number
  updated_seq: number
  attempt: number
  status: Status
}
type Answer = { key: Key; question_id: string; revision: number; text: string }
type Change =
  | { kind: "submitted"; task: Spec }
  | { kind: "paused" | "resumed"; scope: Scope }
  | ({ kind: "answered" } & Answer)
  | { kind: "attempt"; key: Key; attempt: number; status: Status }
export type Entry = { seq: number; unix_ms: number; request_id: string | null; change: Change }
type Write =
  | { kind: "submit"; task: Spec }
  | { kind: "pause" | "resume"; scope: Scope }
  | ({ kind: "answer" } & Answer)
type Read = { kind: "events" | "snapshot"; after: number; limit: number }
type Reply =
  | { kind: "events"; watermark: number; events: Entry[]; next: number | null }
  | { kind: "snapshot"; watermark: number; tasks: Task[]; paused: Scope[]; next: number | null }
  | { kind: "receipt"; seq: number }
  | { kind: "error"; fault: { code: string; message: string } }

export function identity(key: Key) {
  return key.project_id + "/" + key.task_id
}

async function exchange(command: Read | Write) {
  if (!isTauri()) throw Error("请从本机桌面程序连接后台")
  const id = crypto.randomUUID()
  const { reply } = await invoke<{ reply: Reply }>("exchange", { request: { version: 1, id, command } })
  if (reply.kind === "error") throw Error(reply.fault.message)
  return reply
}

export async function write(command: Write) {
  const reply = await exchange(command)
  if (reply.kind !== "receipt") throw Error("未取得写入回执")
  return reply.seq
}

export type Data = { tasks: Task[]; paused: Scope[]; events: Entry[]; cursor: number }
export const initial: Data = { tasks: [], paused: [], events: [], cursor: 0 }

// Read a bounded history window ending at the first snapshot's watermark.
// Later changes are picked up by the next refresh. Never poll the executor.
export async function refresh(old: Data): Promise<Data> {
  const first = await exchange({ kind: "snapshot", after: 0, limit: 16 })
  if (first.kind !== "snapshot") throw Error("缺少任务快照")
  if (first.watermark === old.cursor) return old
  const tasks = [...first.tasks]
  let next = first.next
  while (next !== null && next <= first.watermark) {
    const page = await exchange({ kind: "snapshot", after: next, limit: 16 })
    if (page.kind !== "snapshot") throw Error("快照读取中断")
    tasks.push(...page.tasks.filter((t) => t.created_seq <= first.watermark))
    next = page.next
  }
  const floor = Math.max(0, first.watermark - 200)
  const kept = old.cursor > first.watermark ? [] : old.events.filter((e) => e.seq > floor)
  let after = kept.at(-1)?.seq ?? floor
  while (after < first.watermark) {
    const page = await exchange({ kind: "events", after, limit: 16 })
    if (page.kind !== "events") throw Error("记录读取中断")
    const slice = page.events.filter((e) => e.seq <= first.watermark)
    if (!slice.length) throw Error("记录序号中断，请刷新")
    kept.push(...slice)
    after = slice[slice.length - 1].seq
  }
  return { tasks: tasks.reverse(), events: kept, paused: first.paused, cursor: first.watermark }
}
