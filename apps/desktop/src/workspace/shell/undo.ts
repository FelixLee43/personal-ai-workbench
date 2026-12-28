import { useEffect, useState } from "react"
import type { Card } from "./layout"

// Each board gesture changes one card. Keep just its inverse, never the workspace.
type Change = {
  board: string
  id: string
  index: number
  previous?: Card
  kind: "insert" | "remove" | "text" | "size" | "move"
  at: number
}
const lifetime = 5 * 60_000
const recent = (c: Change) => Date.now() - c.at < lifetime

export function useCardUndo(epoch: number) {
  const [items, set] = useState<Change[]>([])
  useEffect(() => set([]), [epoch])
  useEffect(() => {
    if (!items.length) return
    const next = Math.min(...items.map((c) => c.at)) + lifetime
    const timer = setTimeout(
      () => set((list) => list.filter(recent)),
      Math.max(1, next - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [items])
  function record(board: string, before: Card[], after: Card[]) {
    const existing = new Map(before.map((c) => [c.id, c]))
    const changed = after.find((c) => existing.get(c.id) !== c)
    const previous = changed ? existing.get(changed.id) : before.find((c) => !after.includes(c))
    const id = (changed ?? previous)?.id
    if (!id) return
    const kind = !previous
      ? "insert"
      : !changed
        ? "remove"
        : previous.clip.text !== changed.clip.text
          ? "text"
          : previous.w !== changed.w || previous.h !== changed.h
            ? "size"
            : "move"
    const at = Date.now()
    const change: Change = {
      board,
      id,
      previous,
      index: previous ? before.indexOf(previous) : -1,
      kind,
      at,
    }
    set((list) => {
      const last = list.at(-1)
      if (
        (kind === "text" || kind === "size") &&
        last?.board === board &&
        last.id === id &&
        last.kind === kind &&
        at - last.at < 1000
      )
        return [...list.slice(0, -1), { ...last, at }]
      return [...list.filter(recent).slice(-19), change]
    })
  }
  function take(board: string, cards: Card[]) {
    const c = items
      .slice()
      .reverse()
      .find((x) => x.board === board && recent(x))
    if (!c) return cards
    set((list) => list.filter((x) => x !== c))
    const next = cards.filter((v) => v.id !== c.id)
    if (c.previous) next.splice(c.index, 0, c.previous)
    return next
  }
  return { record, take, has: (board: string) => items.some((c) => c.board === board && recent(c)) }
}
