import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react"
import { createPortal } from "react-dom"
import {
  BookOpen,
  Columns2,
  FilePlus2,
  GitFork,
  Link2,
  MapPin,
  MessageSquare,
  ListTree,
  PanelsTopLeft,
  RotateCcw,
  SquareDashed,
  Star,
} from "lucide-react"
import type { ClusterChange, ClusterMark, PanePort, ResearchCommand, ResearchNode } from "./api"
import { buildIndex, entriesAt, skyRoots } from "./research/data"
import "./object-menu.css"

type Port = Pick<PanePort, "data" | "actions" | "open">
type StarControl = {
  mark?: ClusterMark
  update(changes: ClusterChange[]): void
}
type Anchor = {
  button: HTMLButtonElement
  keyboard?: boolean
  x: number
  y: number
  node: ResearchNode
  from?: string | null
}
type Click = MouseEvent<HTMLButtonElement>
type Key = KeyboardEvent<HTMLButtonElement>

export function readNode({ actions, open }: Pick<Port, "actions" | "open">, nodeId: string) {
  if (actions) actions.dispatch({ kind: "read", nodeId, placement: "reuse" })
  else open({ kind: "read", nodeId })
}

// Resolve a pair on the same button. Cancel at the second press, even when
// the user holds it down to drag. Keyboard and assistive clicks never wait.
function useObjectClicks() {
  const pending = useRef<{ button: HTMLElement; timer: number } | null>(null)
  const second = useRef<HTMLElement | null>(null)
  function cancel() {
    if (pending.current) clearTimeout(pending.current.timer)
    pending.current = second.current = null
  }
  useLayoutEffect(() => {
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    document.addEventListener(
      "pointerdown",
      (e) => {
        const first = pending.current?.button
        cancel()
        if (e.button === 0 && first?.contains(e.target as Node)) second.current = first
      },
      options,
    )
    for (const event of ["keydown", "pointercancel", "contextmenu", "wheel"])
      document.addEventListener(event, cancel, options)
    window.addEventListener("blur", cancel, { signal: controller.signal })
    return () => {
      controller.abort()
      cancel()
    }
  }, [])
  return (e: MouseEvent<HTMLElement>, single: () => void, double: () => void) => {
    const button = e.currentTarget
    const pair = second.current === button || pending.current?.button === button
    cancel()
    if (!e.detail) single()
    else if (pair) double()
    else
      pending.current = {
        button,
        timer: window.setTimeout(() => {
          pending.current = null
          if (button.isConnected) single()
        }, 500),
      }
  }
}

export function useObjectControls(
  port: Port,
  star?: (id: string, parent?: string | null) => StarControl,
  listBranch?: (id: string) => void,
) {
  const click = useObjectClicks()
  const [anchor, set] = useState<Anchor | null>(null)
  function context(node: ResearchNode, from?: string | null) {
    return {
      "aria-haspopup": "menu" as const,
      onContextMenu(e: Click) {
        e.preventDefault()
        e.stopPropagation()
        set({ button: e.currentTarget, x: e.clientX, y: e.clientY, node, from })
      },
      onKeyDown(e: Key) {
        if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return
        e.preventDefault()
        e.stopPropagation()
        const button = e.currentTarget
        const rect = button.getBoundingClientRect()
        set({ button, x: rect.left, y: rect.bottom, node, from, keyboard: true })
      },
    }
  }
  return {
    click,
    context,
    read: (nodeId: string) => readNode(port, nodeId),
    menu: anchor && (
      <ObjectMenu
        port={port}
        anchor={anchor}
        star={anchor.from === undefined ? undefined : star?.(anchor.node.id, anchor.from)}
        listBranch={listBranch}
        dismiss={() => set(null)}
      />
    ),
  }
}

export type ObjectControls = ReturnType<typeof useObjectControls>

function ObjectMenu({
  port,
  anchor,
  star,
  listBranch,
  dismiss,
}: {
  port: Port
  anchor: Anchor
  star?: StarControl
  listBranch?: (id: string) => void
  dismiss(): void
}) {
  const menu = useRef<HTMLDivElement>(null)
  const { node, button, from } = anchor
  const { data, actions, open } = port
  const research = useMemo(() => buildIndex(data), [data])
  const nodeId = node.id
  const via =
    from &&
    data.relations?.some(
      (r) => r.kind === "participates" && r.nodeId === nodeId && r.projectId === from,
    )
      ? { viaProjectId: from }
      : {}
  const canLocate =
    !data.sky ||
    node.parentId !== null ||
    via.viaProjectId ||
    skyRoots(data).some((n) => n.id === nodeId) ||
    entriesAt(data, nodeId).length > 0
  const role = data.roles.find(
    (r) => r.id === node.roleId && r.projectId === node.projectId && r.access === "mock",
  )
  const first = research.events.find((event) =>
    research.path(research.nodes.get(event.questionId)!).includes(node),
  )

  useLayoutEffect(() => {
    const el = menu.current!
    function position() {
      const { width, height } = el.getBoundingClientRect()
      const fit = (start: number, length: number, limit: number) => {
        const end = limit - length - 6
        if (start + 4 <= end) return Math.max(6, start + 4)
        if (start - length >= 10) return Math.min(end, start - length - 4)
        return Math.max(6, end)
      }
      el.style.left = fit(anchor.x, width, innerWidth) + "px"
      el.style.top = fit(anchor.y, height, innerHeight) + "px"
    }
    position()
    el.querySelector("button")?.focus({ preventScroll: true })
    const observer = new ResizeObserver(position)
    observer.observe(el)
    const controller = new AbortController()
    const options = { signal: controller.signal, capture: true }
    function outside(e: Event) {
      // Focusing an off-screen row can queue a scroll before Shift+F10.
      // Ignore that notification if the menu is still at its original anchor.
      if (e.type === "scroll" && anchor.keyboard) {
        const rect = button.getBoundingClientRect()
        if (rect.left === anchor.x && rect.bottom === anchor.y) return
      }
      if (!el.contains(e.target as Node)) dismiss()
    }
    for (const event of ["pointerdown", "focusin", "scroll"])
      document.addEventListener(event, outside, options)
    window.addEventListener("blur", dismiss, { signal: controller.signal })
    window.addEventListener("resize", position, options)
    return () => {
      observer.disconnect()
      controller.abort()
    }
  }, [anchor])

  function close() {
    dismiss()
    button.focus({ preventScroll: true })
  }
  function run(action: () => void) {
    close()
    action()
  }
  function send(command: ResearchCommand) {
    run(() => actions?.dispatch(command))
  }
  function locate(view: "cluster" | "tree" | "timeline") {
    const hint = view === "cluster" ? via : {}
    const revealId = view === "timeline" && first && first.questionId !== nodeId ? first.id : nodeId
    if (actions) send({ kind: "locate", view, nodeId, ...hint })
    else
      run(() =>
        open(
          view === "cluster"
            ? { kind: view, revealId, locateOnly: true, ...hint }
            : { kind: view, revealId },
        ),
      )
  }
  function navigate(e: KeyboardEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey) return dismiss()
    e.stopPropagation()
    if (e.key === "Tab") return close()
    if (e.key === "Escape") {
      e.preventDefault()
      return close()
    }
    const items = [...e.currentTarget.querySelectorAll("button")]
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? items.length - 1
          : ["ArrowDown", "ArrowRight"].includes(e.key)
            ? (i + 1) % items.length
            : ["ArrowUp", "ArrowLeft"].includes(e.key)
              ? (i + items.length - 1) % items.length
              : -1
    if (next < 0) return
    e.preventDefault()
    items[next].focus()
  }

  return createPortal(
    <div
      ref={menu}
      className="aw-object-menu"
      role="menu"
      aria-label={node.title + " 操作"}
      onKeyDown={navigate}
      onContextMenu={(e) => e.preventDefault()}
    >
      <strong title={node.title}>{node.title}</strong>
      <button role="menuitem" onClick={() => run(() => readNode(port, nodeId))}>
        <BookOpen />
        打开阅读
      </button>
      {actions && (
        <>
          <button role="menuitem" onClick={() => send({ kind: "read", nodeId, placement: "tab" })}>
            <PanelsTopLeft />
            在新标签页打开
          </button>
          <button
            role="menuitem"
            onClick={() => send({ kind: "read", nodeId, placement: "right" })}
          >
            <Columns2 />
            在右侧分栏打开
          </button>
        </>
      )}
      <hr />
      {canLocate && (
        <button role="menuitem" onClick={() => locate("cluster")}>
          <MapPin />
          在星图中定位
        </button>
      )}
      {listBranch
        ? data.nodes.some((n) => n.parentId === nodeId) && (
            <button role="menuitem" onClick={() => run(() => listBranch(nodeId))}>
              <ListTree />
              只看这支
            </button>
          )
        : !node.reader?.navigation && (
            <button role="menuitem" onClick={() => locate("tree")}>
              <ListTree />
              在研究列表中定位
            </button>
          )}
      {first && (
        <button role="menuitem" onClick={() => locate("timeline")}>
          <GitFork />
          在时间脉络中定位
        </button>
      )}
      {star && (
        <>
          <div role="group" aria-label="星等" className="aw-object-rank">
            <Star />
            星等
            {(["淡显", "常规", "重点"] as const).map((label, i) => (
              <button
                key={label}
                role="menuitemradio"
                aria-checked={(star.mark?.rank ?? 1) === i}
                onClick={() =>
                  run(() => star.update([{ nodeId, rank: i === 0 ? 0 : i === 2 ? 2 : null }]))
                }
              >
                {label}
              </button>
            ))}
          </div>
          {star.mark?.position && (
            <button
              role="menuitem"
              onClick={() => run(() => star.update([{ nodeId, position: null }]))}
            >
              <RotateCcw />
              还原位置
            </button>
          )}
        </>
      )}
      {actions && (
        <>
          <hr />
          {role && (
            <button role="menuitem" onClick={() => send({ kind: "chat", nodeId, roleId: role.id })}>
              <MessageSquare />
              负责人对话 · {role.name}
            </button>
          )}
          <button role="menuitem" onClick={() => send({ kind: "new-board", nodeId })}>
            <FilePlus2 />
            新建关联面板
          </button>
          {actions.boards.map(({ id, name, nodeIds }) => {
            const linked = nodeIds?.includes(nodeId)
            return (
              <button
                key={id}
                role="menuitem"
                title={name + " · " + id}
                onClick={() =>
                  send({ kind: linked ? "open-board" : "link-board", nodeId, boardId: id })
                }
              >
                {linked ? <SquareDashed /> : <Link2 />}
                {linked ? "打开面板" : "关联面板"} · {name}
              </button>
            )
          })}
        </>
      )}
    </div>,
    button.closest(".aw-shell") ?? document.body,
  )
}
