import { useRef, useState, type ReactNode } from "react"
import { Check, Copy, Ellipsis, Forward, Quote } from "lucide-react"
import type { ChatPaneProps, Clip } from "../api"
import "./conversation.css"
import { unpackQuestion, type QuestionText } from "./controller"
import { Attachments } from "./Attachments"

export type Activity = {
  id: string
  label: string
  state: "working" | "failed" | "done"
  detail?: string
  output?: string
  exit?: number
  duration?: number
}

export function Question(message: QuestionText) {
  const { text, attachments } = unpackQuestion(message)
  const i = text.lastIndexOf("\n\n【共享面板摘录】\n")
  return (
    <>
      {attachments.length > 0 && <Attachments items={attachments} />}
      {text && (
        <div className="cs-input">
          {i < 0 ? text : text.slice(0, i)}
          {i >= 0 && (
            <details>
              <summary>随附面板变化</summary>
              {text.slice(i + 2)}
            </details>
          )}
        </div>
      )}
    </>
  )
}

export function ActivityLog({ items = [], live }: { items?: Activity[]; live?: boolean }) {
  if (!items.length) return null
  const failed = items.filter((i) => i.state === "failed").length
  const unavailable = items.some((i) =>
    /app runtime provisioning service is unavailable/i.test(i.output ?? ""),
  )
  return (
    <details className="cs-ops">
      <summary>
        执行记录 · {items.length}
        {failed > 0 && (
          <span>
            {" "}
            · {failed} 项失败{unavailable && "，命令运行环境未就绪"}
          </span>
        )}
        {live && <small> · {items.at(-1)?.label}</small>}
      </summary>
      {items.map((item, i) => {
        const label = (
          <>
            {item.label} ·{" "}
            {item.state === "working"
              ? live
                ? "进行中"
                : "结果未确认"
              : item.state === "failed"
                ? "失败"
                : "完成"}
            {item.exit != null && " · 退出码 " + item.exit}
            {item.duration != null && " · " + item.duration + " ms"}
          </>
        )
        return item.detail || item.output ? (
          <details key={item.id ?? i}>
            <summary data-state={item.state}>{label}</summary>
            {item.detail && <pre>{item.detail}</pre>}
            {item.output && <pre>{item.output}</pre>}
          </details>
        ) : (
          <div key={item.id ?? i} data-state={item.state}>
            {label}
          </div>
        )
      })}
    </details>
  )
}

function selected(box: HTMLElement | null) {
  const s = window.getSelection()
  if (
    !box ||
    !s ||
    s.isCollapsed ||
    !s.rangeCount ||
    !box.contains(s.anchorNode) ||
    !box.contains(s.focusNode) ||
    !s.toString().trim()
  )
    return
  return s
}

type ReplyProps = {
  clip: Clip
  beginDrag: ChatPaneProps["beginDrag"]
  children: ReactNode
  time?: number
  running?: boolean
  forward?: (clip: Clip) => void
  appoint?: (text: string) => void
  quote?: (clip: Clip) => void
}
export function Reply({
  clip,
  beginDrag,
  children,
  time,
  running,
  forward,
  appoint,
  quote,
}: ReplyProps) {
  const box = useRef<HTMLDivElement>(null)
  const [more, menu] = useState("")
  const [copy, status] = useState("")
  function part(): Clip {
    const text = selected(box.current)?.toString()
    return text ? { ...clip, text, excerpt: true } : clip
  }
  async function copyText() {
    try {
      await navigator.clipboard.writeText(part().text)
      status("已复制")
    } catch {
      status("请选中文字后按 Ctrl+C")
    }
    setTimeout(() => status(""), 1800)
  }
  return (
    <>
      <div
        className="cs-reply"
        ref={box}
        onDragStart={(e) => {
          if (selected(box.current)) e.preventDefault()
        }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0 || e.shiftKey || e.pointerType === "touch") return
          const selection = selected(box.current)
          if (
            !selection ||
            !Array.from(selection.getRangeAt(0).getClientRects()).some(
              (r) =>
                e.clientX >= r.left &&
                e.clientX <= r.right &&
                e.clientY >= r.top &&
                e.clientY <= r.bottom,
            )
          )
            return
          e.preventDefault()
          beginDrag(e, { ...clip, text: selection.toString(), excerpt: true })
        }}
      >
        {children}
      </div>
      {!running && (
        <div
          className="cs-actions"
          onMouseDown={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (e.key === "Escape") menu("")
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) menu("")
          }}
        >
          <button aria-label="复制" title="复制选段或回复" onClick={() => void copyText()}>
            {copy === "已复制" ? <Check /> : <Copy />}
          </button>
          {forward && (
            <button aria-label="转入对方草稿" title="转入对方草稿" onClick={() => forward(part())}>
              <Forward />
            </button>
          )}
          {quote && (
            <button aria-label="引用回复" title="引用到草稿" onClick={() => quote(part())}>
              <Quote />
            </button>
          )}
          {appoint && (
            <button
              aria-expanded={!!more}
              aria-label="更多操作"
              title="更多操作"
              onClick={(e) => {
                const text = part().text
                e.currentTarget.focus({ preventScroll: true })
                menu(more ? "" : text)
              }}
            >
              <Ellipsis />
            </button>
          )}
          {more && appoint && (
            <button
              className="cs-extra"
              onClick={() => {
                menu("")
                appoint(more)
              }}
            >
              新设负责人
            </button>
          )}
          {copy ? (
            <span role="status">{copy}</span>
          ) : time ? (
            <time title={new Date(time).toLocaleString()}>
              {new Date(time).toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
              })}
            </time>
          ) : null}
        </div>
      )}
    </>
  )
}
