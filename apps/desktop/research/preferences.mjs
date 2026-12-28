import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { save } from "./window-hub.mjs"
import { checkedSettings } from "./model-options.mjs"

export const version = "0.9.0"
const openings = ["restore", "empty", "four", "cluster", "tree", "papers", "temporary"]
export const initialPreferences = { startup: "restore", model: null, effort: null }
export function normalizePreferences(input, options) {
  if (!openings.includes(input?.startup)) throw Error("启动选项不可用")
  if (!input.model) return { ...initialPreferences, startup: input.startup }
  const value = checkedSettings(options, input)
  return { startup: input.startup, model: value.model, effort: value.effort ?? null }
}
export function requireEdition(windows, edition) {
  for (const w of windows.values())
    if (w.edition !== edition) throw Error("资料正在同步，暂时保留当前窗口。")
}
export function preferences(base, notify) {
  const path = join(base, "preferences.json")
  let current = initialPreferences
  if (existsSync(path)) {
    try {
      const row = JSON.parse(readFileSync(path, "utf8"))
      if (openings.includes(row.startup) && (!row.model || typeof row.model === "string"))
        current = row
    } catch {
      /* use the built-in defaults without writing over a damaged file */
    }
  }
  return {
    get: () => current,
    set(input, models) {
      const next = normalizePreferences(input, models)
      save(path, next)
      current = next
      notify(next)
      return next
    },
  }
}
