import type { Fields, ScopeKey } from "../api"
import { groups, remove, readLayout, windowData, tab, type Layout } from "./layout"

// WebView2 profiles can be shared by multiple desktop windows. A native Web
// Lock leases a reusable slot until the owning WebView is gone (also on crash).
export class WindowViews {
  private memory = new Map<ScopeKey, Fields>()
  last?: ScopeKey
  constructor(
    privateKey: string,
    private readonly startup: string = "default",
  ) {
    this.key = privateKey
    if (startup !== "default" && startup !== "restore") return
    try {
      const value = JSON.parse(localStorage.getItem(privateKey) ?? "null")
      if (value && typeof value.scope === "string") {
        const saved = readLayout(value.layout)
        // Closing a window ends its temporary session. Do not restore a fake
        // empty conversation in place of either that session or a legacy tab.
        if (startup === "restore") {
          for (const t of groups(saved.root).flatMap((g) => g.tabs)) {
            if (t.view.kind === "chat" && t.view.roleId === "trial-codex") remove(saved, t.id)
          }
        }
        this.memory.set(value.scope, windowData(saved))
        this.last = value.scope
      }
    } catch {
      /* Invalid local state does not block access to shared content. */
    }
  }
  private key: string
  read(scope: ScopeKey): Layout | undefined {
    const layout = this.memory.get(scope)
    if (layout) return readLayout(layout)
    if (this.startup === "default" || this.startup === "four") return undefined
    const kind = this.startup
    const opened =
      kind === "temporary"
        ? tab({ kind: "chat", roleId: "trial-codex" })
        : kind === "cluster" || kind === "tree" || kind === "papers"
          ? tab({ kind })
          : null
    // A new workspace has no open tabs. The four-pane preset stays available
    // explicitly and the shared board catalogue is loaded independently.
    return {
      root: { id: crypto.randomUUID(), tabs: opened ? [opened] : [], current: opened?.id ?? "" },
      max: null,
      collection: true,
      sidebar: { open: false, width: 232 },
    } satisfies Layout
  }
  save(scope: ScopeKey, layout: Layout) {
    const fields = windowData(layout)
    delete fields.clusterMarks
    const serialized = JSON.stringify({ scope, layout: fields })
    try {
      localStorage.setItem(this.key, serialized)
    } catch {
      throw Error("本窗口的布局无法写入，请检查本机存储空间")
    }
    this.last = scope
    this.memory.set(scope, fields)
  }
}
const windows = new Map<string, Promise<WindowViews>>()
export function resumeWindow(mode: string) {
  const prefix = "wb:window:2:" + mode + ":"
  let window = windows.get(prefix)
  if (!window) {
    window = new Promise<WindowViews>((resolve, reject) => {
      const acquire = (i: number) => {
        if (!navigator.locks) {
          reject(Error("无法获取窗口锁"))
          return
        }
        void navigator.locks
          .request(prefix + i, { ifAvailable: true }, async (lock) => {
            if (!lock) {
              acquire(i + 1)
              return
            }
            resolve(new WindowViews(prefix + i))
            await new Promise<void>(() => {})
          })
          .catch(reject)
      }
      acquire(0)
    })
    windows.set(prefix, window)
  }
  return window
}
