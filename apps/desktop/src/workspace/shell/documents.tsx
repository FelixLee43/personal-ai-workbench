import { useState, useCallback, useMemo, useRef, useEffect, useLayoutEffect } from "react"
import { isTauri } from "@tauri-apps/api/core"
import { getCurrentWindow } from "@tauri-apps/api/window"
import type { ClusterPort, ResearchData, WorkspaceStorage } from "../api"
import { applyClusterChanges } from "../clusterState"
import { markIds, markKey, skyRoots } from "../research/data"
import type { WindowViews } from "./resume"
import { groups, type Boards, type Layout } from "./layout"
import {
  displayBoards,
  empty,
  load,
  persist,
  rebase,
  withMarks,
  type Content,
  type Directory,
  type Version,
} from "./collection"

function changes(a: Version, b: Version) {
  return a.parts.flatMap(({ scope, snapshot }, i) => {
    const v = b.parts[i].snapshot.revision
    return v === snapshot.revision ? [] : [scope.label + " v" + snapshot.revision + " → v" + v]
  })
}

export function useDirectory(
  storage: WorkspaceStorage,
  scopes: Directory[],
  data: ResearchData,
  views?: WindowViews,
  arrange?: (initial: Content) => Content,
) {
  const scope = scopes[0]
  const nodeIds = useMemo(() => markIds(data), [data])
  const initialIds = useRef(nodeIds)
  const [seed] = useState(() => {
    const initial = empty(data, scope)
    return arrange ? arrange(initial) : initial
  })
  const [previous, rememberLayout] = useState<Layout>()
  const [content, show] = useState(seed)
  const latest = useRef(seed)
  const [base, commit] = useState<Version>()
  const confirmed = useRef<Version | undefined>(undefined)
  const [backup, keep] = useState<Content>()
  const [review, requestReview] = useState(false)
  const [epoch, remount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [problem, report] = useState("")
  const blocked = useRef(false)
  const pending = useRef<Promise<boolean> | null>(null)
  const [compare, setCompare] = useState<Version>()
  const [reading, setReading] = useState(false)
  const key = scope.key
  const setLayout = useCallback((edit: (old: Layout) => Layout) => {
    const v = latest.current,
      layout = edit(v.layout)
    if (layout !== v.layout) show((latest.current = { ...v, layout }))
  }, [])
  const marks = content.layout.clusterMarks
  const cluster = useMemo<ClusterPort>(
    () => ({
      projectId: scope.id,
      marks: marks ?? {},
      updateMarks(changes) {
        // A second pane can commit a rank while the first is still dragging.
        setLayout((old) => {
          const next = applyClusterChanges(old.clusterMarks, changes, nodeIds)
          const changed = changes.some(({ nodeId }) => {
            const a = old.clusterMarks?.[nodeId],
              b = next[nodeId]
            return (
              a?.rank !== b?.rank ||
              a?.position?.x !== b?.position?.x ||
              a?.position?.y !== b?.position?.y
            )
          })
          return changed ? { ...old, clusterMarks: next } : old
        })
      },
    }),
    [scope.id, marks, nodeIds, setLayout],
  )
  const setBoards = useCallback((edit: (old: Boards) => Boards) => {
    const v = latest.current
    const boards = edit(v.boards)
    if (boards !== v.boards) show((latest.current = { ...v, boards }))
  }, [])
  const apply = useCallback((remote: Version) => {
    blocked.current = false
    requestReview(false)
    commit((confirmed.current = remote))
    show((latest.current = remote.value))
    remount((x) => x + 1)
    setCompare(undefined)
    report("")
  }, [])
  useEffect(() => {
    let cancelled = false
    load(storage, scopes, seed, initialIds.current, views)
      .then((v) => {
        if (!cancelled) apply(v)
      })
      .catch((e) => {
        if (!cancelled) report("未能读取，已停止保存。" + String(e))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [storage, scopes, seed, apply, views])
  // A page reload need not pass through the Tauri close guard. Never put
  // draft messages or board bodies into the window's resume record.
  useEffect(() => {
    if (!views || loading || !confirmed.current) return
    function remember() {
      try {
        views?.save(key, latest.current.layout)
      } catch (e) {
        report(String(e))
      }
    }
    remember()
    window.addEventListener("pagehide", remember)
    return () => window.removeEventListener("pagehide", remember)
  }, [views, key, loading])
  // Only one write at a time. A newer edit is never marked clean by an earlier receipt.
  const flush = useCallback(
    async function flush(explicit = false): Promise<boolean> {
      if (pending.current) {
        if (!(await pending.current)) return false
        return flush(explicit)
      }
      const saved = confirmed.current,
        v = latest.current
      if (!saved) return true
      if (views) {
        try {
          views.save(key, v.layout)
        } catch (e) {
          report(String(e))
          return false
        }
      }
      if (saved.value === v && !(explicit && !saved.parts[0].snapshot.revision)) return true
      if (blocked.current) return false
      setSaving(true)
      const task = Promise.resolve()
        .then(async () => {
          await persist(
            storage,
            saved,
            v,
            explicit,
            nodeIds,
            !!views,
            () => latest.current,
            (next, live) => {
              commit((confirmed.current = next))
              show((latest.current = live))
            },
          )
          requestReview(false)
          report("")
          return true
        })
        .catch((e) => {
          blocked.current = true
          const stale = ["stale", "conflict"].includes(e?.code) || /stale|conflict/i.test(String(e))
          report(
            stale
              ? "版本冲突，已保留本地内容。请读取对照后再保存。"
              : "保存未确认，已停止自动写入。" + String(e),
          )
          return false
        })
        .finally(() => {
          pending.current = null
          setSaving(false)
        })
      pending.current = task
      return task
    },
    [storage, key, views, nodeIds],
  )
  // A peer patch replaces only the board catalogue. Loading a fresh layout
  // here would also reset the reader, the conversation and their scroll anchors.
  useEffect(() => {
    if (!window.researchDesk || !views || !storage.patch) return
    let debounce: number | undefined,
      stopped = false
    const queue = () => {
      clearTimeout(debounce)
      debounce = window.setTimeout(async () => {
        const saved = confirmed.current,
          v = latest.current
        if (stopped || blocked.current) return
        if (
          !saved ||
          pending.current ||
          v.boards !== saved.value.boards ||
          v.layout.clusterMarks !== saved.value.layout.clusterMarks
        )
          return queue()
        try {
          const remote = await load(storage, scopes, seed, nodeIds, views)
          if (stopped || blocked.current) return
          if (saved !== confirmed.current || latest.current.boards !== v.boards || pending.current)
            return queue()
          const next = {
            ...remote.value,
            layout: withMarks(latest.current.layout, remote.value.layout.clusterMarks),
          }
          commit((confirmed.current = { ...remote, value: next }))
          show((latest.current = next))
        } catch (e) {
          report("同步面板失败：" + String(e))
        }
      }, 200)
    }
    window.addEventListener("wb:boards", queue)
    return () => {
      stopped = true
      clearTimeout(debounce)
      window.removeEventListener("wb:boards", queue)
    }
  }, [views, storage, seed, nodeIds, scopes])
  const dirty = !!base && base.value !== content
  // Reading, panning and zooming should not continually resave the entire board.
  // Flush those changes with the next edit, explicit save, dataset change or close.
  const edited =
    !!base && (base.value.boards !== content.boards || base.value.layout.clusterMarks !== marks)
  useEffect(() => {
    if (!edited || review || problem || saving || compare || reading) return
    // Local browser previews have no native close guard before a page reload.
    const delay = window.researchDesk ? 450 : views && !isTauri() ? 250 : 1800
    const timer = window.setTimeout(() => void flush(), delay)
    return () => clearTimeout(timer)
  }, [content.boards, marks, edited, review, problem, saving, compare, reading, base, flush, views])
  async function read() {
    if (pending.current || reading) return
    setReading(true)
    blocked.current = true
    try {
      const v = await load(storage, scopes, seed, nodeIds, views)
      if (confirmed.current)
        v.value.layout = withMarks(latest.current.layout, v.value.layout.clusterMarks)
      if (!confirmed.current) apply(v)
      else setCompare(v)
    } catch (e) {
      report("读取未确认，本地内容保留。" + String(e))
    } finally {
      setReading(false)
    }
  }
  async function leave() {
    if (reading) return false
    if (!confirmed.current) return true
    if (review && dirty) return window.confirm("找回的本地副本还没有保存。确认放弃并离开吗？")
    if (await flush()) {
      if (confirmed.current?.value === latest.current) return true
      // Newer edits may have arrived while the explicit save was in flight.
      if ((await flush()) && confirmed.current?.value === latest.current) return true
    }
    return window.confirm("工作区有未保存的修改。仍要放弃本地修改并离开吗？")
  }
  return {
    layout: content.layout,
    previous,
    entry() {
      rememberLayout(previous ?? latest.current.layout)
      const layout = structuredClone(seed.layout)
      for (const g of groups(layout.root))
        for (const t of g.tabs)
          if (t.view.kind === "board") t.view.boardId = latest.current.boards.list[0].id
      setLayout((current) => withMarks(layout, current.clusterMarks))
    },
    resume() {
      if (previous) setLayout((current) => withMarks(previous, current.clusterMarks))
      rememberLayout(undefined)
    },
    cluster,
    boards: { value: content.boards, set: setBoards },
    setLayout,
    epoch,
    loading,
    revision: base?.parts[0].snapshot.revision,
    multi: base?.parts.slice(1).some((p) => p.snapshot.revision > 0),
    changes: base && compare && changes(base, compare),
    scopes,
    dirty,
    edited,
    problem,
    saving,
    reading,
    flush,
    read,
    leave,
    compare,
    backup,
    blocked: blocked.current,
    legacy: base?.legacy,
    review,
    accept() {
      if (compare) {
        const live = latest.current
        const value = {
          ...compare.value,
          layout: withMarks(live.layout, compare.value.layout.clusterMarks),
        }
        keep(rebase(confirmed.current!.value, live, value))
        apply({ ...compare, value })
      }
    },
    cancel() {
      setCompare(undefined)
      if (compare && base && !changes(compare, base).length) {
        blocked.current = false
        if (problem) requestReview(true)
        report("")
      } else report("已保留本地修改，保存前请重新读取并核对版本。")
    },
    recover() {
      if (!backup) return
      requestReview(true)
      keep(latest.current)
      show(
        (latest.current = {
          ...backup,
          layout: withMarks(latest.current.layout, backup.layout.clusterMarks),
        }),
      )
      remount((x) => x + 1)
    },
  }
}

type Doc = ReturnType<typeof useDirectory>
function summary(v: Content, other: Content, data: ResearchData, scopes: Directory[]) {
  const nodes = new Map(data.nodes.map((n) => [n.id, n]))
  const labels = new Map<string, string>()
  function label(parent: string | null, id: string) {
    const group = parent && nodes.get(parent)
    const prefix =
      data.schema === 1 ? "" : (group ? (group.shortTitle ?? group.title) : "总目录") + " ／ "
    labels.set(markKey(data, parent, id), prefix + nodes.get(id)!.title)
  }
  for (const n of data.nodes) label(n.parentId, n.id)
  if (data.sky) for (const n of skyRoots(data)) label(null, n.id)
  for (const r of data.relations ?? []) if (r.kind === "participates") label(r.projectId, r.nodeId)
  const marks = Object.entries(v.layout.clusterMarks ?? {})
    .filter(
      ([key, mark]) => JSON.stringify(mark) !== JSON.stringify(other.layout.clusterMarks?.[key]),
    )
    .map(([key, mark]) => {
      const { rank, position } = mark
      const level = rank === undefined ? "" : " " + ["淡显", "常规", "重点"][rank]
      return labels.get(key) + level + (position ? ` (${position.x}, ${position.y})` : "")
    })
  const before = new Map(other.boards.list.map((b) => [b.id, JSON.stringify(b)]))
  const boards = displayBoards(v.boards, scopes)
    .list.filter((_, i) => {
      const b = v.boards.list[i]
      return JSON.stringify(b) !== before.get(b.id)
    })
    .map((b) => {
      const links = b.nodeIds?.map((id) => nodes.get(id)?.title ?? id).join("、")
      return (
        b.name +
        (links ? "（关联 " + links + "）" : "") +
        "　" +
        b.cards.map((c) => c.clip.title + " " + c.clip.text).join("、")
      )
    })
    .join(" ／ ")
  return (
    [marks.length ? "星团　" + marks.join("、") : "", boards].filter(Boolean).join(" ／ ") ||
    "无差异项"
  )
}
export function DirectoryBar({
  doc,
  data,
  quiet,
}: {
  doc: Doc
  data: ResearchData
  quiet?: boolean
}) {
  // The desktop surface only needs a decision when a write cannot be confirmed.
  if (quiet && !doc.problem && !doc.compare && !doc.review && !doc.backup) return null
  const local = { layout: doc.layout, boards: doc.boards.value }
  const disabled = doc.loading || doc.saving || doc.reading
  return (
    <div className="aw-doc">
      {!quiet && (
        <span title="编辑面板、摆放星团或调整星等会自动保存。浏览位置随窗口保存。">
          {doc.loading
            ? "读取中"
            : doc.saving
              ? "保存中"
              : doc.legacy
                ? "旧版数据待保存"
                : doc.revision === undefined
                  ? "未读取"
                  : doc.dirty
                    ? doc.edited
                      ? "有改动"
                      : "视图已调整"
                    : doc.multi
                      ? "已保存"
                      : doc.revision
                        ? "已保存 v" + doc.revision
                        : "新工作区"}
        </span>
      )}
      {(!quiet || doc.review) && (
        <button
          disabled={
            disabled ||
            doc.blocked ||
            doc.revision === undefined ||
            (!doc.dirty && doc.revision > 0)
          }
          onClick={() => void doc.flush(true)}
        >
          {quiet ? "确认保留副本" : "保存"}
        </button>
      )}
      {(!quiet || doc.problem) && (
        <button disabled={disabled || !!doc.compare} onClick={() => void doc.read()}>
          读取对照
        </button>
      )}
      {doc.backup && (
        <button disabled={disabled || !!doc.compare} onClick={doc.recover}>
          找回本地副本
        </button>
      )}
      {doc.review && doc.dirty && <span>已暂停自动保存，核对副本后请手动保存</span>}
      {doc.problem && <span role="alert">{doc.problem}</span>}
      {doc.compare && (
        <div className="aw-compare">
          <b>{doc.changes?.join("、") || "已读取相同版本"}</b>
          <div>本地　{summary(local, doc.compare.value, data, doc.scopes)}</div>
          <div>读取　{summary(doc.compare.value, local, data, doc.scopes)}</div>
          <button onClick={doc.accept}>重载并保留本地副本</button>
          <button onClick={doc.cancel}>继续使用本地</button>
        </div>
      )}
    </div>
  )
}

// WebView2 must await the same save barrier as an in-app directory change.
export function useCloseGuard(enabled: boolean, leave: () => Promise<boolean>) {
  const latest = useRef(leave)
  useLayoutEffect(() => {
    latest.current = leave
  })
  useEffect(() => {
    if (!enabled || !isTauri()) return
    let closing = false
    const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
      if (closing) {
        event.preventDefault()
        return
      }
      closing = true
      try {
        if (!(await latest.current())) event.preventDefault()
      } catch {
        event.preventDefault()
      } finally {
        closing = false
      }
    })
    return () => {
      void unlisten.then((dispose) => dispose())
    }
  }, [enabled])
}
