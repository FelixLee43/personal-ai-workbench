import { useMemo } from "react"
import { BookOpen, Focus, LocateFixed, Maximize2, Minimize2, X } from "lucide-react"
import { MarkdownBody } from "../../files/markdown"
import { Handle, type Port } from "../../research/Read"
import { sectionForEvent, sectionMarkdown } from "../article"
import type { TimelinePaneProps } from "../contracts"
import { studyTitle, type Step, type Timeline } from "./graph"

type Props = {
  p: Port & TimelinePaneProps
  m: Timeline
  step: Step
  focus?: () => void
  locate: () => void
  close: () => void
  inspect: (s: Step) => void
  showReferences: boolean
  full: boolean
  expand: () => void
}

export function Preview({
  p,
  m,
  step,
  focus,
  locate,
  close,
  inspect,
  showReferences,
  full,
  expand,
}: Props) {
  const { study, event, prev, next } = step
  const article = p.reading.book.articles.get(study.id)
  const section = article && sectionForEvent(article, event.id)
  const markdown = useMemo(
    () => (article && section ? sectionMarkdown(article, section) : undefined),
    [article, section],
  )
  const citations = new Set(
    m.references.flatMap(({ from, to }) => (to === step ? [from] : from === step ? [to] : [])),
  )
  function links(label: string, list: Step[]) {
    return list.length ? (
      <div className="st-neighbors">
        <span>{label}</span>
        <div>
          {list.map((s) => (
            <button key={s.event.id} onClick={() => inspect(s)} title={s.study.title}>
              {s.study !== study && studyTitle(s.study) + " · "}
              {s.event.title}
            </button>
          ))}
        </div>
      </div>
    ) : null
  }
  return (
    <div
      className="st-preview"
      role="region"
      aria-label="原文预览"
      data-preview={event.id}
      data-full={full}
    >
      <div className="st-bar">
        <Handle p={p} clip={m.c.eventClip(event)} />
        <button
          className="st-open"
          onClick={() => p.open({ kind: "read", nodeId: study.id, eventId: event.id })}
        >
          <BookOpen />
          打开正文
        </button>
        {focus && (
          <button onClick={focus}>
            <Focus />
            聚焦这组
          </button>
        )}
        <button className="st-push" aria-label="定位选中事件" title="定位选中事件" onClick={locate}>
          <LocateFixed />
        </button>
        <button
          aria-label={full ? "恢复并排" : "放大预览"}
          title={full ? "恢复并排" : "放大预览"}
          onClick={expand}
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button aria-label="关闭预览" title="关闭预览" onClick={close}>
          <X />
        </button>
      </div>
      <div className="st-text" key={event.id}>
        <div className="st-source" title={event.source}>
          {study.status === "proposal" && "提议 · "}
          {study.title}
          {section && (
            <span>
              {" "}
              · L{section.at.line}–{section.lastLine}
            </span>
          )}
        </div>
        <div className="st-related">
          {links("前序", prev)}
          {links("后续", next)}
          {showReferences && links("旁证", [...citations])}
          {showReferences &&
            event.reader?.missingReferences?.map((id) => <div key={id}>旁证未收录 · {id}</div>)}
        </div>
        {markdown !== undefined ? (
          <MarkdownBody text={markdown} />
        ) : (
          <>
            <strong>{event.title}</strong>
            <p>{event.detail}</p>
            <small>没有明确对应的小节，以上为事件说明。</small>
          </>
        )}
      </div>
    </div>
  )
}
