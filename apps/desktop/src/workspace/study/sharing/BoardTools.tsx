import { useLayoutEffect, useRef, useState } from "react"
import { X } from "lucide-react"
import type { Clip, Role } from "../../api"
import type { Board, Card } from "../../shell/layout"
import type { Annotation, ReadingPort } from "../contracts"
import { onCard } from "./index"
import "./sharing.css"

export function Visibility({
  reading,
  board,
  roles,
}: {
  reading: ReadingPort
  board: Board
  roles: Role[]
}) {
  const enabled = reading.state.visibleBoards.includes(board.id)
  const names = roles
    .filter(
      (r) =>
        (r.access === "mock" || (r.access === "study" && !!reading.live)) &&
        reading.grants.some((g) => g.roleId === r.id && g.boardIds.includes(board.id)),
    )
    .map((r) => r.name)
  return (
    <div className="sharing-switch">
      <button
        role="switch"
        aria-checked={enabled}
        aria-label={reading.live?.project ? "共享给对话" : "对话可见"}
        title={
          reading.live?.project
            ? "开启后，下次发消息时附上此板的摘要和后续变化。关闭时仍可按需查阅。"
            : "开启时允许对应对话按需查阅此面板。"
        }
        onClick={() =>
          reading.update((before) => ({
            ...before,
            ...(reading.live?.project && !enabled
              ? {
                  delivered: before.delivered.map((d) => {
                    const key = "board/" + encodeURIComponent(board.id)
                    return {
                      ...d,
                      entries: d.entries.filter((s) => s.id !== key && !s.id.startsWith(key + "/")),
                    }
                  }),
                }
              : {}),
            visibleBoards: before.visibleBoards.includes(board.id)
              ? before.visibleBoards.filter((id) => id !== board.id)
              : [...before.visibleBoards, board.id],
          }))
        }
      >
        <span /> {reading.live?.project ? "共享给对话" : "对话可见"}
      </button>
      {!reading.live?.project && (
        <span>{names.length ? "可共享给 · " + names.join("、") : "未指定模拟对话"}</span>
      )}
    </div>
  )
}

export type CardSelection = { boardId: string; cardId: string; clip: Clip }

export function CardNotes({
  reading,
  selection,
  close,
}: {
  reading: ReadingPort
  selection: CardSelection
  close(): void
}) {
  const { boardId, cardId, clip } = selection
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const [editing, edit] = useState<Annotation>()
  const [body, write] = useState("")
  const notes = reading.state.annotations.filter((a) => onCard(a, boardId, cardId))
  const matches = (a: Annotation, note: Annotation) =>
    onCard(a, boardId, cardId) && a.id === note.id && a.updatedAt === note.updatedAt
  const stale = editing && !notes.some((a) => matches(a, editing))
  const canSave = body.trim() && (editing ? !stale : !!clip.text.trim())
  useLayoutEffect(() => {
    dialog.current?.showModal()
  }, [])
  function reset(note?: Annotation) {
    edit(note)
    write(note?.body ?? "")
    field.current?.focus()
  }
  function save() {
    if (!canSave) return
    const note: Annotation = {
      id: editing?.id ?? crypto.randomUUID(),
      target: { kind: "card", boardId, cardId },
      quote: editing?.quote ?? clip.text,
      version: editing?.version ?? clip.version,
      body: body.trim(),
      updatedAt: Date.now(),
    }
    reading.update((before) => ({
      ...before,
      annotations: editing
        ? before.annotations.map((a) => (matches(a, editing) ? note : a))
        : [...before.annotations, note],
    }))
    reset()
  }
  return (
    <dialog
      ref={dialog}
      className="aw-links sharing-notes"
      aria-label="卡片批注"
      onClose={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="aw-row">
        <strong>卡片批注 · {clip.title}</strong>
        <button aria-label="关闭卡片批注" onClick={() => dialog.current?.close()}>
          <X size={16} />
        </button>
      </div>
      <p>批注依附这张卡片，随本板可见。移除卡片也会移除这些批注。</p>
      {notes.map((note) => (
        <article key={note.id}>
          <blockquote>{note.quote}</blockquote>
          <div>{note.body}</div>
          <div className="aw-row">
            <button onClick={() => reset(note)}>编辑</button>
            <button
              onClick={() => {
                reading.update((before) => ({
                  ...before,
                  annotations: before.annotations.filter((a) => !matches(a, note)),
                }))
                if (editing?.id === note.id) reset()
              }}
            >
              移除批注
            </button>
          </div>
        </article>
      ))}
      <h3>{editing ? "编辑批注" : "新批注"}</h3>
      <blockquote>{editing?.quote ?? clip.text}</blockquote>
      <textarea
        ref={field}
        value={body}
        aria-label="批注内容"
        rows={3}
        placeholder="写下对这段材料的意见…"
        onChange={(e) => write(e.target.value)}
      />
      {stale && <p role="alert">批注已变化，请核对当前内容。</p>}
      <div className="aw-row">
        <button disabled={!canSave} onClick={save}>
          {editing ? "保存修改" : "添加批注"}
        </button>
        {editing && <button onClick={() => reset()}>取消编辑</button>}
      </div>
    </dialog>
  )
}

// The existing undo stack holds the exact removed card for a limited time.
// Keep the dependent annotations only for as long as that object survives.
export function useCardNotes(reading: ReadingPort | undefined, board: Board) {
  const removed = useRef(new WeakMap<Card, Annotation[]>())
  useLayoutEffect(() => {
    if (!reading) return
    const restored = board.cards.flatMap((card) => {
      const notes = removed.current.get(card) ?? []
      removed.current.delete(card)
      return notes
    })
    if (restored.length)
      reading.update((before) => ({
        ...before,
        annotations: [
          ...before.annotations,
          ...restored.filter((note) => !before.annotations.some((a) => a.id === note.id)),
        ],
      }))
  }, [reading, board.cards])
  return (card: Card) => {
    if (!reading) return
    const matches = (a: Annotation) => onCard(a, board.id, card.id)
    const notes = reading.state.annotations.filter(matches)
    if (!notes.length) return
    removed.current.set(card, notes)
    reading.update((before) => ({
      ...before,
      annotations: before.annotations.filter((a) => !matches(a)),
    }))
  }
}
