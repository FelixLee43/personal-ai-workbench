// Registered once at thread/start. Codex restores the dynamic tools when
// the same workbench-created thread is resumed. No daemon or user config.
function spec(name, description, properties, required = []) {
  return {
    type: "function",
    name,
    description,
    deferLoading: false,
    inputSchema: { type: "object", additionalProperties: false, properties, required },
  }
}
const string = { type: "string" }
export const colleagues = [
  spec("colleagues", "列出科研工作台已登记的统筹和负责人及其标识。", {}),
  spec("last_reply", "按同事标识取其最近公开答复与最新进度。", { member: string }, ["member"]),
]
export const proposal = spec(
  "prepare_task",
  "为一位已登记的同事拟定任务。工作台显示待办供用户确认，尚未派发。",
  { member: string, task: string },
  ["member", "task"],
)
export async function answerTool(handler, m, write) {
  const p = m.params
  let result
  try {
    const data = await handler({
      name: p.tool,
      args: p.arguments ?? {},
      threadId: p.threadId,
      turnId: p.turnId,
    })
    result = {
      success: true,
      contentItems: [
        { type: "inputText", text: typeof data === "string" ? data : JSON.stringify(data) },
      ],
    }
  } catch (e) {
    result = {
      success: false,
      contentItems: [{ type: "inputText", text: String(e.message ?? e).slice(0, 400) }],
    }
  }
  write({ id: m.id, result })
}
