import { useRef } from "react"
import { RefreshCw, X } from "lucide-react"
import type { Diagnostic, Origin } from "../reader/contracts"
import type { ResearchData } from "./api"
import "./reader-tools.css"

const location = (at: Origin) =>
  at.path + " · 第 " + at.line + (at.endLine > at.line ? "–" + at.endLine : "") + " 行"

export function ReaderIssues({ items }: { items: Diagnostic[] }) {
  return (
    <ul className="reader-issues">
      {items.map((d, i) => (
        <li key={i}>
          <strong>{d.severity === "error" ? "错误" : "提示"}</strong> {d.message}
          {d.at && <small>{location(d.at)}</small>}
          {d.related?.map((at, j) => (
            <small key={j}>{location(at)}</small>
          ))}
        </li>
      ))}
    </ul>
  )
}

export function ReaderTools({
  data,
  issues,
  refresh,
  disabled,
  busy,
}: {
  data: ResearchData
  issues: Diagnostic[]
  refresh: () => void
  disabled: boolean
  busy: boolean
}) {
  const details = useRef<HTMLDialogElement>(null)
  if (!data.reader) return null
  const errors = issues.some((d) => d.severity === "error")
  const groups = data.nodes.filter((n) => n.reader?.navigation).length
  const edges = data.events.reduce(
    (total, e) => total + e.previous.filter((p) => p.relation === "continues").length,
    0,
  )
  return (
    <>
      <button
        className="reader-summary"
        data-alert={issues.length > 0}
        title="查看本机读取结果"
        aria-label="读取详情"
        onClick={() => details.current?.showModal()}
      >
        {errors ? "仍用上次索引" : data.nodes.length + " 页"}
        {issues.length > 0 ? " · " + issues.length + " 条提示" : ""}
      </button>
      <button
        onClick={refresh}
        disabled={disabled || busy}
        aria-label="刷新索引"
        title="重新读取指南和研究页，保留面板与分栏"
      >
        <RefreshCw size={14} />
        {busy ? "读取中" : "刷新索引"}
      </button>
      <dialog className="reader-details" aria-label="读取结果" ref={details}>
        <header>
          <strong>读取结果</strong>
          <button autoFocus aria-label="关闭读取结果" onClick={() => details.current?.close()}>
            <X size={16} />
          </button>
        </header>
        <p>{errors ? "本次读取未能更新目录，以下仍为上次成功的结果。" : "从本机 Markdown 生成"}</p>
        <p>
          {data.nodes.length} 页 · {data.nodes.length - groups} 项研究 · {groups} 个导航组
        </p>
        <p>
          {data.reader.references.length} 处正文引用 · {data.events.length} 个事件 · {edges} 条承接
        </p>
        <small>{data.reader.root}</small>
        <ReaderIssues items={issues} />
      </dialog>
    </>
  )
}
