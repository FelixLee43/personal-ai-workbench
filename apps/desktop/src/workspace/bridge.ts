import { invoke } from "@tauri-apps/api/core"
import { WorkspaceError, type Exchange, type Snapshot } from "./api"

// Only the integrated desktop composition root selects this transport.
export const exchangeWorkspace: Exchange = async (action, requestId) => {
  const response = await invoke<{
    id: string
    reply:
      | { kind: "workspace"; snapshot: Snapshot }
      | { kind: "error"; fault: { code: string; message: string } }
  }>("exchange", { request: { version: 1, id: requestId, command: { kind: "workspace", action } } })
  if (response.id !== requestId) throw new WorkspaceError("invalid", "工作区回执编号不匹配")
  const reply = response.reply
  if (reply.kind === "error") throw new WorkspaceError(reply.fault.code, reply.fault.message)
  if (reply.kind !== "workspace" || reply.snapshot.key !== action.key)
    throw new WorkspaceError("invalid", "工作区回执与文档不匹配")
  return reply.snapshot
}
