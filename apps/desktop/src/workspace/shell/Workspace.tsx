import { createPortal } from "react-dom"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { PointerEvent as ReactPointer, ReactNode } from "react"
import {
  LibraryBig,
  Maximize2,
  Minimize2,
  Moon,
  Sun,
  Pin,
  PinOff,
  PanelLeft,
  Plus,
  Columns2,
  Rows2,
  X,
} from "lucide-react"
import type {
  Clip,
  ClusterPort,
  Fields,
  PanePort,
  ResearchActions,
  ResearchCommand,
  View,
  WorkspaceProps,
} from "../api"
import { useWorkspaceTheme } from "../appearance"
import { ReaderTools } from "../ReaderTools"
import type { Diagnostic } from "../../reader/contracts"
import {
  activate,
  card,
  current,
  closing,
  reopen,
  dock,
  draft,
  entryName,
  graphKinds,
  graphTitles,
  groups,
  matching,
  minimum,
  owner,
  remove,
  tab,
  title,
  uid,
} from "./layout"
import type { Board, Card, Closed, Group, Layout, Side, Split, Tab, Tree } from "./layout"
import { Sidebar, BlankPane } from "./Sidebar"
import { QuickOpen } from "./QuickOpen"
import { BoardPane, type Moving } from "./Board"
import { DirectoryBar, useCloseGuard, useDirectory } from "./documents"
import { directories, displayBoards, type Directory } from "./collection"
import { buildIndex, entriesAt, skyRoots } from "../research/data"
import { navigation } from "./navigation"
import { track } from "./pointer"
import { outside, useDrafts, type Delivery, type Landing } from "./desk"
import { useCardUndo } from "./undo"
import { isTauri } from "@tauri-apps/api/core"
import { resumeWindow, type WindowViews } from "./resume"
import { Library, readAuthorized, relativeLink, roots, type Location } from "../files/library"
import { MarkdownFile, fileLink, type LocalFile, type Jump } from "../files/markdown"
import "../theme.css"
import "./shell.css"
import "../assets/workbench/entry.css"

type Drag = { tab: Tab } | { clip: Clip; moving?: Moving }
type Zone = { left: number; top: number; width: number; height: number }
type Drop = {
  group: Group
  target?: Tab
  side: Side
  before?: string
  world?: HTMLElement
  zone: Zone
  label: string
}
function hit(el: HTMLElement, d: Drag, layout: Layout, x: number, y: number): Drop | undefined {
  const at = document.elementFromPoint(x, y)
  if (!at || !el.contains(at)) return
  const pane = at.closest<HTMLElement>(".aw-group")
  const g = groups(layout.root).find((v) => v.id === pane?.dataset.group)
  if (!pane || !g) return
  const button = at.closest<HTMLElement>("[data-aw-tab]")
  const target = button ? g.tabs.find((t) => t.id === button.dataset.awTab) : current(g)
  const { left, top, width, height } = pane.getBoundingClientRect()
  const zone = { left, top, width, height }
  const drop: Drop = { group: g, target, side: "center", zone, label: "合并标签" }
  if ("tab" in d) {
    if (button && target) {
      const r = button.getBoundingClientRect(),
        after = x > r.left + r.width / 2
      drop.before = after ? g.tabs[g.tabs.indexOf(target) + 1]?.id : target.id
      drop.zone = { left: after ? r.right - 2 : r.left, top: r.top, width: 3, height: r.height }
      drop.label = "插入标签"
    } else if (!at.closest(".aw-strip")) {
      const u = (x - left) / width,
        v = (y - top) / height
      const m = Math.min(u, 1 - u, v, 1 - v)
      if (m < 0.26) {
        drop.side = m === u ? "left" : m === 1 - u ? "right" : m === v ? "top" : "bottom"
        if (drop.side === "left" || drop.side === "right") zone.width /= 2
        else zone.height /= 2
        if (drop.side === "right") zone.left += zone.width
        if (drop.side === "bottom") zone.top += zone.height
        drop.label = "拆为新栏"
        if (g.tabs.length === 1 && g.tabs[0].id === d.tab.id) return
      }
    }
  } else {
    if (!target) {
      drop.label = "在空白栏打开来源"
      return drop
    }
    if (!button && at.closest(".aw-strip,.aw-tools")) return
    const view = target.view
    if (view.kind === "chat") drop.label = "仅附入草稿"
    else if (view.kind === "board") {
      const world = at.closest<HTMLElement>(".aw-world")
      if (!world && !button) return
      drop.world = world ?? undefined
      drop.label = d.moving?.boardId === view.boardId ? "移动卡片" : "放入面板"
    } else drop.label = "打开来源"
  }
  return drop
}

function Divider({ node, resize }: { node: Split; resize: (ratio: number) => void }) {
  return (
    <div
      className="aw-divider"
      role="separator"
      aria-orientation={node.axis === "x" ? "vertical" : "horizontal"}
      onPointerDown={(e) => {
        e.preventDefault()
        const r = e.currentTarget.parentElement!.getBoundingClientRect(),
          horizontal = node.axis === "x"
        const size = (horizontal ? r.width : r.height) - 6
        const i = horizontal ? 0 : 1
        const min = minimum(node.a)[i],
          max = size - minimum(node.b)[i]
        track(
          e,
          (p) =>
            resize(
              Math.max(
                min,
                Math.min(max, (horizontal ? p.clientX - r.left : p.clientY - r.top) - 3),
              ) / size,
            ),
          () => {},
        )
      }}
    />
  )
}
function resizeNode(n: Tree, id: string, ratio: number) {
  if ("tabs" in n) return
  if (n.id === id) n.ratio = ratio
  else {
    resizeNode(n.a, id, ratio)
    resizeNode(n.b, id, ratio)
  }
}

function revealActiveTab(bar: HTMLElement) {
  const tab = bar.querySelector<HTMLElement>('.aw-tab-item[data-selected="true"]')
  if (!tab || !bar.clientWidth) return
  if (tab.offsetLeft < bar.scrollLeft) bar.scrollLeft = tab.offsetLeft
  else if (tab.offsetLeft + tab.offsetWidth > bar.scrollLeft + bar.clientWidth)
    bar.scrollLeft = tab.offsetLeft + tab.offsetWidth - bar.clientWidth
}

// A window resize can hide the selected tab without changing the split tree.
function observeTabBar(bar: HTMLDivElement) {
  const observer = new ResizeObserver(() => revealActiveTab(bar))
  observer.observe(bar)
  return () => observer.disconnect()
}

// Keep visited panes mounted across tab changes and split-tree reparenting.
// Only attach the active surface to its slot. Never load a restored file until
// the user actually displays its tab.
function Surface({
  id,
  slots,
  children,
}: {
  id: string
  slots: Map<string, HTMLDivElement>
  children: ReactNode
}) {
  const [host] = useState(() => {
    const el = document.createElement("div")
    el.style.height = "100%"
    return el
  })
  const [visited, mount] = useState(false)
  useLayoutEffect(() => {
    const slot = slots.get(id)
    if (!slot) return host.remove()
    if (host.parentElement !== slot) slot.appendChild(host)
    if (!visited) mount(true)
  })
  useLayoutEffect(() => () => host.remove(), [host])
  return visited ? createPortal(children, host) : null
}

function Pane({
  port,
  cluster,
  t,
  props,
  assets,
  save,
  changeRole,
}: {
  port: PanePort
  cluster: ClusterPort
  t: Tab
  props: Pick<WorkspaceProps, "ChatPane" | "ResearchPane" | "controller">
  assets?: WorkspaceProps["assets"]
  save: (id: string, next: Fields) => void
  changeRole: (id: string) => void
}) {
  const { ChatPane, ResearchPane, controller } = props
  const saveState = useCallback((state: Fields) => save(t.id, state), [t.id, save])
  const v = t.view
  if (v.kind === "papers") {
    const Papers = assets?.Papers
    return Papers ? (
      <Papers {...port} state={t.state} saveState={saveState} revealId={v.revealId} />
    ) : (
      <p>本版未载入文献索引。</p>
    )
  }
  if (v.kind === "assets") {
    if (!assets) return <p>本次试读未加载匹配的科研资产目录。</p>
    const { Panel, catalog, search } = assets
    return (
      <Panel
        key={catalog.sha256}
        catalog={catalog}
        search={search}
        view={v}
        viewId={t.id}
        dragAsset={
          assets.reference &&
          ((e, key, selection) => {
            const clip = assets.reference?.(key)
            if (!clip) return
            e.preventDefault()
            port.beginDrag(
              e,
              selection
                ? {
                    ...clip,
                    excerpt: true,
                    text: selection.text,
                    title: selection.title
                      ? (/^A\d+$/.test(key) ? key + " · " : "") + selection.title
                      : clip.title,
                    source: selection.source || clip.source,
                  }
                : clip,
            )
          })
        }
        useAsset={
          assets.reference &&
          ((key, destination) => {
            const clip = assets.reference?.(key)
            if (!clip) return
            if (destination === "board") port.place(clip)
            else port.quote(clip, port.data.roles.length === 1 ? port.data.roles[0].id : undefined)
          })
        }
        state={t.state}
        saveState={saveState}
        openStudy={(id) => {
          if (port.reading?.book.articles.has(id) && port.data.nodes.some((node) => node.id === id))
            port.open({ kind: "read", nodeId: id })
        }}
      />
    )
  }
  if (v.kind === "chat")
    return <ChatPane {...port} controller={controller} roleId={v.roleId} changeRole={changeRole} />
  if (v.kind !== "board" && v.kind !== "blank" && v.kind !== "file")
    return (
      <ResearchPane {...port} cluster={cluster} view={v} state={t.state} saveState={saveState} />
    )
  return null
}

function FileTab({
  view,
  consumed,
  ...props
}: React.ComponentProps<typeof MarkdownFile> & {
  view: Extract<View, { kind: "file" }>
  consumed: () => void
}) {
  const origin = view.origin
  const [loaded, setLoaded] = useState<LocalFile>()
  const [failure, fail] = useState("")
  const [revision, reload] = useState(0)
  const fresh = props.request?.tab === props.p.viewId ? props.file : undefined
  useEffect(() => {
    if (fresh) consumed()
  }, [fresh, consumed])
  useEffect(() => {
    if (!origin) return
    if (fresh) {
      setLoaded(fresh)
      fail("")
      return
    }
    let active = true
    void readAuthorized(origin.path, origin.id).then(
      (file) => {
        if (active) {
          setLoaded(file)
          fail("")
        }
      },
      (e) => {
        if (active) {
          setLoaded(undefined)
          fail(String(e))
        }
      },
    )
    return () => {
      active = false
    }
  }, [origin, revision, props.file])
  if (!origin) return <MarkdownFile {...props} />
  const file = fresh ?? loaded
  const retry = () => reload((n) => n + 1)
  if (!file)
    return (
      <div className="md-empty">
        {failure || "正在读取…"}
        {failure && <button onClick={retry}>重试</button>}
      </div>
    )
  return (
    <MarkdownFile {...props} file={file} changed={file.version !== view.version} reopen={retry} />
  )
}

type Binding = Pick<WorkspaceProps, "data" | "controller" | "storage">

function dataset({ data, controller, storage }: Binding) {
  const list = directories(data)
  const label =
    data.studyTitle ?? (data.schema === 1 ? "ABC 样例" : `静态快照 · ${list.length - 1} 个项目`)
  return {
    data,
    controller,
    storage,
    list,
    label,
    files: new Map<string, LocalFile>(),
  }
}

type ShellProps = WorkspaceProps & {
  snapshot?: Binding
  study?: Binding
  // An isolated browser trial supplies its own window key and has no file bridge.
  offlineViews?: WindowViews
}

export function Workspace(props: ShellProps) {
  const [views, attach] = useState<WindowViews>()
  const [error, fail] = useState("")
  const native = !props.offlineViews && isTauri() && !!props.mode
  useEffect(() => {
    if (native)
      void resumeWindow(props.mode!)
        .then(attach)
        .catch((e) => fail(String(e)))
  }, [props.mode, native])
  if (error) return <div role="alert">{error}</div>
  if (native && !views) return <div>正在恢复窗口…</div>
  return <WindowWorkspace {...props} views={props.offlineViews ?? views} />
}
function WindowWorkspace(props: ShellProps & { views?: WindowViews }) {
  const appearance = useWorkspaceTheme()
  const [sources, setSources] = useState(() =>
    [props, ...(props.snapshot ? [props.snapshot] : []), ...(props.study ? [props.study] : [])].map(
      dataset,
    ),
  )
  const [index, choose] = useState(() => {
    const last = sources.findIndex((s) => s.list.some((d) => d.key === props.views?.last))
    return last >= 0 ? last : props.study ? sources.length - 1 : 0
  })
  const source =
    props.offlineViews && (window.researchDesk || window.localWorkbench)
      ? { ...sources[index], data: props.data }
      : sources[index]
  const [issues, report] = useState(props.readerPort?.diagnostics ?? [])
  return (
    <DirectoryWorkspace
      key={JSON.stringify([
        source.list[0].key,
        !window.researchDesk && !window.localWorkbench && source.data.reader && source.data.version,
      ])}
      {...props}
      {...source}
      {...appearance}
      sources={sources}
      choose={choose}
      issues={issues}
      report={report}
      replaceSource={(fresh) =>
        setSources((all) => all.map((s, i) => (i === index ? dataset(fresh) : s)))
      }
    />
  )
}

function DirectoryWorkspace(
  props: ShellProps &
    ReturnType<typeof useWorkspaceTheme> & {
      views?: WindowViews
      files: Map<string, LocalFile>
      list: Directory[]
      sources: ReturnType<typeof dataset>[]
      choose: (index: number) => void
      issues: Diagnostic[]
      report: (issues: Diagnostic[]) => void
      replaceSource: (fresh: Binding) => void
    },
) {
  const { storage, data, controller, theme, toggleTheme } = props
  const nav = useMemo(() => navigation(data, null), [data])
  const reading =
    props.reading &&
    data.reader &&
    data.id === props.reading.book.datasetId &&
    data.version === props.reading.book.version &&
    (props.mode === "codex"
      ? props.reading.live &&
        data.roles[0]?.access === "study" &&
        (data.roles.length === 1 ||
          (props.reading.live.project &&
            props.offlineViews &&
            data.roles.slice(1).every((r) => r.access === "team" && r.id.startsWith("team:"))))
      : !props.reading.live && data.roles.every((role) => role.access === "mock"))
      ? props.reading
      : undefined
  const projection = reading?.projection ?? data
  // A restored tab and all ways of opening a new one share the same check.
  // Reading already checks the base book, role access and the live connection.
  const assets =
    reading &&
    (props.mode === "mock" || (reading.live?.project && props.offlineViews)) &&
    props.assets &&
    props.assets.catalog.datasetId === data.id &&
    props.assets.catalog.version === data.version &&
    projection.id === data.id &&
    projection.version === data.version &&
    projection.roles.every((role) =>
      reading.live?.project
        ? role.access === "study" ||
          (role.access === "team" &&
            data.roles.some((r) => r.id === role.id && r.access === "team"))
        : role.access === "mock",
    )
      ? props.assets
      : undefined
  const doc = useDirectory(storage, props.list, data, props.views, reading?.arrange)
  const { layout, boards, setLayout } = doc
  const catalog = useMemo(() => displayBoards(boards.value, props.list), [boards.value, props.list])
  const grants = useMemo(
    () => reading?.grantsFor?.(catalog.list) ?? reading?.grants ?? [],
    [reading?.grantsFor, reading?.grants, catalog.list],
  )
  const [articleJump, jumpArticle] = useState<{ tab: string; eventId?: string; line?: number }>()
  useLayoutEffect(() => {
    const live = reading?.live
    if (!live) return
    live.observe({ ...reading, grants, boards: catalog.list })
    return () => live.observe(undefined)
  }, [reading, grants, catalog])
  const research = useMemo(() => buildIndex(data), [data])
  const undo = useCardUndo(doc.epoch)
  const [leaving, lock] = useState(false)
  // A native read-only window can use local views without a host transport.
  // Its title-bar close must still flush the active layout and pending notes.
  useCloseGuard(!!props.mode, doc.leave)
  async function go(next: () => void) {
    if (leaving || doc.reading) return
    lock(true)
    if (await doc.leave()) next()
    else lock(false)
  }
  const [picker, pick] = useState<{ clip: Clip; role: string }>()
  const [overlay, show] = useState<{ drop?: Drop; x: number; y: number }>()
  const [notice, say] = useState("")
  const desk = window.researchDesk
  useDrafts(controller, data, say)
  const [moveMenu, moveTo] = useState<{ tab: Tab; slots: number[]; x: number; y: number }>()
  const [refreshing, refreshState] = useState(false)
  async function reloadReader() {
    const port = props.readerPort
    if (!port || !data.reader || leaving || refreshing || doc.reading || doc.saving) return
    lock(true)
    refreshState(true)
    try {
      const { value, diagnostics } = await port.reload()
      if (!value) {
        props.report(
          diagnostics.length
            ? diagnostics
            : [
                {
                  stage: "source",
                  severity: "error",
                  code: "reader_offline",
                  message: "未找到读取指南配置",
                },
              ],
        )
        say("索引未更新，请查看读取详情")
        return
      }
      if (value.data.id !== data.id || value.data.reader?.root !== data.reader.root)
        throw Error("读取入口已改变，请重新打开工作区")
      props.report(diagnostics)
      if (
        value.data.version === data.version &&
        value.data.nodes.every((n) => research.nodes.get(n.id)?.modifiedAt === n.modifiedAt)
      ) {
        say("已重新读取，研究页没有变化")
        return
      }
      // Never replace a live window before its current board edits and layout are safe.
      if (!(await doc.flush())) {
        say("请先处理面板保存问题，再刷新索引")
        return
      }
      props.replaceSource(value)
    } catch (error) {
      props.report([
        { stage: "view", severity: "error", code: "reload_failed", message: String(error) },
      ])
      say("索引未更新，请查看读取详情")
    } finally {
      refreshState(false)
      lock(false)
    }
  }
  const filePicker = useRef<HTMLInputElement>(null)
  const requested = useRef<ReturnType<typeof fileLink>>(undefined)
  const [library, showLibrary] = useState(false)
  const [quick, showQuick] = useState(false)
  const quickGroup = useRef<string | undefined>(undefined)
  function findObject(group?: Group) {
    quickGroup.current = group?.id
    showQuick(true)
  }
  const searchable = !!reading || data.id === "research-independent-edition"
  const [filesEpoch, refreshFiles] = useState(0)
  const navigationToken = useRef(0)
  const [jump, jumpTo] = useState<Jump>()
  const consumed = useCallback(() => jumpTo(undefined), [])
  const [closed, remember] = useState<Closed[]>([])
  const shell = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState("")
  const previousTab = useRef(new Map<string, string>())
  const lastBoard = useRef("")
  const [slots] = useState(() => new Map<string, HTMLDivElement>())
  const all = groups(layout.root)
  function label({ view }: Tab) {
    if (view.kind === "papers" && desk) {
      const t = all.flatMap((g) => g.tabs).find((t) => t.view === view)
      const file = String(t?.state.version || view.revealId?.split("@")[0] || "")
      const name = file && desk.title?.(file)
      if (name && (t?.state.page ?? view.revealId?.includes("@"))) return name
    }
    if (window.localWorkbench && view.kind === "tree") return "项目列表"
    if (window.localWorkbench && view.kind === "assets" && !view.studyId) return "资料与方法"
    if (reading && view.kind === "timeline") return "发展脉络"
    if (assets && view.kind === "assets" && view.studyId) {
      const node = research.nodes.get(view.studyId)
      if (node) return "相关资产 · " + entryName(node, true)
    }
    return title(view, projection, catalog)
  }
  const update = useCallback(
    (fn: (l: Layout) => void) => {
      setLayout((old) => {
        const l = { ...old, root: draft(old.root) }
        fn(l)
        return l
      })
    },
    [setLayout],
  )
  const saveState = useCallback(
    (id: string, next: Fields) => {
      setLayout((old) => {
        const g = owner(old.root, id),
          t = g?.tabs.find((v) => v.id === id)
        if (!t || JSON.stringify(t.state) === JSON.stringify(next)) return old
        const root = draft(old.root),
          group = owner(root, id)!
        group.tabs = group.tabs.map((v) => (v.id === id ? { ...v, state: next } : v))
        return { ...old, root }
      })
    },
    [setLayout],
  )
  useEffect(() => {
    remember([])
    setActive("")
    previousTab.current.clear()
    lastBoard.current = ""
    pick(undefined)
  }, [doc.epoch])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => say(""), 3500)
    return () => clearTimeout(timer)
  }, [notice])
  useLayoutEffect(() => {
    shell.current?.querySelectorAll<HTMLElement>(".aw-tabs").forEach(revealActiveTab)
  }, [layout.root])
  function focus(g: Group, t?: Tab) {
    if (t && g.current && t.id !== g.current) previousTab.current.set(g.id, g.current)
    setActive(t?.id ?? g.current)
    if (t?.view.kind === "chat") controller.focus(t.view.roleId)
    if (t?.view.kind === "board") lastBoard.current = t.id
  }
  function select(g: Group, t: Tab) {
    focus(g, t)
    if (g.current !== t.id || (layout.max && layout.max !== g.id))
      update((l) => activate(l, owner(l.root, t.id)!, t.id))
  }
  const sidebar = layout.sidebar ?? { open: window.innerWidth >= 1150, width: 210 }
  function setSidebar(open: boolean, width = sidebar.width) {
    update((l) => {
      l.sidebar = { open, width }
    })
  }
  function home() {
    return (
      all.find((g) => g.id === layout.max) ??
      (active ? owner(layout.root, active) : undefined) ??
      all[0]
    )
  }
  function add(t: Tab, g = home(), side: Side = "center") {
    focus(g, t)
    update((l) => dock(l, t, g.id, side))
  }
  function blank(g = home(), side: Side = "center") {
    add(tab({ kind: "blank" }), g, side)
  }
  function closeTabs(g: Group, single?: Tab) {
    const entry = closing(layout.root, g, single)
    if (!entry) return
    remember((stack) => [...stack.slice(-11), entry])
    const next = { ...layout, root: draft(layout.root) }
    for (const item of entry.tabs) remove(next, item.id)
    if (single && g.current === single.id) {
      const previous = previousTab.current.get(g.id)
      const group = previous && owner(next.root, previous)
      if (group && group.id === g.id) group.current = previous
    }
    setLayout(() => next)
    if (home().id === g.id) {
      const remaining = groups(next.root)
      const neighbor =
        remaining.find((item) => item.id === g.id) ??
        remaining[Math.min(all.indexOf(g), remaining.length - 1)]
      focus(neighbor, current(neighbor))
    }
  }
  function restoreTabs() {
    const entry = closed.at(-1)
    if (!entry) return
    remember((stack) => stack.slice(0, -1))
    const id = home().id
    update((l) => reopen(l, entry, id))
    setActive(entry.selected)
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        doc.loading ||
        doc.revision === undefined ||
        leaving ||
        picker ||
        e.defaultPrevented ||
        e.isComposing ||
        e.repeat ||
        e.altKey ||
        !(e.ctrlKey || e.metaKey)
      )
        return
      if (
        e.target instanceof Element &&
        e.target.closest("input,textarea,select,[contenteditable=true]")
      )
        return
      const g = home()
      const key = e.key.toLowerCase()
      if (key === "p" && !e.shiftKey && searchable) findObject()
      else if (key === "b" && !e.shiftKey) setSidebar(!sidebar.open)
      else if (key === "n" && !e.shiftKey) blank(g)
      else if (e.code === "Backslash" || key === "\\") blank(g, e.shiftKey ? "bottom" : "right")
      else if (key === "w" && !e.shiftKey) closeTabs(g, current(g))
      else if (key === "t" && e.shiftKey) restoreTabs()
      else return
      e.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })
  function find(view: View) {
    const tabs = all.flatMap((g) => g.tabs)
    const matches = tabs.filter((t) => {
      if (!matching(view, t.view)) return false
      // A previously opened source tab can have moved to a different item.
      if (view.kind === "papers" && view.revealId && t.state.version !== undefined) {
        const [file, page] = view.revealId.split("@")
        return t.state.version === file && t.state.page === Number(page ?? 0)
      }
      if (view.kind === "assets" && (view.revealId || view.material)) {
        const row = t.state.current
        if (row && typeof row === "object" && !Array.isArray(row))
          return row.selected === (view.revealId ?? view.material?.id)
      }
      return true
    })
    return matches.find((t) => owner(layout.root, t.id)?.current === t.id) ?? matches[0]
  }
  function displayFile(file: LocalFile, anchor: string) {
    const view: View = {
      kind: "file",
      fileId: file.id,
      name: file.name,
      ...(file.origin ? { origin: file.origin, version: file.version } : {}),
    }
    const old = find(view)
    if (old) {
      select(owner(layout.root, old.id)!, old)
      jumpTo({ tab: old.id, anchor })
      return
    }
    const next = tab(view)
    const reader = all.find(
      (g) =>
        current(g) &&
        !current(g)?.pinned &&
        ["read", "source", "file", "blank"].includes(current(g)?.view.kind),
    )
    const dest = reader ?? home()
    if (current(dest)?.pinned || current(dest)?.view.kind === "chat") add(next, dest, "right")
    else add(next, dest)
    jumpTo({ tab: next.id, anchor })
  }
  async function fetchDocument(
    path: string,
    anchor: string,
    id?: string,
    expectedVersion?: string,
  ) {
    const token = ++navigationToken.current
    try {
      const file = await readAuthorized(path, id)
      if (!shell.current || token !== navigationToken.current) return
      props.files.set(file.id, file)
      if (expectedVersion && expectedVersion !== file.version) {
        say("原文已更新，未按旧行号跳转。画布摘录仍保留原版本。")
        displayFile(file, "")
      } else displayFile(file, anchor)
    } catch (e) {
      if (token === navigationToken.current) say(String(e))
    }
  }
  async function markdown(link?: string, from?: Location) {
    const ref = link ? fileLink(link) : undefined
    if (link && !ref) {
      say("仅支持本地 Markdown 文件")
      return
    }
    if (ref && props.views && /^[a-z]:[\\/]/i.test(ref.path)) {
      await fetchDocument(ref.path, ref.anchor, "local")
      return
    }
    if (ref && from && !/^(?:[a-z]:|[\\/])/i.test(ref.path)) {
      try {
        let loc: Location
        try {
          loc = relativeLink(from, ref.path)
        } catch (error) {
          // A clicked Markdown link may lead from one project into a neighbouring one.
          const base = from.id !== "local" && (await roots()).roots.find((r) => r.id === from.id)
          if (!base) throw error
          loc = relativeLink(
            { id: "local", path: base.path.replaceAll("\\", "/") + "/" + from.path },
            ref.path,
          )
        }
        await fetchDocument(loc.path, ref.anchor, loc.id)
      } catch (e) {
        say(String(e))
      }
      return
    }
    if (ref && props.views) {
      try {
        if ((await roots()).roots.length) {
          if (
            ref.path === ref.name &&
            [...props.files.values()].some((f) => !f.origin && f.name === ref.name)
          ) {
            say("单文件和目录引用可能重名，请从常用目录中选择")
            showLibrary(true)
            return
          }
          await fetchDocument(ref.path, ref.anchor)
          return
        }
      } catch (e) {
        say(String(e))
        return
      }
    }
    if (ref && ref.path === ref.name) {
      const known = [...props.files.values()].filter((f) => !f.origin && f.name === ref.name)
      if (known.length === 1) {
        displayFile(known[0], ref.anchor)
        return
      }
    }
    requested.current = ref
    filePicker.current?.click()
  }
  async function readFile(file: File) {
    const ref = requested.current
    if (ref && file.name !== ref.name) {
      say("请核对文件名，目标为 " + ref.name)
      return
    }
    if (!/\.(md|markdown)$/i.test(file.name) || file.size > 1024 * 1024) {
      say("请选取 1 MiB 以内的 Markdown 文件")
      return
    }
    try {
      const bytes = await file.arrayBuffer()
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/\r\n?/g, "\n")
      // A restored tab can reuse a reselected file only when its original contents match.
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
      const version = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("")
      if (!shell.current) return
      const doc = {
        name: file.name,
        text,
        id: version + "/" + file.name,
        version: version.slice(0, 12),
      }
      props.files.set(doc.id, doc)
      displayFile(doc, ref?.anchor ?? "")
    } catch {
      say("无法读取该文件，请确认文件为 UTF-8 编码")
    }
  }
  function readerGroup(from: Group) {
    const candidates = [from, ...all.filter((g) => g !== from)].filter((g) => !current(g)?.pinned)
    const readable = (t?: Tab) =>
      !!t && ["read", "source", "papers", "assets", "file", "tree"].includes(t.view.kind)
    return (
      candidates.find((g) => readable(current(g))) ??
      candidates.find((g) => g.tabs.some(readable)) ??
      candidates.find((g) => current(g)?.view.kind === "blank")
    )
  }
  function open(view: View, from = home(), reuse = false) {
    if (view.kind === "assets" && !assets) return
    if (view.kind === "papers" && !assets?.Papers) return
    if (window.localWorkbench && view.kind === "chat") {
      const existing = find(view)
      if (existing) return select(owner(layout.root, existing.id)!, existing)
      const group = all.find((g) => g.tabs.some((t) => t.view.kind === "chat"))
      if (group) return add(tab(view), group)
    }
    const slot = current(from)
    if (!reuse && slot?.view.kind === "blank") return replace(slot, view)
    const existing = find(view)
    if (existing) {
      const g = owner(layout.root, existing.id)!
      const active = current(g)
      if (
        (view.kind === "chat" && reading?.live?.project) ||
        active === existing ||
        !active?.pinned ||
        active.view.kind !== "chat"
      ) {
        if (reading && view.kind === "read" && view.eventId)
          jumpArticle({ tab: existing.id, eventId: view.eventId })
        return select(g, existing)
      }
    }
    if (!slot) return add(tab(view), from)
    if (slot.view.kind === "blank") return replace(slot, view)
    const candidates = [from, ...all.filter((g) => g !== from)]
    const available = candidates.filter((g) => !current(g)?.pinned)
    if (window.localWorkbench && view.kind === "papers") {
      const area = available.find((g) =>
        g.tabs.some((t) => ["tree", "read", "papers"].includes(t.view.kind)),
      )
      return add(tab(view), area ?? available[0] ?? from)
    }
    if (desk && reading && ["read", "source", "papers", "assets", "file"].includes(view.kind)) {
      const area = readerGroup(from)
      if (area)
        return current(area)?.view.kind === "blank"
          ? replace(current(area), view)
          : add(tab(view), area)
      if (desk) return add(tab(view), available[0] ?? from)
    }
    const target = (kind: View["kind"]) => available.find((g) => current(g)?.view.kind === kind)
    if (view.kind === "chat" && reading?.live?.project) {
      const chat =
        candidates.find((g) => current(g)?.view.kind === "chat") ??
        candidates.find((g) => g.tabs.some((t) => t.view.kind === "chat"))
      if (chat) return add(tab(view), chat)
    }
    if (view.kind === "cluster" || view.kind === "timeline" || view.kind === "tree") {
      // Locating opens another graph. No existing camera or navigation history is rewritten.
      const graphs = available.find((g) => graphKinds.some((k) => k === current(g)?.view.kind))
      if (graphs && (view.revealId || !active || slot.pinned)) return add(tab(view), graphs)
      if (!slot.pinned) return add(tab(view), from)
    } else if (view.kind === "read" || view.kind === "source") {
      const reader = target(view.kind) ?? target(view.kind === "read" ? "source" : "read")
      if (reader) return add(tab(view), reader)
      const list = reading && target("tree")
      if (list && view.kind === "read") return add(tab(view), list)
    } else if (view.kind === "board") {
      const board = target("board")
      if (board) return add(tab(view), board)
    }
    const blank = target("blank")
    if (blank) return replace(current(blank), view)
    if (view.kind === "assets" || view.kind === "papers") {
      const directory = target(view.kind)
      if (directory) return add(tab(view), directory)
      const list = target("tree")
      if (view.kind === "papers" && list) return add(tab(view), list)
      return add(tab(view), target("read") ?? list ?? target("papers") ?? from, "right")
    }
    // Keep visible chats, reports and boards in place when there is no suitable reader.
    add(tab(view), from, "right")
  }
  function replace(t: Tab, v: View) {
    const g = owner(layout.root, t.id)!
    if (t.pinned) {
      open(v, g)
      return
    }
    const next = tab(v)
    focus(g, next)
    update((l) => {
      const group = owner(l.root, t.id)!
      group.tabs = group.tabs.map((item) => (item.id === t.id ? next : item))
      activate(l, group, next.id)
    })
  }
  function attach(clip: Clip, role: string, destination?: { group: Group; target: Tab }) {
    if (!data.roles.some((r) => r.id === role && r.access !== "read-only")) {
      say("接收人不可用，未附入")
      return
    }
    try {
      controller.attach(role, { ...clip })
      if (destination) select(destination.group, destination.target)
      else open({ kind: "chat", roleId: role })
      pick(undefined)
      if (!reading?.live?.project)
        say("已附入 " + data.roles.find((r) => r.id === role)!.name + " 的草稿")
    } catch (e) {
      say(String(e))
    }
  }
  function quote(clip: Clip, role?: string) {
    if (!data.roles.some((r) => r.access !== "read-only")) say("此资料集没有可接收草稿的模拟联系人")
    else if (role !== undefined) attach(clip, role)
    else pick({ clip: { ...clip }, role: controller.recipientFor(clip) ?? "" })
  }
  function edit(id: string, fn: (cards: Card[]) => Card[], remember = true) {
    boards.set((prev) => ({
      list: prev.list.map((b) => {
        if (b.id !== id) return b
        const cards = fn(b.cards)
        if (remember) undo.record(id, b.cards, cards)
        return { ...b, cards }
      }),
    }))
  }
  function link(boardId: string, nodeId: string, add: boolean) {
    if (add && !data.nodes.some((n) => n.id === nodeId)) return
    boards.set((old) => {
      const board = old.list.find((b) => b.id === boardId)
      if (!board) return old
      const ids = board.nodeIds ?? []
      if (ids.includes(nodeId) === add) return old
      const nodeIds = add ? [...ids, nodeId] : ids.filter((id) => id !== nodeId)
      return { list: old.list.map((b) => (b === board ? { ...b, nodeIds } : b)) }
    })
  }
  function create(g: Group, nodeId?: string) {
    const node = data.nodes.find((n) => n.id === nodeId)
    const b: Board = {
      id: uid(),
      name: (node ? entryName(node, true) + " · " : "") + "讨论 " + (boards.value.list.length + 1),
      nodeIds: node ? [node.id] : [],
      cards: [],
    }
    boards.set((prev) => ({ list: [...prev.list, b] }))
    open({ kind: "board", boardId: b.id }, g)
  }

  const summaries = useMemo(
    () => catalog.list.map(({ id, name, nodeIds }) => ({ id, name, nodeIds: nodeIds?.slice() })),
    [catalog],
  )
  // Menus and deferred single clicks may outlive the render in which they opened.
  // Resolve the source group, availability and board membership again at dispatch.
  const dispatch = useRef(run)
  useLayoutEffect(() => {
    dispatch.current = run
  })
  function actions(g: Group): ResearchActions {
    return { boards: summaries, dispatch: (command) => dispatch.current(g.id, command) }
  }
  function run(groupId: string, command: ResearchCommand) {
    const g = all.find((item) => item.id === groupId)
    const { nodeId } = command
    const node = data.nodes.find((n) => n.id === nodeId)
    if (!g || !node || leaving || doc.loading || doc.revision === undefined) return
    switch (command.kind) {
      case "read": {
        const view: View = { kind: "read", nodeId }
        // Fill an explicitly selected blank pane even when the question is open elsewhere.
        if (command.placement === "reuse") return open(view, g)
        if (command.placement === "right") return add(tab(view), g, "right")
        if (command.placement === "tab") {
          const slot = current(g)
          if (slot?.pinned && slot.view.kind === "chat") {
            const reader = all.find((other) => {
              const t = current(other)
              return t && !t.pinned && ["read", "source", "blank"].includes(t.view.kind)
            })
            return reader ? add(tab(view), reader) : add(tab(view), g, "right")
          }
          add(tab(view), g)
        }
        return
      }
      case "locate": {
        const { view, viaProjectId } = command
        if (view === "cluster") {
          const via =
            viaProjectId &&
            data.relations?.some(
              (r) =>
                r.kind === "participates" && r.nodeId === nodeId && r.projectId === viaProjectId,
            )
              ? { viaProjectId }
              : {}
          if (
            data.sky &&
            !node.parentId &&
            !via.viaProjectId &&
            !skyRoots(data).some((n) => n.id === nodeId) &&
            !entriesAt(data, nodeId).length
          )
            return
          return open({ kind: view, revealId: nodeId, locateOnly: true, ...via }, g)
        }
        if (view === "tree") return open({ kind: view, revealId: nodeId }, g)
        if (view === "timeline") {
          const first = research.events.find((e) =>
            research.path(research.nodes.get(e.questionId)!).includes(node),
          )
          if (!first) return say("此研究尚未登记进展")
          // The timeline renderer accepts a question or an event, not a project.
          open({ kind: view, revealId: first.questionId === nodeId ? nodeId : first.id }, g)
        }
        return
      }
      case "chat": {
        const { roleId } = command
        if (
          roleId === node.roleId &&
          data.roles.some(
            (r) => r.id === roleId && r.projectId === node.projectId && r.access === "mock",
          )
        )
          open({ kind: "chat", roleId }, g, true)
        return
      }
      case "new-board":
        return create(g, nodeId)
      case "link-board":
      case "open-board": {
        const { boardId } = command
        const board = catalog.list.find((b) => b.id === boardId)
        if (!board) return
        if (command.kind === "link-board") {
          if (!board.nodeIds?.includes(nodeId)) {
            link(boardId, nodeId, true)
            say("已关联面板 · " + board.name)
          }
        } else if (board.nodeIds?.includes(nodeId)) open({ kind: "board", boardId }, g, true)
      }
    }
  }
  function boardPosition(board: Board, point: { x: number; y: number }, moving?: Moving) {
    if (moving?.boardId === board.id)
      return { x: Math.max(0, point.x - moving.dx), y: Math.max(0, point.y - moving.dy) }
    const pos = { x: Math.max(0, point.x - 135), y: Math.max(0, point.y - 48) }
    const free = (p: typeof pos) =>
      board.cards.every(
        (c) => c.x + c.w + 6 <= p.x || c.x >= p.x + 280 || c.y + c.h + 6 <= p.y || c.y >= p.y + 176,
      )
    if (free(pos)) return pos
    const options = board.cards.flatMap((c) => [
      { x: c.x + c.w + 12, y: c.y },
      { x: c.x, y: c.y + c.h + 12 },
      { x: c.x + c.w + 12, y: pos.y },
      { x: pos.x, y: c.y + c.h + 12 },
    ])
    const dist = (p: typeof pos) => Math.hypot(p.x - pos.x, p.y - pos.y)
    return options.filter(free).sort((a, b) => dist(a) - dist(b))[0] ?? pos
  }
  function place(clip: Clip, target?: Tab, point?: { x: number; y: number }, moving?: Moving) {
    const tabs = all
      .flatMap((g) => g.tabs)
      .filter(
        (t) =>
          t.view.kind === "board" &&
          boards.value.list.some((b) => t.view.kind === "board" && b.id === t.view.boardId),
      )
    const visible = tabs.filter((t) => owner(layout.root, t.id)?.current === t.id)
    const t = target ?? tabs.find((v) => v.id === lastBoard.current) ?? visible[0] ?? tabs[0]
    const b =
      t?.view.kind === "board"
        ? boards.value.list.find((b) => t.view.kind === "board" && b.id === t.view.boardId)
        : boards.value.list[0]
    if (!b) {
      say("请先读取或选择可用面板")
      return
    }
    const move = moving?.boardId === b.id ? moving : undefined
    if (move && !point) return
    const pos = point
      ? boardPosition(b, point, move)
      : { x: 16, y: Math.max(16, ...b.cards.map((c) => c.y + c.h + 20)) }
    if (move)
      edit(b.id, (cards) => {
        const c = cards.find((c) => c.id === move.cardId)
        return c ? [...cards.filter((v) => v !== c), { ...c, ...pos }] : cards
      })
    else {
      const copy = card(clip, pos.x, pos.y)
      edit(b.id, (cards) => [...cards, copy])
    }
    if (t) {
      select(owner(layout.root, t.id)!, t)
      if (!point) {
        const z = Number(t.state.zoom) || 1
        saveState(t.id, { zoom: z, x: 0, y: Math.max(0, pos.y * z - 180) })
      }
    } else
      add(
        tab({ kind: "board", boardId: b.id }, false, {
          zoom: 1,
          x: 0,
          y: Math.max(0, pos.y - 180),
        }),
        home(),
        "right",
      )
  }
  async function transfer(d: Drag, slot?: number) {
    if (!desk) return
    try {
      const point: Landing | undefined = slot
        ? undefined
        : await desk.request({ kind: "desk_cursor" })
      if (!point && !slot) {
        say("未放入其他工作台窗口")
        return
      }
      if ("tab" in d && d.tab.view.kind === "board" && !(await doc.flush())) return
      const accepted = await desk.request({
        kind: "desk_transfer",
        slot: slot ?? point?.slot,
        point,
        ...("tab" in d ? { tab: d.tab } : { clip: d.clip }),
      })
      if (!accepted) return say("未接收，请核对两窗的资料版本或目标位置")
      if ("tab" in d && !d.tab.pinned)
        update((l) => {
          if (owner(l.root, d.tab.id)) remove(l, d.tab.id)
        })
      say("已送至窗口 " + (slot ?? point?.slot))
    } catch (e) {
      say(String(e))
    }
  }
  useLayoutEffect(() => {
    if (!desk) return
    const land = (event: Event) => {
      const { token, point, tab: item, clip, from } = (event as CustomEvent<Delivery>).detail
      let ok = false
      try {
        if (!shell.current || doc.revision === undefined || (!item && !clip)) return
        const d: Drag = item ? { tab: item } : { clip: clip! }
        const group =
          item?.view.kind === "chat"
            ? (all.find((g) => current(g)?.view.kind === "chat") ?? home())
            : (readerGroup(home()) ?? home())
        const drop = point
          ? hit(shell.current, d, layout, point.x, point.y)
          : {
              group,
              target: current(group),
              side: "center" as const,
              label: "",
              zone: { left: 0, top: 0, width: 0, height: 0 },
            }
        if (!drop) return
        if (item) {
          const view = item.view
          if (view.kind === "file" || (view.kind === "chat" && !view.roleId.startsWith("team:")))
            return
          if (view.kind === "board" && !catalog.list.some((b) => b.id === view.boardId)) return
          const existing = find(view)
          if (existing && view.kind !== "papers") select(owner(layout.root, existing.id)!, existing)
          else {
            const fresh = tab(view, false, item.state)
            focus(drop.group, fresh)
            update((l) => dock(l, fresh, drop.group.id, drop.side, drop.before))
          }
        } else if (clip) acceptDrop(d, drop, point?.x ?? 0, point?.y ?? 0)
        ok = true
        say("来自窗口 " + from + (clip && drop.target?.view.kind === "chat" ? " · 已附入草稿" : ""))
      } finally {
        void desk.request({ kind: "desk_ack", token, ok })
      }
    }
    window.addEventListener("wb:transfer", land)
    return () => window.removeEventListener("wb:transfer", land)
  })
  function drag(e: ReactPointer, d: Drag) {
    const el = shell.current!
    const locate = (p: PointerEvent) => hit(el, d, layout, p.clientX, p.clientY)
    const origin = "clip" in d ? (e.target as Element).closest<HTMLElement>(".aw-world") : null
    const moving = "clip" in d ? d.moving : undefined
    const source = moving ? (e.target as Element).closest<HTMLElement>(".aw-card") : null
    const reset = () => {
      if (source) {
        source.style.removeProperty("transform")
        source.classList.remove("aw-moving")
      }
    }
    track(
      e,
      (p) => {
        const drop = locate(p)
        if (drop?.world && "clip" in d && !origin) {
          const id = drop.target?.view.kind === "board" ? drop.target.view.boardId : ""
          const b = catalog.list.find((b) => b.id === id)
          const r = drop.world.getBoundingClientRect(),
            z = Number(drop.world.dataset.zoom)
          if (b && z) {
            const pos = boardPosition(b, {
              x: (p.clientX - r.left) / z,
              y: (p.clientY - r.top) / z,
            })
            drop.zone = {
              left: r.left + z * pos.x,
              top: r.top + z * pos.y,
              width: 274 * z,
              height: 170 * z,
            }
          }
        }
        if (origin && drop?.world === origin) {
          // Preview the move in board coordinates. Persist a single edit on release.
          show(undefined)
          if (source && moving) {
            const r = origin.getBoundingClientRect(),
              z = Number(origin.dataset.zoom)
            const x = Math.max(0, (p.clientX - r.left) / z - moving.dx)
            const y = Math.max(0, (p.clientY - r.top) / z - moving.dy)
            source.classList.add("aw-moving")
            source.style.transform =
              "translate(" +
              (x - parseFloat(source.style.left)) +
              "px," +
              (y - parseFloat(source.style.top)) +
              "px)"
          }
          return
        }
        reset()
        if (
          origin &&
          (!drop ||
            (drop.target?.view.kind === "board" && drop.target.view.boardId === moving?.boardId))
        ) {
          show(undefined)
          return
        }
        show({ drop, x: p.clientX, y: p.clientY })
      },
      (p) => {
        reset()
        show(undefined)
        if (!p) return
        if (desk && outside(p)) {
          void transfer(d)
          return
        }
        const drop = locate(p)
        if (!drop) return
        acceptDrop(d, drop, p.clientX, p.clientY)
      },
    )
  }
  function acceptDrop(d: Drag, drop: Drop, x: number, y: number) {
    const { group, target, world } = drop
    if ("tab" in d) {
      focus(group, d.tab)
      update((l) => {
        const live = owner(l.root, d.tab.id)?.tabs.find((t) => t.id === d.tab.id)
        if (live) dock(l, live, group.id, drop.side, drop.before)
      })
    } else if (!target) {
      add(tab({ kind: "source", clip: d.clip }), group)
    } else if (target.view.kind === "blank") {
      replace(target, { kind: "source", clip: d.clip })
    } else {
      const v = target.view
      if (v.kind === "chat") {
        attach(d.clip, v.roleId, { group, target })
      } else if (v.kind === "board") {
        const r = world?.getBoundingClientRect(),
          z = Number(world?.dataset.zoom)
        place(d.clip, target, r ? { x: (x - r.left) / z, y: (y - r.top) / z } : undefined, d.moving)
      } else add(tab({ kind: "source", clip: d.clip }), group)
    }
  }
  function body(g: Group, t: Tab) {
    const port: PanePort = {
      reading: reading && {
        ...reading,
        trackOnShow: true,
        grants,
        boards: catalog.list,
        jump:
          articleJump?.tab === t.id
            ? {
                eventId: articleJump.eventId,
                line: articleJump.line,
                consume: () => jumpArticle((old) => (old === articleJump ? undefined : old)),
              }
            : undefined,
      },
      data: projection,
      viewId: t.id,
      openArticle: (nodeId, line) => {
        if (!reading?.book.articles.has(nodeId) || !Number.isSafeInteger(line) || line < 1) return
        const view: View = { kind: "read", nodeId }
        const old = find(view)
        if (old) {
          select(owner(layout.root, old.id)!, old)
          jumpArticle({ tab: old.id, line })
          return
        }
        const next = tab(view)
        const reader =
          (desk && readerGroup(g)) ??
          all.find(
            (group) =>
              !current(group)?.pinned &&
              ["read", "source", "tree", "blank"].includes(current(group)?.view.kind),
          )
        add(next, reader ?? g, reader ? undefined : "right")
        jumpArticle({ tab: next.id, line })
      },
      actions: actions(g),
      openMarkdown: props.offlineViews
        ? undefined
        : (link) => void markdown(link, t.view.kind === "file" ? t.view.origin : undefined),
      reopenExcerpt: props.offlineViews
        ? undefined
        : (clip) => {
            const m = /^approved:([\w-]+)\/(.+)#(L\d+(?:-L\d+)?)$/.exec(clip.sourceId)
            if (m) void fetchDocument(m[2], m[3], m[1], clip.version)
          },
      open: (v) => {
        if (
          v.kind === "source" &&
          v.clip.questionId &&
          (v.clip.kind === "node" || v.clip.kind === "event")
        ) {
          const doc = reading?.book.articles.get(v.clip.questionId)
          const line = /#L(\d+)(?:-L\d+)?$/.exec(v.clip.source)
          if (
            doc &&
            line &&
            doc.version === v.clip.version &&
            v.clip.source.slice(0, line.index) === doc.page.path
          )
            return port.openArticle?.(doc.id, Number(line[1]))
        }
        if (v.kind === "source" && v.clip.sourceId.startsWith("paper:") && assets?.Papers) {
          const revealId = assets.paperTarget
            ? assets.paperTarget(v.clip)
            : v.clip.version === assets.catalog.version
              ? v.clip.sourceId.slice(6)
              : undefined
          if (revealId) return open({ kind: "papers", revealId }, g)
        }
        if (
          v.kind === "source" &&
          v.clip.kind === "message" &&
          v.clip.roleId?.startsWith("team:") &&
          v.clip.sourceId.startsWith("team:") &&
          data.roles.some((r) => r.id === v.clip.roleId && r.access === "team")
        ) {
          open({ kind: "chat", roleId: v.clip.roleId }, g)
          window.dispatchEvent(
            new CustomEvent("wb:reply", {
              detail: { member: v.clip.roleId.slice(5), targetTurn: v.clip.sourceId.slice(5) },
            }),
          )
          return
        }
        if (v.kind === "source" && v.clip.kind === "material" && assets?.reference) {
          const id = /^material:(M-[\w-]+)$/.exec(v.clip.sourceId)?.[1]
          if (
            id &&
            assets.reference(id)?.version === v.clip.version &&
            assets.catalog.nodes.get(id)?.kind === "material"
          )
            return open({ kind: "assets", material: { id, catalog: assets.catalog.sha256 } }, g)
          const key = /^asset:(A\d+)$/.exec(v.clip.sourceId)?.[1]
          if (key && assets.reference(key)?.version === v.clip.version)
            return open({ kind: "assets", revealId: key }, g)
        }
        return open(v, g)
      },
      place: (c) => place(c),
      quote,
      beginDrag: (e, c) => drag(e, { clip: { ...c } }),
    }
    const v = t.view
    if (v.kind === "file" && props.offlineViews) return <p>离线试读仅展示本次副本。</p>
    if (v.kind === "file")
      return (
        <FileTab
          key={filesEpoch}
          p={port}
          file={props.files.get(v.fileId)}
          view={v}
          request={jump}
          consumed={consumed}
          save={(s) => saveState(t.id, s)}
          state={t.state}
          reopen={() => void markdown(v.name)}
        />
      )
    if (v.kind !== "board")
      return (
        <Pane
          port={port}
          cluster={doc.cluster}
          t={t}
          props={props}
          assets={assets}
          save={saveState}
          changeRole={(roleId) => replace(t, { kind: "chat", roleId })}
        />
      )
    const b = catalog.list.find((b) => b.id === v.boardId)
    if (!b)
      return (
        <div className="aw-tools">
          此面板未保存或已失效
          <button onClick={() => replace(t, { kind: "board", boardId: boards.value.list[0].id })}>
            打开首张面板
          </button>
        </div>
      )
    return (
      <BoardPane
        undo={
          undo.has(b.id) ? () => edit(b.id, (cards) => undo.take(b.id, cards), false) : undefined
        }
        link={(nodeId, add) => link(b.id, nodeId, add)}
        board={b}
        originalName={boards.value.list.find((item) => item.id === b.id)!.name}
        rename={(name) =>
          boards.set((old) => ({
            list: old.list.map((item) =>
              item.id === b.id
                ? {
                    ...item,
                    name,
                    cards: item.cards.map((c) =>
                      c.memo ? { ...c, clip: { ...c.clip, source: name } } : c,
                    ),
                  }
                : item,
            ),
          }))
        }
        list={catalog.list}
        port={port}
        state={t.state}
        save={(s) => saveState(t.id, s)}
        edit={(fn) => edit(b.id, fn)}
        create={() => create(g)}
        change={(boardId) => replace(t, { kind: "board", boardId })}
        drag={(e, clip, moving) => drag(e, { clip, moving })}
      />
    )
  }
  function render(n: Tree): ReactNode {
    if (!("tabs" in n)) {
      const axis = n.axis === "x" ? "gridTemplateColumns" : "gridTemplateRows"
      const i = n.axis === "x" ? 0 : 1
      return (
        <div
          className={"aw-split aw-" + n.axis}
          key={n.id}
          style={{
            [axis]:
              "minmax(" +
              minimum(n.a)[i] +
              "px," +
              100 * n.ratio +
              "fr) 6px minmax(" +
              minimum(n.b)[i] +
              "px," +
              100 * (1 - n.ratio) +
              "fr)",
          }}
        >
          {render(n.a)}
          <Divider node={n} resize={(ratio) => update((l) => resizeNode(l.root, n.id, ratio))} />
          {render(n.b)}
        </div>
      )
    }
    const t = current(n)
    const studyId = t?.view.kind === "read" ? t.view.nodeId : undefined
    const maximize = () =>
      update((l) => {
        l.max = l.max === n.id ? null : n.id
      })
    return (
      <div className="aw-group" data-active={n.id === home().id} key={n.id} data-group={n.id}>
        <div className="aw-strip">
          <div
            className="aw-tabs"
            ref={observeTabBar}
            role="tablist"
            onWheel={(e) => {
              if (e.currentTarget.scrollWidth > e.currentTarget.clientWidth && !e.deltaX)
                e.currentTarget.scrollLeft += e.deltaY
            }}
            onDoubleClick={(e) => {
              if (e.target === e.currentTarget) blank(n)
            }}
          >
            {n.tabs.map((v) => (
              <div className="aw-tab-item" key={v.id} data-aw-tab={v.id} data-selected={v === t}>
                <button
                  role="tab"
                  aria-selected={t === v}
                  title={label(v)}
                  onContextMenu={
                    desk
                      ? (e) => {
                          e.preventDefault()
                          const x = Math.max(0, Math.min(e.clientX, innerWidth - 236)),
                            y = Math.max(0, Math.min(e.clientY, innerHeight - 200))
                          desk
                            .request({ kind: "desk_peers" })
                            .then((slots) => moveTo({ slots, tab: v, x, y }))
                            .catch((e) => say(e.message))
                        }
                      : undefined
                  }
                  onPointerDown={(e) => drag(e, { tab: v })}
                  onClick={() => select(n, v)}
                  onAuxClick={(e) => {
                    if (e.button === 1) closeTabs(n, v)
                  }}
                  onDoubleClick={maximize}
                >
                  {v.pinned && <Pin size={12} />}
                  <span>{label(v)}</span>
                </button>
                <button
                  className="aw-tab-close"
                  title={v === t ? "关闭标签" : "关闭 " + label(v)}
                  aria-label={"关闭标签 " + label(v)}
                  disabled={v.pinned}
                  onClick={() => closeTabs(n, v)}
                >
                  <X />
                </button>
              </div>
            ))}
          </div>
          {assets && studyId && reading?.book.articles.has(studyId) && (
            <button
              className="aw-related-assets"
              aria-label="本篇相关资产"
              title="本篇相关资产"
              onClick={() => open({ kind: "assets", studyId }, n)}
            >
              <LibraryBig />
              <span>本篇相关资产</span>
            </button>
          )}
          <button title="新建空白页 (Ctrl+N)" aria-label="新建空白页" onClick={() => blank(n)}>
            <Plus />
          </button>
          <button
            title="向右分栏 (Ctrl+\\)"
            aria-label="向右分栏"
            onClick={() => blank(n, "right")}
          >
            <Columns2 />
          </button>
          <button
            title="向下分栏 (Ctrl+Shift+\\)"
            aria-label="向下分栏"
            onClick={() => blank(n, "bottom")}
          >
            <Rows2 />
          </button>
          {t && t.view.kind !== "blank" && (
            <button
              title={t.pinned ? "取消固定" : "固定标签"}
              onClick={() =>
                update((l) => {
                  const g = owner(l.root, t.id)!
                  g.tabs = g.tabs.map((v) => (v.id === t.id ? { ...v, pinned: !v.pinned } : v))
                })
              }
            >
              {t.pinned ? <PinOff /> : <Pin />}
            </button>
          )}
          <button title={layout.max ? "还原" : "最大化"} onClick={maximize}>
            {layout.max ? <Minimize2 /> : <Maximize2 />}
          </button>
          <button
            className="aw-close-group"
            title={n.tabs.some((v) => v.pinned) ? "请先取消固定再关闭分栏" : "关闭分栏"}
            aria-label="关闭分栏"
            disabled={!n.tabs.length || n.tabs.some((v) => v.pinned)}
            onClick={() => closeTabs(n)}
          >
            <X />
          </button>
        </div>
        <div
          className="aw-content"
          key={t?.id}
          data-kind={t?.view.kind ?? "blank"}
          ref={(el) => {
            if (el && t) {
              slots.set(t.id, el)
              return () => {
                slots.delete(t.id)
              }
            }
          }}
        >
          {((!t && !desk) || t?.view.kind === "blank") && (
            <BlankPane
              data={data}
              quickOpen={searchable ? () => findObject(n) : undefined}
              hasAssets={!!assets}
              hasPapers={!!assets?.Papers}
              nav={nav}
              projectId={null}
              actions={actions(n)}
              boards={catalog}
              open={(v) => open(v, n)}
              createBoard={() => create(n)}
            />
          )}
        </div>
      </div>
    )
  }
  function focusPane(e: { target: EventTarget }) {
    if (!(e.target instanceof Element) || e.target.closest(".aw-strip")) return
    const groupId = e.target.closest<HTMLElement>(".aw-group")?.dataset.group
    const group = all.find((g) => g.id === groupId)
    if (group) focus(group, current(group))
  }
  const visible = all.find((g) => g.id === layout.max) ?? layout.root
  const [minWidth, minHeight] = minimum(visible)
  const waiting = doc.loading
  const Header = window.researchHeader
  useEffect(() => {
    const api = window.localWorkbench
    if (!waiting && api?.created && data.nodes.some((n) => n.id === api.created)) {
      const nodeId = api.created
      api.created = undefined
      open({ kind: "read", nodeId })
    }
  }, [data, waiting])
  return (
    <div className="aw-shell" data-aw-theme={theme} ref={shell} inert={leaving}>
      {library && (
        <Library
          close={() => showLibrary(false)}
          direct={(path) => {
            showLibrary(false)
            void markdown(path)
          }}
          open={(loc) => {
            showLibrary(false)
            void fetchDocument(loc.path, "", loc.id)
          }}
          revoke={(id) => {
            navigationToken.current++
            for (const s of props.sources)
              for (const [key, file] of s.files) if (file.origin?.id === id) s.files.delete(key)
            refreshFiles((n) => n + 1)
          }}
        />
      )}
      {quick && (
        <QuickOpen
          data={data}
          boards={catalog}
          open={(view) => open(view, all.find((g) => g.id === quickGroup.current) ?? home())}
          dismiss={() => showQuick(false)}
        />
      )}
      <div className="aw-header" inert={waiting}>
        {!props.offlineViews && (
          <input
            hidden
            style={{ display: "none" }}
            ref={filePicker}
            type="file"
            accept=".md,.markdown"
            aria-label="选取 Markdown 文件"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0]
              e.currentTarget.value = ""
              if (file) void readFile(file)
            }}
          />
        )}
        <button
          className="aw-side-toggle"
          aria-expanded={sidebar.open}
          title="切换侧栏 (Ctrl+B)"
          aria-label="切换侧栏"
          onClick={() => setSidebar(!sidebar.open)}
        >
          <PanelLeft />
        </button>
        {Header ? (
          <Header
            browse={(kind) => open({ kind })}
            flush={() => doc.flush()}
            find={() => findObject()}
            restore={doc.entry}
            back={doc.previous ? doc.resume : undefined}
            closed={!!closed.length}
            reopen={restoreTabs}
          />
        ) : (
          <>
            <b>
              {reading
                ? reading.live?.project
                  ? "研究工作区"
                  : "科研试读"
                : data.studyTitle
                  ? "本地试读"
                  : props.mode === "codex"
                    ? "研究工作区"
                    : "本地模拟"}
            </b>
            {props.sources.length > 1 ? (
              <select
                className="aw-dataset"
                aria-label="资料集"
                title="切换时保存当前布局和面板。各资料集的草稿只在本次工作区内保留"
                value={data.id}
                disabled={doc.reading}
                onChange={(e) => {
                  const i = e.target.selectedIndex
                  if (props.sources[i].data !== data) void go(() => props.choose(i))
                }}
              >
                {props.sources.map((s) => (
                  <option key={s.data.id} value={s.data.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            ) : (
              <span>
                {props.sources[0].label}
                {props.offlineViews &&
                  reading &&
                  ` · ${reading.book.articles.size} 页 · ${reading.live?.project ? "本机资料" : "离线"}`}
              </span>
            )}
            <select
              aria-label="打开视图"
              value=""
              onChange={(e) => {
                const id = e.target.value
                const graph = graphKinds.find((kind) => kind === id)
                if (id === "blank") blank()
                else if (id === "temporary" && reading?.live?.project)
                  open({ kind: "chat", roleId: data.roles[0].id })
                else if (id === "find") findObject()
                else if (id === "assets") open({ kind: "assets" })
                else if (id === "papers") open({ kind: "papers" })
                else if (id === "library") showLibrary(true)
                else if (id === "entry") doc.entry()
                else if (id === "resume") doc.resume()
                else if (id === "markdown") markdown()
                else if (id.startsWith("guide:")) {
                  const file = data.studyFiles?.[Number(id.slice(6))]
                  if (file) void markdown(file.path)
                } else if (graph) open({ kind: graph })
                else if (id === "new") create(home())
                else if (id.startsWith("r:")) open({ kind: "read", nodeId: id.slice(2) })
                else if (id.startsWith("b:")) open({ kind: "board", boardId: id.slice(2) })
                else open({ kind: "chat", roleId: id.slice(2) })
              }}
            >
              <option value="" disabled>
                ＋ 打开视图
              </option>
              <option value="blank">新建空白页</option>
              {reading?.live?.project && <option value="temporary">临时对话</option>}
              {searchable && <option value="find">快速打开…　Ctrl+P</option>}
              {assets && <option value="assets">科研资产</option>}
              {assets?.Papers && <option value="papers">文献库</option>}
              {props.views && (
                <option value="entry">{reading ? "恢复四栏布局" : "总目录入口"}</option>
              )}
              {doc.previous && <option value="resume">返回原布局</option>}
              {!props.offlineViews && !reading && (
                <option value="markdown">打开 Markdown 文件…</option>
              )}
              {!props.offlineViews && !reading && props.views && (
                <option value="library">本机文件与常用目录…</option>
              )}
              {!props.offlineViews &&
                data.studyFiles?.map((file, i) => (
                  <option key={file.path} value={"guide:" + i}>
                    {file.title}
                  </option>
                ))}
              {graphKinds.map((kind) => (
                <option key={kind} value={kind}>
                  {reading && kind === "timeline" ? "发展脉络" : graphTitles[kind]}
                </option>
              ))}
              <option value="new">新建面板</option>
              {!searchable && (
                <>
                  <optgroup label="面板">
                    {catalog.list.map((b) => (
                      <option key={b.id} value={"b:" + b.id}>
                        {b.name}
                      </option>
                    ))}
                  </optgroup>
                  {!!data.roles.length && (
                    <optgroup label="对话">
                      {data.roles.map((r) => (
                        <option key={r.id} value={"c:" + r.id}>
                          {r.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="研究">
                    {data.nodes.map((node) => (
                      <option key={node.id} value={"r:" + node.id}>
                        {entryName(node)}
                      </option>
                    ))}
                  </optgroup>
                </>
              )}
            </select>
            <button
              disabled={!closed.length}
              title="恢复上次关闭的标签或分栏 (Ctrl+Shift+T)"
              onClick={restoreTabs}
            >
              恢复标签
            </button>
          </>
        )}
        <DirectoryBar doc={doc} data={data} quiet={!!props.offlineViews} />
        {props.readerPort && data.reader && (
          <ReaderTools
            data={data}
            issues={props.issues}
            disabled={
              doc.saving ||
              doc.reading ||
              doc.review ||
              doc.blocked ||
              !!doc.compare ||
              doc.revision === undefined
            }
            busy={refreshing}
            refresh={() => void reloadReader()}
          />
        )}
        <button
          className="aw-theme-toggle"
          aria-label="切换工作区主题"
          aria-pressed={theme === "night"}
          title={theme === "night" ? "切换至浅色" : "切换至夜间"}
          onPointerDown={(e) => e.preventDefault()}
          onClick={toggleTheme}
        >
          {theme === "night" ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button className="aw-exit" disabled={doc.reading} onClick={() => void go(props.close)}>
          {window.localWorkbench
            ? "关闭工作台"
            : reading
              ? reading.live?.project
                ? "关闭窗口"
                : "关闭试读"
              : "返回工作台"}
        </button>
      </div>
      <div className="aw-workspace">
        {sidebar.open && !waiting && doc.revision !== undefined && (
          <Sidebar
            data={data}
            hasAssets={!!assets}
            hasPapers={!!assets?.Papers}
            nav={nav}
            boards={catalog}
            projectId={null}
            actions={actions(home())}
            open={(v) => open(v)}
            groups={all}
            label={label}
            focusId={home().id}
            select={select}
            width={sidebar.width}
            resize={(w) => setSidebar(true, w)}
            hide={() => setSidebar(false)}
            createBoard={() => create(home())}
          />
        )}
        <div
          className="aw-frame"
          key={doc.epoch}
          inert={doc.revision === undefined}
          onPointerDownCapture={focusPane}
          onFocusCapture={focusPane}
        >
          {waiting ? (
            "正在读取…"
          ) : (
            <div style={{ minWidth, minHeight, width: "100%", height: "100%" }}>
              {render(visible)}
              {all.flatMap((g) =>
                g.tabs.map(
                  (t) =>
                    t.view.kind !== "blank" && (
                      <Surface key={t.id} slots={slots} id={t.id}>
                        {body(g, t)}
                      </Surface>
                    ),
                ),
              )}
            </div>
          )}
        </div>
      </div>
      {desk && moveMenu && (
        <div
          className="rw-peer-backdrop"
          onPointerDown={() => moveTo(undefined)}
          onKeyDown={(e) => {
            if (e.key === "Escape") moveTo(undefined)
          }}
        >
          <div
            role="menu"
            className="rw-peer-menu"
            style={{ left: moveMenu.x, top: moveMenu.y }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {moveMenu.slots.map((slot) => (
              <button
                key={slot}
                onClick={() => {
                  moveTo(undefined)
                  void transfer({ tab: moveMenu.tab }, slot)
                }}
              >
                {moveMenu.tab.pinned ? "在此打开" : "移动至"} · 窗口 {slot}
              </button>
            ))}
            <button
              autoFocus
              onClick={() => {
                moveTo(undefined)
                void desk.request({ kind: "desk_new" }).catch((e) => say(e.message))
              }}
            >
              新建窗口
            </button>
          </div>
        </div>
      )}
      {overlay && (
        <>
          {overlay.drop && <div className="aw-zone" style={overlay.drop.zone} />}
          <div
            className="aw-ghost"
            style={{
              left: Math.min(innerWidth - 150, overlay.x + 12),
              top: Math.min(innerHeight - 44, overlay.y + 12),
            }}
          >
            {overlay.drop?.label ?? "松开取消"}
          </div>
        </>
      )}
      {notice && (
        <div role="status" className="aw-notice">
          {notice}
        </div>
      )}
      {picker && (
        <div
          className="aw-shade"
          onKeyDown={(e) => {
            if (e.key === "Escape") pick(undefined)
          }}
        >
          <div className="aw-dialog" role="dialog" aria-label="引用到草稿">
            <b>引用到草稿 · {picker.clip.title}</b>
            <small title={picker.clip.version}>{picker.clip.source}</small>
            <div>{picker.clip.text}</div>
            {reading?.live?.project ? (
              <div className="aw-recipients" role="group" aria-label="接收人">
                {data.roles.map((r) => (
                  <button
                    type="button"
                    key={r.id}
                    disabled={r.access === "read-only"}
                    aria-pressed={picker.role === r.id}
                    onClick={() => pick({ ...picker, role: r.id })}
                  >
                    {r.name}
                  </button>
                ))}
              </div>
            ) : (
              <select
                autoFocus
                aria-label="接收人"
                value={picker.role}
                onChange={(e) => pick({ ...picker, role: e.target.value })}
              >
                <option value="">请选择接收人</option>
                {data.roles.map((r) => (
                  <option key={r.id} value={r.id} disabled={r.access === "read-only"}>
                    {r.name}
                    {r.access === "read-only" ? "（只读）" : ""}
                  </option>
                ))}
              </select>
            )}
            <div className="aw-row">
              <button onClick={() => pick(undefined)}>取消</button>
              <button disabled={!picker.role} onClick={() => attach(picker.clip, picker.role)}>
                附入草稿
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
