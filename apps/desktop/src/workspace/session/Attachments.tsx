import { useLayoutEffect, useRef, useState } from "react"
import { BookOpen, FileText, Layers, MessageSquareText, Quote, StickyNote, X } from "lucide-react"
import { attachment, type Attachment, type Conversation } from "./controller"
import "./attachments.css"

function iconFor(type: string) {
  switch (type) {
    case "便笺":
      return StickyNote
    case "对话摘录":
      return MessageSquareText
    case "科研资产":
      return Layers
    case "研究正文":
      return BookOpen
    case "批注":
    case "正文选段":
      return Quote
    default:
      return FileText
  }
}
const headline = (a: Attachment) =>
  a.type === "便笺" || a.type === "对话摘录"
    ? a.text.trim().split(/\r?\n/, 1)[0].slice(0, 100) || a.type
    : a.title || a.type

function Preview({ item, close }: { item: Attachment; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const Icon = iconFor(item.type)
  const [crop, setCrop] = useState("")
  useLayoutEffect(() => {
    let live = true
    if (item.type === "文献")
      window.researchDesk
        ?.preview?.(item.text)
        .then((url) => {
          if (live && url) setCrop(url)
        })
        .catch(() => {})
    return () => {
      live = false
    }
  }, [item])
  useLayoutEffect(() => {
    const box = dialog.current!
    box.showModal()
    return () => box.close()
  }, [])
  return (
    <dialog
      className="wa-preview"
      ref={dialog}
      aria-label="附件预览"
      onClose={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <header>
        <Icon size={19} aria-hidden />
        <div>
          <strong>{item.title || item.type}</strong>
          <div>{item.source}</div>
        </div>
        <button type="button" aria-label="关闭附件预览" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <section>
        {crop && <img alt="框选的 PDF 原图" src={crop} />}
        {item.text}
      </section>
    </dialog>
  )
}

export function Attachments({
  items,
  remove,
}: {
  items: Attachment[]
  remove?: (index: number) => void
}) {
  const [shown, show] = useState<Attachment>()
  const strip = useRef<HTMLDivElement>(null)
  const last = useRef(0)
  useLayoutEffect(() => {
    if (remove && items.length > last.current && strip.current)
      strip.current.scrollTop = strip.current.scrollHeight
    last.current = items.length
  }, [items.length, remove])
  if (!items.length) return null
  return (
    <div
      className="wa-attachments"
      ref={strip}
      data-draft={!!remove}
      role="group"
      aria-label={remove ? "草稿附件" : "消息附件"}
    >
      {items.map((a, i) => {
        const Icon = iconFor(a.type)
        const title = headline(a)
        return (
          <div key={i} className={remove ? "wa-card cs-chip" : "wa-card"}>
            <button
              type="button"
              className="wa-open"
              aria-label={"预览附件 " + title}
              title={title}
              onClick={() => show(a)}
            >
              <span className="wa-symbol" data-type={a.type}>
                <Icon size={19} aria-hidden />
              </span>
              <span className="wa-meta">
                <strong>{title}</strong>
                <span>
                  {a.type} · {a.source}
                </span>
              </span>
            </button>
            {remove && (
              <button
                type="button"
                className="wa-remove"
                aria-label={"移除附件 " + title}
                title="移除附件"
                onClick={() => remove(i)}
              >
                <X size={12} />
              </button>
            )}
          </div>
        )
      })}
      {shown && <Preview item={shown} close={() => show(undefined)} />}
    </div>
  )
}

export function DraftAttachments({ chat, changed }: { chat: Conversation; changed: () => void }) {
  return (
    <Attachments
      items={chat.clips.map(attachment)}
      remove={(index) => {
        chat.clips.splice(index, 1)
        changed()
      }}
    />
  )
}
