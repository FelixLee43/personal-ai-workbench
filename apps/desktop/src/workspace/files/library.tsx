import { useEffect, useState } from "react"
import { invoke } from "@tauri-apps/api/core"
import type { LocalFile } from "./markdown"
import "./library.css"

export type Location = { id: string; path: string }
type Roots = { roots: Location[]; busy: boolean; error?: string }
type Listing = { items: { name: string; folder: boolean }[]; path: string; more: boolean }
type ReadResult = Location & { text: string }
type Action =
  | { kind: "roots" | "choose" | "study" }
  | { kind: "revoke"; id: string }
  | ({ kind: "browse" } & Location)
  | { kind: "markdown"; path: string; id?: string }

async function request<T>(op: Action): Promise<T> {
  const id = crypto.randomUUID()
  const res = await invoke<{
    id: string
    reply:
      { kind: "library"; value: T } | { kind: "error"; fault: { code: string; message: string } }
  }>("exchange", {
    request: {
      id,
      version: 1,
      command: { kind: "workspace", action: { kind: "library", request: op } },
    },
  })
  if (res.id !== id) throw Error("目录响应编号不匹配")
  if (res.reply.kind === "error") throw Error(res.reply.fault.message)
  if (res.reply.kind !== "library") throw Error("目录服务未启用")
  return res.reply.value
}
export const roots = () => request<Roots>({ kind: "roots" })
export const loadStudy = () => request<unknown>({ kind: "study" })

export function relativeLink(from: Location, path: string): Location {
  const parts = from.path.split("/").slice(0, -1)
  for (const item of path.replaceAll("\\", "/").split("/")) {
    if (!item || item === ".") continue
    if (item === "..") {
      if (parts.length <= (from.id === "local" ? 1 : 0)) throw Error("链接超出起始目录")
      parts.pop()
    } else parts.push(item)
  }
  return { id: from.id, path: parts.join("/") }
}
export async function readAuthorized(path: string, id?: string): Promise<LocalFile> {
  const value = await request<ReadResult>({ kind: "markdown", path, id })
  if (!value.id || !value.path || typeof value.text !== "string" || (id && id !== value.id))
    throw Error("文件定位异常")
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value.text))
  return {
    id: "approved:" + value.id + "/" + value.path,
    name: value.path.split("/").at(-1)!,
    text: value.text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"),
    version: [...new Uint8Array(hash)]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 12),
    origin: { id: value.id, path: value.path },
  }
}

export function Library({
  open,
  direct,
  close,
  revoke,
}: {
  open: (loc: Location) => void
  direct: (path: string) => void
  close: () => void
  revoke: (id: string) => void
}) {
  const [state, set] = useState<Roots>({ roots: [], busy: false })
  const [folder, go] = useState<Location>()
  const [listing, list] = useState<Listing>()
  const [error, fail] = useState("")
  const [filter, search] = useState("")
  const [path, changePath] = useState("")
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let active = true,
      timer: number | undefined
    async function sync() {
      try {
        const value = await roots()
        if (!active) return
        set(value)
        if (value.busy) timer = window.setTimeout(sync, 600)
        else if (value.error) fail(value.error)
      } catch (e) {
        if (active) fail(String(e))
      }
    }
    void sync()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [revision])
  useEffect(() => {
    search("")
    list(undefined)
    fail("")
    if (!folder) return
    let active = true
    void request<Listing>({ kind: "browse", ...folder }).then(
      (v) => {
        if (active) list(v)
      },
      (e) => {
        if (active) fail(String(e))
      },
    )
    return () => {
      active = false
    }
  }, [folder])
  async function change(op: Action) {
    try {
      fail("")
      await request(op)
      if (op.kind === "revoke") {
        revoke(op.id)
        go(undefined)
      }
      refresh((v) => v + 1)
    } catch (e) {
      fail(String(e))
    }
  }
  const base = state.roots.find((r) => r.id === folder?.id)
  const items = listing?.items
    .filter((i) => i.name.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
  return (
    <div
      className="aw-shade"
      onKeyDown={(e) => {
        if (e.key === "Escape") close()
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section className="aw-library" role="dialog" aria-label="本机文件">
        <header>
          <strong>本机目录 · 只读</strong>
          <button autoFocus onClick={close}>
            关闭
          </button>
        </header>
        <small>
          可直接打开本机 Markdown。常用目录供浏览和查找相对路径，打开文件不会发送给模型。
        </small>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            direct(path.trim().replace(/^"|"$/g, ""))
          }}
        >
          <input
            aria-label="本机 Markdown 路径"
            style={{ width: "80%" }}
            value={path}
            onChange={(e) => changePath(e.target.value)}
            placeholder="完整路径，可带 #标题 或 #L20"
          />
          <button disabled={!path.trim()}>打开</button>
        </form>
        {error && <div role="alert">{error}</div>}
        {!folder ? (
          <>
            <div className="lib-list">
              {state.roots.map((r) => (
                <div key={r.id}>
                  <button onClick={() => go({ id: r.id, path: "" })}>{r.path}</button>
                  <button
                    onClick={() => {
                      if (confirm("从常用目录移除？已保存的摘录保留，仍可通过完整路径打开原件。"))
                        void change({ kind: "revoke", id: r.id })
                    }}
                  >
                    移除目录
                  </button>
                </div>
              ))}
            </div>
            <button disabled={state.busy} onClick={() => void change({ kind: "choose" })}>
              {state.busy ? "请选择文件夹…" : "添加常用目录…"}
            </button>
          </>
        ) : (
          <>
            <header>
              <button
                onClick={() =>
                  go(
                    folder.path
                      ? { ...folder, path: folder.path.split("/").slice(0, -1).join("/") }
                      : undefined,
                  )
                }
              >
                上一级
              </button>
              <span>
                {base?.path}/{folder.path}
              </span>
            </header>
            <input
              autoFocus
              value={filter}
              onChange={(e) => search(e.target.value)}
              placeholder="筛选本层文件或文件夹"
              aria-label="筛选文件"
            />
            <div className="lib-list">
              {items?.map((item) => (
                <button
                  key={item.name}
                  onClick={() => {
                    const loc = {
                      id: folder.id,
                      path: [folder.path, item.name].filter(Boolean).join("/"),
                    }
                    if (item.folder) go(loc)
                    else open(loc)
                  }}
                >
                  {item.name}
                  {item.folder ? " /" : ""}
                </button>
              ))}
              {listing?.more && <small>本层仅列出前 500 项。</small>}
              {items?.length === 0 && <small>本层没有匹配项</small>}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
