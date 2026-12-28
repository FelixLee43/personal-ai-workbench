// Only public operations are projected. Never send raw protocol frames, tool arguments,
// model reasoning or tool payloads to the transcript. This view is not a second log.
const names = {
  study_lookup: "查阅资料",
  colleagues: "查找同事",
  last_reply: "读取答复",
  prepare_task: "拟定委托",
}
const bounded = (s, n = 2400) => {
  const text = String(s ?? "")
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(
      /(bearer\s+|(?:api[-_]?key|password|token|secret)["']?\s*[:=]\s*["']?)([^\s"',;]+)/gi,
      "$1•••",
    )
    .replace(/\b(?:sk-|ghp_|github_pat_)[a-zA-Z0-9_-]{12,}/g, "•••")
  return text.length > n ? text.slice(0, n) + " …" : text
}
function operation(i, done) {
  const row = {
    id: i.id,
    state:
      i.success === false ||
      ["failed", "declined", "denied", "cancelled", "aborted"].includes(i.status)
        ? "failed"
        : done
          ? "done"
          : "working",
  }
  switch (i.type) {
    case "commandExecution":
      if (i.exitCode != null && i.exitCode !== 0) row.state = "failed"
      return {
        ...row,
        label: "命令",
        detail: bounded(i.command, 1200),
        output: bounded(i.aggregatedOutput),
        exit: i.exitCode,
        duration: i.durationMs,
      }
    case "fileChange":
      return {
        ...row,
        label: "文件更改",
        detail: bounded(i.changes?.map((c) => c.path).join("\n")),
      }
    case "dynamicToolCall":
      return {
        ...row,
        label: Object.hasOwn(names, i.tool) ? names[i.tool] : bounded(i.tool || "工具", 80),
      }
    case "mcpToolCall":
      return { ...row, label: bounded([i.server, i.tool].filter(Boolean).join(" · "), 100) }
    case "webSearch":
      return { ...row, label: "搜索", detail: bounded(i.query) }
    case "agentMessage":
      if (i.phase === "commentary" && i.text && done)
        return { ...row, label: "进度", detail: bounded(i.text) }
  }
}
export function record(rows, method, p) {
  if (method === "item/commandExecution/outputDelta") {
    const row = rows.find((r) => r.id === p.itemId && r.label === "命令")
    if (row) row.output = bounded(row.output + p.delta)
    return
  }
  if (!p.item || !["item/started", "item/completed"].includes(method)) return
  const next = operation(p.item, method === "item/completed")
  if (!next) return
  const prev = rows.find((r) => r.id === next.id)
  if (prev) {
    if (prev.output && !next.output) next.output = prev.output
    Object.assign(prev, next)
  } else rows.push(next)
}
export function activities(turn) {
  const rows = []
  for (const item of turn.items)
    record(rows, item.status === "inProgress" ? "item/started" : "item/completed", { item })
  return rows
}
