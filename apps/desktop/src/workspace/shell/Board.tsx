import { useLayoutEffect, useRef, useState } from "react"
import { Check, Link2, Pencil, Search, X } from "lucide-react"
import type { PointerEvent } from "react"
import type { Clip, Fields, PanePort } from "../api"
import { card, entryName, note, type Board, type Card } from "./layout"
import { track } from "./pointer"
import { sourceLabel } from "../research/labels"
import { displayedClip, onCard } from "../study/sharing"
import {
  CardNotes,
  Visibility,
  useCardNotes,
  type CardSelection,
} from "../study/sharing/BoardTools"

export type Moving = { boardId: string; cardId: string; dx: number; dy: number }
type Props = {
  undo?: () => void
  link: (nodeId: string, add: boolean) => void
  board: Board
  originalName: string
  rename(name: string): void
  list: Board[]
  port: PanePort
  change: (id: string) => void
  create: () => void
  edit: (fn: (cards: Card[]) => Card[]) => void
  state: Fields
  save: (state: Fields) => void
  drag: (e: PointerEvent, clip: Clip, moving: Moving) => void
}

export function BoardPane({
  undo,
  link,
  board,
  originalName,
  rename,
  list,
  port,
  change,
  create,
  edit,
  state,
  save,
  drag,
}: Props) {
  const stage = useRef<HTMLDivElement>(null)
  const [title, setTitle] = useState<{ id: string; value: string }>()
  const editing = title?.id === board.id
  function beginRename() {
    setTitle({ id: board.id, value: originalName })
  }
  function finishRename() {
    const value = editing ? title.value.trim() : ""
    if (value && value !== originalName) rename(value)
    setTitle(undefined)
  }
  useLayoutEffect(() => {
    const el = stage.current!
    const prevent = (e: WheelEvent) => {
      if (!(e.target as Element).closest(".aw-paper,textarea")) e.preventDefault()
    }
    el.addEventListener("wheel", prevent, { passive: false })
    return () => el.removeEventListener("wheel", prevent)
  }, [])
  const [selection, select] = useState<{ id: string; clip: Clip }>()
  const [annotating, annotate] = useState<CardSelection>()
  const { reading } = port
  const removeNotes = useCardNotes(reading, board)
  const z = typeof state.zoom === "number" ? state.zoom : 1
  const x = Number(state.x) || 0,
    y = Number(state.y) || 0
  const width = Math.max(680, 1600 / z, ...board.cards.map((c) => c.x + c.w + 90))
  const height = Math.max(960, 1100 / z, ...board.cards.map((c) => c.y + c.h + 90))
  useLayoutEffect(() => {
    stage.current?.scrollTo(x, y)
  }, [x, y, z])
  function zoom(factor: number, u = 0, v = 0) {
    const next = Math.min(3, Math.max(0.35, Math.round(factor * 100) / 100))
    save({
      zoom: next,
      x: Math.max(0, ((x + u) * next) / z - u),
      y: Math.max(0, ((y + v) * next) / z - v),
    })
  }
  function update(id: string, patch: Partial<Card>) {
    edit((cards) => cards.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  }
  function pick(c: Card, text: string) {
    const { clip } = c
    const node =
      clip.kind === "node" && clip.version === port.data.version
        ? port.data.nodes.find((n) => n.id === clip.sourceId)
        : undefined
    const title = node?.status === "proposal" ? entryName(node) : clip.title
    select(text.trim() ? { id: c.id, clip: { ...clip, title, text, excerpt: true } } : undefined)
  }
  function add() {
    const top = Math.max(16, ...board.cards.map((c) => c.y + c.h + 20))
    edit((cards) => [...cards, card(note(board.name), 16, top, true)])
    save({ zoom: z, x: 0, y: Math.max(0, (top - 20) * z) })
  }
  return (
    <div
      className="aw-board"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (
          e.key === "F2" &&
          !editing &&
          !(e.target instanceof HTMLTextAreaElement) &&
          !(e.target instanceof HTMLInputElement)
        ) {
          e.preventDefault()
          beginRename()
          return
        }
        if (
          !undo ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLInputElement
        )
          return
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
          e.preventDefault()
          select(undefined)
          undo()
        }
      }}
    >
      <div className="aw-tools">
        {editing ? (
          <input
            className="aw-board-name"
            aria-label="面板名称"
            autoFocus
            value={title.value}
            placeholder="输入面板名"
            onFocus={(e) => e.target.select()}
            onChange={(e) => setTitle({ id: board.id, value: e.target.value })}
            onBlur={finishRename}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === "Enter") {
                e.preventDefault()
                e.currentTarget.blur()
              }
              if (e.key === "Escape") {
                e.preventDefault()
                setTitle(undefined)
              }
            }}
          />
        ) : (
          <>
            <select aria-label="面板" value={board.id} onChange={(e) => change(e.target.value)}>
              {list.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="重命名面板"
              title="重命名面板 · F2"
              onClick={beginRename}
            >
              <Pencil size={13} />
            </button>
          </>
        )}
        <button aria-label="新建面板" title="新建面板" onClick={create}>
          ＋
        </button>
        <BoardLinks board={board} port={port} link={link} />
        <button onClick={add}>便笺</button>
        <button
          aria-label="撤销面板操作"
          title="撤销面板操作 · 最近 5 分钟，仅本次打开有效"
          disabled={!undo}
          onClick={() => {
            select(undefined)
            undo?.()
          }}
        >
          ↶
        </button>
        <button aria-label="缩小画布" onClick={() => zoom(z / 1.15)}>
          −
        </button>
        <button title="恢复原大" onClick={() => save({ zoom: 1, x: 0, y: 0 })}>
          {Math.round(z * 100)}%
        </button>
        <button aria-label="放大画布" onClick={() => zoom(z * 1.15)}>
          ＋
        </button>
        {reading && <Visibility reading={reading} board={board} roles={port.data.roles} />}
      </div>
      {reading &&
        annotating?.boardId === board.id &&
        board.cards.some((c) => c.id === annotating.cardId) && (
          <CardNotes reading={reading} selection={annotating} close={() => annotate(undefined)} />
        )}
      <div
        className="aw-stage"
        ref={stage}
        onScroll={(e) => {
          const { scrollLeft, scrollTop } = e.currentTarget
          if (scrollLeft !== x || scrollTop !== y) save({ x: scrollLeft, y: scrollTop, zoom: z })
        }}
        onWheel={(e) => {
          if (!e.deltaY || (e.target as Element).closest(".aw-paper,textarea")) return
          const r = e.currentTarget.getBoundingClientRect()
          zoom(z * (e.deltaY > 0 ? 1 / 1.12 : 1.12), e.clientX - r.left, e.clientY - r.top)
        }}
        onPointerDown={(e) => {
          select(undefined)
          if ((e.target as Element).closest(".aw-card")) return
          const el = e.currentTarget,
            ox = el.scrollLeft + e.clientX,
            oy = el.scrollTop + e.clientY
          track(
            e,
            (p) => el.scrollTo(ox - p.clientX, oy - p.clientY),
            () => {},
          )
        }}
      >
        <div style={{ width: width * z, height: height * z, overflow: "hidden" }}>
          <div
            className="aw-world"
            data-zoom={z}
            style={{ width, height, transform: "scale(" + z + ")" }}
          >
            {board.cards.map((c) => {
              const notes = reading?.state.annotations
              const linked = notes && c.clip.annotationId !== undefined
              const passage =
                linked &&
                notes.find((n) => n.id === c.clip.annotationId && n.target.kind === "article")
              const a = passage ? displayedClip(c.clip, passage) : c.clip
              const missing = linked && !passage
              const count = notes?.filter((n) => onCard(n, board.id, c.id)).length
              const excerpt = selection?.id === c.id ? selection.clip : undefined
              return (
                <div
                  key={c.id}
                  className={"aw-card" + (c.memo ? " aw-memo" : "")}
                  style={{ left: c.x, top: c.y, width: c.w, height: c.h }}
                >
                  <div className="aw-row">
                    <button
                      className="aw-handle"
                      disabled={missing}
                      title="拖动标题移动或跨栏引用"
                      onPointerDown={(e) => {
                        const r =
                          e.currentTarget.parentElement!.parentElement!.getBoundingClientRect()
                        drag(e, a, {
                          boardId: board.id,
                          cardId: c.id,
                          dx: (e.clientX - r.left) / z,
                          dy: (e.clientY - r.top) / z,
                        })
                      }}
                    >
                      ⠿ {a.title}
                      {a.excerpt ? " · 选段" : ""}
                    </button>
                    {reading && !missing && (
                      <button
                        aria-label={"批注 " + a.title}
                        title="批注所选文字或这张卡片"
                        disabled={!a.text.trim() && !count}
                        onPointerDown={(e) => {
                          e.stopPropagation()
                          e.preventDefault()
                        }}
                        onClick={() =>
                          annotate({ boardId: board.id, cardId: c.id, clip: excerpt ?? a })
                        }
                      >
                        批注{count ? " " + count : ""}
                      </button>
                    )}
                    <button
                      aria-label={"移除" + a.title}
                      title={count ? "移除卡片及其 " + count + " 条卡片批注" : "移除卡片"}
                      onClick={() => {
                        removeNotes(c)
                        edit((cards) => cards.filter((v) => v.id !== c.id))
                      }}
                    >
                      ×
                    </button>
                  </div>
                  {missing ? (
                    <div className="aw-paper">正文批注已移除</div>
                  ) : c.memo ? (
                    <textarea
                      aria-label="随手记"
                      placeholder="写下讨论内容…"
                      value={a.text}
                      onChange={(e) => {
                        select(undefined)
                        update(c.id, {
                          clip: {
                            ...a,
                            text: e.target.value,
                            version: String(Number(a.version) + 1),
                          },
                        })
                      }}
                      onSelect={(e) => {
                        const t = e.currentTarget
                        pick(c, t.value.slice(t.selectionStart, t.selectionEnd))
                      }}
                    />
                  ) : (
                    <div
                      className="aw-paper"
                      onMouseUp={(e) => {
                        const s = window.getSelection()
                        if (
                          s &&
                          e.currentTarget.contains(s.anchorNode) &&
                          e.currentTarget.contains(s.focusNode)
                        )
                          pick({ ...c, clip: a }, s.toString())
                      }}
                    >
                      {a.text}
                    </div>
                  )}
                  <div className="aw-row" onPointerDown={(e) => e.stopPropagation()}>
                    {missing ? (
                      <span />
                    ) : excerpt ? (
                      <button
                        className="aw-handle"
                        onPointerDown={(e) => {
                          e.preventDefault()
                          port.beginDrag(e, excerpt)
                        }}
                        onClick={() => port.place(excerpt)}
                      >
                        ⠿ 放入选段
                      </button>
                    ) : (
                      <button
                        className="aw-origin"
                        title={a.source + " · " + a.version}
                        onClick={() => port.open({ kind: "source", clip: a })}
                      >
                        {sourceLabel(port.data, a)}
                      </button>
                    )}
                    {a.questionId && (
                      <button
                        onClick={() => {
                          const eventId =
                            passage && passage.target.kind === "article"
                              ? passage.target.eventId
                              : reading && a.kind === "event"
                                ? a.sourceId
                                : undefined
                          port.open({
                            kind: "read",
                            nodeId: a.questionId!,
                            ...(eventId && { eventId }),
                          })
                        }}
                      >
                        原问题
                      </button>
                    )}
                    <button
                      disabled={missing}
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => port.quote(excerpt ?? a)}
                    >
                      {excerpt ? "引用选段" : "引用"}
                    </button>
                    <span
                      className="aw-corner"
                      title="改变大小"
                      onPointerDown={(e) => {
                        e.preventDefault()
                        track(
                          e,
                          (p) =>
                            update(c.id, {
                              w: Math.max(215, c.w + (p.clientX - e.clientX) / z),
                              h: Math.max(125, c.h + (p.clientY - e.clientY) / z),
                            }),
                          () => {},
                        )
                      }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

function BoardLinks({ board, port, link }: Pick<Props, "board" | "port" | "link">) {
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [filter, set] = useState("")
  const ids = board.nodeIds ?? []
  const nodes = port.data.nodes
  const query = filter.trim().toLocaleLowerCase()
  const matches = (value: string) => value.toLocaleLowerCase().includes(query)
  const linked = ids.map((id) => {
    const node = nodes.find((n) => n.id === id)
    return { id, title: node ? entryName(node) : "未在目录中找到 · " + id }
  })
  const available = nodes.filter(
    (n) => !ids.includes(n.id) && [entryName(n), n.shortTitle ?? "", n.id].some(matches),
  )
  return (
    <>
      <button
        aria-label="管理研究关联"
        aria-haspopup="dialog"
        title={linked.map((item) => item.title).join("\n") || "关联研究"}
        data-linked={!!ids.length}
        onClick={() => {
          dialog.current?.showModal()
          field.current?.focus()
        }}
      >
        <Link2 size={14} /> 关联 {ids.length}
      </button>
      <dialog
        className="aw-links"
        ref={dialog}
        aria-label="管理研究关联"
        onClose={() => set("")}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="aw-row">
          <strong>{board.name}</strong>
          <button aria-label="关闭研究关联" onClick={() => dialog.current?.close()}>
            <X size={16} />
          </button>
        </div>
        <p>关联后可从研究菜单打开此板。添加或解除关联都会保留现有卡片。</p>
        <h3>已关联 · {ids.length}</h3>
        {linked.map(({ id, title }) => (
          <div key={id} className="aw-row aw-linked">
            <Check size={14} />
            <span>{title}</span>
            <button aria-label={"解除关联 " + title} onClick={() => link(id, false)}>
              解除
            </button>
          </div>
        ))}
        <label>
          <Search size={15} />
          <input
            type="search"
            aria-label="查找可关联研究"
            ref={field}
            value={filter}
            onChange={(e) => set(e.target.value)}
            placeholder="按研究名称或编号查找"
          />
        </label>
        <div className="aw-link-list">
          {available.map((n) => (
            <button key={n.id} aria-label={"关联 " + entryName(n)} onClick={() => link(n.id, true)}>
              <span>{entryName(n)}</span>
              <Link2 size={14} />
            </button>
          ))}
          {!available.length && <p>没有可添加的研究</p>}
        </div>
      </dialog>
    </>
  )
}
