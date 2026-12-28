import { useEffect, useRef, useState } from "react"
import { Search, X } from "lucide-react"
import type { ResearchData, View } from "../api"
import type { Boards } from "./layout"
import "./quick-open.css"

type Props = {
  data: ResearchData
  boards: Boards
  open(view: View): void
  dismiss(): void
}
type Option = { label: string; name: string; aliases: string; view: View }
function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().trim()
}

export function QuickOpen({ data, boards, open, dismiss }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, search] = useState("")
  const [at, move] = useState(0)
  const items: Option[] = [
    ...data.nodes.map((n): Option => ({
      label: n.reader?.navigation ? "导读" : n.form || "研究",
      name: n.title,
      aliases: [n.shortTitle, n.id, n.form].join(" "),
      view: { kind: "read", nodeId: n.id },
    })),
    ...data.roles.map((r): Option => ({
      label: "对话",
      name: r.name,
      aliases: r.id,
      view: { kind: "chat", roleId: r.id },
    })),
    ...boards.list.map((b): Option => ({
      label: "面板",
      name: b.name,
      aliases: b.nodeIds?.join(" ") ?? "",
      view: { kind: "board", boardId: b.id },
    })),
  ]
  const q = normalize(query)
  const matches = q
    ? items
        .filter((item) =>
          q
            .split(/\s+/)
            .every((word) =>
              normalize([item.name, item.aliases, item.label].join(" ")).includes(word),
            ),
        )
        .sort(
          (a, b) =>
            Number(normalize(b.name).startsWith(q)) - Number(normalize(a.name).startsWith(q)),
        )
    : []
  const visible = matches.slice(0, 12)
  useEffect(() => {
    const box = dialog.current!
    box.showModal()
    box.querySelector("input")?.focus()
    return () => box.close()
  }, [])
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" })
  }, [at])
  function choose(item: Option) {
    dismiss()
    open(item.view)
  }
  return (
    <dialog
      ref={dialog}
      aria-label="快速打开"
      className="aw-quick"
      onCancel={dismiss}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss()
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || !visible.length) return
        if (e.key === "Enter" && visible[at]) {
          e.preventDefault()
          choose(visible[at])
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault()
          move((at + (e.key === "ArrowDown" ? 1 : -1) + visible.length) % visible.length)
        }
      }}
    >
      <div className="aw-quick-line">
        <Search size={16} />
        <input
          value={query}
          aria-label="搜索研究、对话或面板"
          placeholder="输入研究名称、编号、对话或面板名"
          onChange={(e) => {
            search(e.target.value)
            move(0)
          }}
        />
        <button type="button" aria-label="关闭快速打开" onClick={dismiss}>
          <X size={16} />
        </button>
      </div>
      {visible.length > 0 && (
        <div className="aw-quick-list" role="listbox">
          {visible.map((item, i) => (
            <button
              type="button"
              key={JSON.stringify(item.view)}
              role="option"
              onPointerMove={() => move(i)}
              aria-selected={i === at}
              onClick={() => choose(item)}
            >
              <small>{item.label}</small>
              <span>{item.name}</span>
            </button>
          ))}
        </div>
      )}
      <div className="aw-quick-hint">
        {!q
          ? "按名称查找，支持用空格分隔关键词"
          : matches.length > 12
            ? "前 12 项 · 继续输入以缩小范围"
            : matches.length
              ? "↑ ↓ 选择　Enter 打开"
              : "没有匹配项"}
      </div>
    </dialog>
  )
}
