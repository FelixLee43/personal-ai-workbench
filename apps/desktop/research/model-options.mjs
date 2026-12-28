// Options come from this Codex installation. Reading them never resumes a thread.
import { home } from "./load.mjs"
export async function modelOptions(client) {
  const choices = []
  const seen = new Set()
  let cursor
  do {
    const page = await client.call("model/list", { includeHidden: false, limit: 100, cursor })
    for (const m of page.data) {
      if (!m.model || m.hidden || choices.some((c) => c.model === m.model)) continue
      choices.push({
        model: m.model,
        name: m.displayName || m.model,
        default: m.isDefault,
        efforts: m.supportedReasoningEfforts.map((v) => v.reasoningEffort),
        effort: m.defaultReasoningEffort,
      })
    }
    cursor = page.nextCursor
    if (cursor && seen.has(cursor)) throw Error("模型列表分页异常")
    seen.add(cursor)
  } while (cursor)
  if (!choices.length) throw Error("未取得可用模型")
  const { config } = await client
    .call("config/read", { cwd: home, includeLayers: false })
    .catch(() => ({}))
  const model = config?.model || (choices.find((m) => m.default) ?? choices[0]).model
  return {
    choices,
    model,
    effort: config?.model_reasoning_effort ?? choices.find((m) => m.model === model)?.effort,
  }
}
export function checkedSettings(options, settings) {
  if (!settings) return
  const { model, effort } = settings
  const item = options?.choices.find((m) => m.model === model)
  if (!item || (item.efforts.length ? !item.efforts.includes(effort) : effort != null))
    throw Error("请重新选择可用模型和思考深度")
  return { model, ...(effort && { effort }) }
}
export async function steer(client, threadId, expectedTurnId, text, request, elements, images) {
  if (!threadId || !expectedTurnId || !text?.trim() || !request)
    throw Error("无法核对当前轮次，已保留草稿")
  const { turnId } = await client.call("turn/steer", {
    threadId,
    expectedTurnId,
    clientUserMessageId: request,
    input: [
      { type: "text", text, text_elements: elements ?? [] },
      ...(images ?? []).map((url) => ({ type: "image", url })),
    ],
  })
  if (turnId !== expectedTurnId) throw Error("补充回执不符，未另开一轮")
  return turnId
}
