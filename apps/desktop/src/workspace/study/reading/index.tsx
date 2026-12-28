import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react"
import { GitFork, ListTree, MessageSquareText, Pencil, Plus, X } from "lucide-react"
import type { Article, ArticlePaneProps, Section } from "../contracts"
import { sectionAt, sectionMarkdown } from "../article"
import { sourceRange } from "../../research/data"
import { MarkdownBody } from "../../files/markdown"
import { buildIndex } from "../../research/data"
import { useObjectControls } from "../../ObjectMenu"
import { Handle } from "../../research/Read"
import { ClipActions, excerpt, Notes, type Draft, type Entry, type ReaderPort } from "./Notes"
import { Editor } from "./Editor"
import { eventOf, passages, type Passage, type Passages, type Note } from "./passages"
import { useNavigation } from "./navigation"
import "./reading.css"

export function ArticlePane(props: ArticlePaneProps) {
  const c = useMemo(() => buildIndex(props.data), [props.data])
  const article = props.reading.book.articles.get(props.view.nodeId)
  if (!article || !c.nodes.has(article.id)) return <p>当前资料集中找不到正文。</p>
  return (
    <Reader
      key={JSON.stringify([props.data.id, props.viewId, article.id])}
      p={{ ...props, c }}
      article={article}
    />
  )
}

function neighbors(p: ReaderPort) {
  const node = p.c.nodes.get(p.view.nodeId)!
  const ids = new Set<string>()
  function add(id?: string | null) {
    if (id && id !== node.id && p.reading.book.articles.has(id)) ids.add(id)
  }
  add(node.parentId)
  node.reader?.groupIds.forEach(add)
  for (const n of p.data.nodes)
    if (
      n.parentId === node.id ||
      (node.parentId && n.parentId === node.parentId) ||
      n.reader?.groupIds.includes(node.id)
    )
      add(n.id)
  node.relatedIds?.forEach(add)
  for (const ref of p.data.reader?.references ?? []) if (ref.toId === node.id) add(ref.fromId)
  return ids
}

function sectionClip(article: Article, section: Section) {
  const text = sectionMarkdown(article, section)
  const line = section.at.line
  const event = eventOf(section)
  return {
    kind: event ? ("event" as const) : ("node" as const),
    title: section.title,
    text,
    sourceId: event ?? article.id,
    questionId: article.id,
    version: article.version,
    projectId: null,
    excerpt: true,
    source: sourceRange({
      path: article.page.path,
      line,
      endLine: line + text.split("\n").length - 1,
    }),
  }
}
function Outline({
  p,
  article,
  current,
  go,
  related,
}: {
  p: ReaderPort
  article: Article
  current?: Section
  go: (line: number) => void
  related: Set<string>
}) {
  const controls = useObjectControls(p)
  const node = p.c.nodes.get(article.id)!
  return (
    <nav className="ar-outline" aria-label="正文目录">
      {controls.menu}
      <div className="ar-heading">
        <strong>正文目录</strong>
        <small>
          {node.reader?.navigation ? "导航与资料" : node.status === "proposal" ? "提议" : node.form}
        </small>
      </div>
      <div className="ar-list">
        {article.sections.map((s) => (
          <button
            key={s.at.line}
            className="ar-toc"
            style={{ paddingInlineStart: 10 + 10 * Math.max(0, s.path.length - 2) }}
            aria-current={s === current ? "location" : undefined}
            title={s.path.join(" › ") + " · L" + s.at.line + " · 拖动引用整节"}
            onPointerDown={(e) => {
              if (e.isPrimary && e.button === 0) p.beginDrag(e, sectionClip(article, s))
            }}
            onClick={() => go(s.at.line)}
          >
            {s.title}
          </button>
        ))}
        {!!related.size && (
          <details open>
            <summary>课题与相关篇目 · {related.size}</summary>
            {[...related].map((id) => {
              const n = p.c.nodes.get(id)!
              return (
                <button
                  key={id}
                  className="ar-toc"
                  data-read={id}
                  {...controls.context(n)}
                  onClick={() => controls.read(id)}
                >
                  {n.reader?.navigation ? "导航 · " : n.status === "proposal" ? "提议 · " : ""}
                  {n.title} ›
                </button>
              )
            })}
          </details>
        )}
      </div>
    </nav>
  )
}

type Tool = { passage: Passage; table?: Passage; entireTable?: boolean; x: number; y: number }
type Hover = { element: HTMLElement; passage: Passage; top: number }

function Reader({ p, article }: { p: ReaderPort; article: Article }) {
  const box = useRef<HTMLDivElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState<Passages>()
  const [notice, say] = useState("")
  const { compact, current, track, go } = useNavigation(p, article, box, say)
  const [left, setLeft] = useState(p.state.outline !== false)
  const [right, setRight] = useState(p.state.notes !== false)
  function remember(el: HTMLDivElement) {
    if (!p.reading.rememberReader || !el.clientHeight || !el.clientWidth) return
    p.saveState({
      articleVersion: article.version,
      articleTop: el.scrollTop,
      outline: left,
      notes: right,
    })
  }
  useLayoutEffect(() => {
    if (box.current) remember(box.current)
  }, [left, right, article.version])
  const [drawer, show] = useState<"left" | "right">()
  const [active, focus] = useState<{ id: string }>()
  const [draft, compose] = useState<Draft>()
  const [relink, retarget] = useState<Note>()
  const [edit, revise] = useState<number>()
  const [tools, pop] = useState<Tool>()
  const [hover, over] = useState<Hover>()
  const [markers, mark] = useState<{ id: string; top: number; count: number }[]>([])
  const { reading } = p
  const related = useMemo(() => neighbors(p), [p.c, reading.book, article.id])
  const entries = useMemo<Entry[]>(
    () =>
      reading.state.annotations
        .flatMap((a) => {
          if (a.target.kind !== "article" || a.target.studyId !== article.id) return []
          const note: Note = { ...a, target: a.target }
          return [{ note, match: index?.article === article ? index.resolve(note) : undefined }]
        })
        .sort(
          (a, b) => (a.match?.line ?? a.note.target.line) - (b.match?.line ?? b.note.target.line),
        ),
    [reading.state.annotations, article, index],
  )

  useLayoutEffect(() => {
    setIndex(passages(page.current!.querySelector(".aw-md")!, article))
    over(undefined)
    pop(undefined)
  }, [article])
  useLayoutEffect(() => {
    const area = page.current!
    function layout() {
      if (!area.clientHeight) return
      const items = new Map<HTMLElement, { id: string; top: number; count: number }>()
      const top = area.getBoundingClientRect().top
      for (const { match, note } of entries) {
        if (!match) continue
        const group = items.get(match.block)
        if (group) group.count++
        else
          items.set(match.block, {
            id: note.id,
            top: match.block.getBoundingClientRect().top - top,
            count: 1,
          })
      }
      mark([...items.values()])
      over(undefined)
    }
    layout()
    const observer = new ResizeObserver(layout)
    observer.observe(area)
    return () => observer.disconnect()
  }, [entries])
  useLayoutEffect(() => {
    if (!tools || !menu.current) return
    const el = menu.current
    const host = el.parentElement!
    el.style.left =
      Math.max(4, Math.min(host.clientWidth - el.offsetWidth - 4, tools.x - 50)) + "px"
    el.style.top =
      Math.max(
        4,
        tools.y + el.offsetHeight + 10 > host.clientHeight
          ? tools.y - el.offsetHeight - 12
          : tools.y + 9,
      ) + "px"
    function close(e: Event) {
      if (!el.contains(e.target as Node)) pop(undefined)
    }
    document.addEventListener("pointerdown", close, true)
    return () => document.removeEventListener("pointerdown", close, true)
  }, [tools])

  const showLeft = compact ? drawer === "left" : left
  const showRight = compact ? drawer === "right" : right
  function reveal(id?: string) {
    setRight(true)
    show("right")
    focus(id ? { id } : undefined)
  }
  function locate(entry: Entry) {
    if (!entry.match) return
    const { block, range } = entry.match
    focus({ id: entry.note.id })
    show(undefined)
    const el = box.current!
    el.scrollTop +=
      range.getBoundingClientRect().top -
      el.getBoundingClientRect().top -
      Math.min(56, el.clientHeight * 0.2)
    const table = block.closest("table")
    if (table)
      table.scrollLeft +=
        range.getBoundingClientRect().left - table.getBoundingClientRect().left - 12
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    track()
  }
  function annotate(passage: Passage, original = relink) {
    pop(undefined)
    over(undefined)
    if (draft) {
      reveal(draft.original?.id)
      say("请先保存或取消正在编辑的批注。")
      return
    }
    say("")
    compose({ passage, original })
    retarget(undefined)
    reveal(original?.id)
  }
  function navigate(line: number) {
    show(undefined)
    go(line)
  }
  function timeline(id?: string) {
    p.open({ kind: "timeline", revealId: id ?? article.id })
    pop(undefined)
  }
  function follow(href: string) {
    // Only destinations already resolved inside this book can be opened.
    // The file reader and shell's filesystem callbacks are never involved.
    const decode = (s: string) => {
      try {
        return decodeURIComponent(s)
      } catch {
        return s
      }
    }
    const ref = p.data.reader?.references.find(
      (r) => r.fromId === article.id && decode(r.href) === decode(href),
    )
    const other = ref?.toId && reading.book.articles.get(ref.toId)
    if (!ref?.destination || !other || other.page.path !== ref.destination.path)
      return say("仅显示出处 · " + decode(href))
    if (other.id === article.id) return navigate(ref.destination.line)
    const eventId =
      ref.destination.line === 1 ? undefined : eventOf(sectionAt(other, ref.destination.line))
    p.open({ kind: "read", nodeId: other.id, ...(eventId && { eventId }) })
  }
  function actionAt(target: EventTarget) {
    if (!(target instanceof Element)) return
    return target.closest<HTMLElement>(".katex, [data-start]") ?? undefined
  }
  function hoverAt(e: MouseEvent) {
    if (e.buttons || tools || draft || !index) return
    const element = actionAt(e.target)
    if (!element || hover?.element === element || !page.current!.contains(element)) return
    const passage = index.whole(element)
    if (passage)
      over({
        element,
        passage,
        top: element.getBoundingClientRect().top - page.current!.getBoundingClientRect().top,
      })
  }
  function selection(context?: MouseEvent) {
    if (!index) return
    const s = window.getSelection()
    const range = s?.rangeCount && !s.isCollapsed ? s.getRangeAt(0) : undefined
    const hit = context && actionAt(context.target)
    const selected =
      range && (!context || s?.containsNode(context.target as Node, true)) && index.capture(range)
    const passage = selected || (hit && index.whole(hit))
    if (!passage) return pop(undefined)
    context?.preventDefault()
    const rect = box.current!.getBoundingClientRect()
    const end = range?.getClientRects()
    const anchor =
      hit ??
      (range?.startContainer instanceof Element
        ? range.startContainer
        : range?.startContainer.parentElement)
    const table = anchor?.closest("table")
    const tablePassage = table ? index.whole(table) : undefined
    pop({
      passage,
      table: tablePassage?.quote === passage.quote ? undefined : tablePassage,
      x: (context?.clientX ?? end?.[end.length - 1]?.left ?? rect.left) - rect.left,
      y: (context?.clientY ?? end?.[end.length - 1]?.bottom ?? rect.top) - rect.top,
    })
    over(undefined)
  }
  const eventId = eventOf(current)
  const hoveredSection =
    hover && hover.element.matches("h1,h2,h3,h4,h5,h6")
      ? article.sections.find((s) => s.at.line === hover.passage.target.line)
      : undefined
  const hasEvents = article.sections.some((s) => s.eventIds.length)
  const node = p.c.nodes.get(article.id)!
  return (
    <div
      className="ar-reader"
      data-compact={compact}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return
        if (tools) pop(undefined)
        else if (!draft) {
          show(undefined)
          retarget(undefined)
          say("")
        }
      }}
    >
      <div className="ar-bar" inert={edit !== undefined}>
        <button
          aria-label="正文目录"
          title="正文目录"
          aria-expanded={showLeft}
          onClick={() => (compact ? show(showLeft ? undefined : "left") : setLeft(!left))}
        >
          <ListTree />
          <span>目录</span>
        </button>
        <select
          aria-label="切换篇目"
          value={article.id}
          title={article.page.path}
          onChange={(e) => p.open({ kind: "read", nodeId: e.target.value })}
        >
          {p.data.nodes
            .filter((n) => reading.book.articles.has(n.id))
            .map((n) => (
              <option key={n.id} value={n.id}>
                {n.reader?.navigation ? "导航 · " : n.status === "proposal" ? "提议 · " : ""}
                {n.title}
              </option>
            ))}
        </select>
        {hasEvents && (
          <button
            title={eventId ? "定位当前小节到脉络" : "查看本篇脉络"}
            aria-label="定位到脉络"
            onClick={() => timeline(eventId)}
          >
            <GitFork />
            <span>脉络</span>
          </button>
        )}
        <button
          title="编辑草稿"
          aria-label="编辑草稿"
          onClick={() => revise(current?.at.line ?? 1)}
        >
          <Pencil />
          <span>编辑</span>
        </button>
        <button
          title="批注目录"
          aria-label="批注目录"
          aria-expanded={showRight}
          onClick={() => (compact ? show(showRight ? undefined : "right") : setRight(!right))}
        >
          <MessageSquareText />
          <span>批注</span>
          {entries.length || ""}
        </button>
      </div>
      {(notice || relink) && (
        <div className="ar-notice" role="status">
          {notice || "重新选文后点「关联此处」，核对摘录并确认。"}
          <button
            aria-label="关闭提示"
            onClick={() => {
              say("")
              retarget(undefined)
            }}
          >
            <X />
          </button>
        </div>
      )}
      <div className="ar-columns" inert={edit !== undefined}>
        {showLeft && (
          <Outline p={p} article={article} current={current} related={related} go={navigate} />
        )}
        <div
          className="ar-middle"
          onPointerDown={() => {
            if (compact) show(undefined)
          }}
        >
          <div
            ref={box}
            className="ar-scroll"
            tabIndex={0}
            aria-label={node.title}
            onScroll={(e) => {
              remember(e.currentTarget)
              track()
              pop(undefined)
              over(undefined)
            }}
            onPointerDown={() => track()}
            onFocus={() => track()}
            onMouseUp={(e) => {
              if (e.button === 0 && e.target instanceof Element && e.target.closest(".aw-md"))
                selection()
            }}
            onKeyUp={(e) => {
              if (e.shiftKey) selection()
            }}
            onContextMenu={(e) => {
              if (!e.shiftKey && actionAt(e.target)) selection(e)
            }}
          >
            <div
              className="ar-page"
              ref={page}
              onPointerDown={(e) => {
                if (
                  !index ||
                  !e.isPrimary ||
                  e.button !== 0 ||
                  e.shiftKey ||
                  e.pointerType === "touch"
                )
                  return
                const heading =
                  e.target instanceof Element
                    ? e.target.closest<HTMLElement>("h1,h2,h3,h4,h5,h6")
                    : null
                if (heading && !(e.target as Element).closest("button,a")) {
                  const section = article.sections.find(
                    (s) => s.at.line === Number(heading.dataset.start),
                  )
                  if (section) {
                    e.preventDefault()
                    p.beginDrag(e, sectionClip(article, section))
                    return
                  }
                }
                const selected = window.getSelection()
                if (!selected?.rangeCount || selected.isCollapsed) return
                const range = selected.getRangeAt(0)
                if (
                  !Array.from(range.getClientRects()).some(
                    (r) =>
                      e.clientX >= r.left &&
                      e.clientX <= r.right &&
                      e.clientY >= r.top &&
                      e.clientY <= r.bottom,
                  )
                )
                  return
                const part = index.capture(range)
                if (part) {
                  e.preventDefault()
                  pop(undefined)
                  p.beginDrag(e, excerpt(p, part))
                }
              }}
              onMouseMove={hoverAt}
              onMouseLeave={() => over(undefined)}
            >
              <MarkdownBody text={article.text} open={follow} />
              {hover && (
                <div className="ar-hover" style={{ top: hover.top }}>
                  <button
                    title="批注此处"
                    aria-label="批注此处"
                    onClick={() => annotate(hover.passage)}
                  >
                    <Plus />
                  </button>
                  <Handle
                    p={p}
                    clip={
                      hoveredSection
                        ? sectionClip(article, hoveredSection)
                        : excerpt(p, hover.passage)
                    }
                    hint={hoveredSection ? "拖动引用整节，包含子节" : undefined}
                  />
                </div>
              )}
              {markers.map((m) => (
                <button
                  key={m.id}
                  className="ar-marker"
                  aria-label={"查看此处批注 · " + m.count}
                  style={{ top: m.top }}
                  onClick={() => reveal(m.id)}
                >
                  {m.count}
                </button>
              ))}
            </div>
          </div>
          {tools && (
            <div
              className="ar-popup ar-actions"
              role="toolbar"
              aria-label="选文操作"
              ref={menu}
              onMouseDown={(e) => e.preventDefault()}
            >
              {tools.entireTable && (
                <small>
                  整表 · L{tools.passage.target.line}–{tools.passage.target.endLine}
                </small>
              )}
              <button className="ar-primary" onClick={() => annotate(tools.passage)}>
                {relink ? "关联此处" : "批注"}
              </button>
              <ClipActions p={p} clip={excerpt(p, tools.passage)} />
              {tools.table && (
                <button
                  onClick={() =>
                    pop({ ...tools, passage: tools.table!, table: undefined, entireTable: true })
                  }
                >
                  选整表
                </button>
              )}
              {tools.passage.target.eventId && (
                <button onClick={() => timeline(tools.passage.target.eventId)}>定位到脉络</button>
              )}
              <button
                onClick={() => {
                  revise(tools.passage.target.line)
                  pop(undefined)
                }}
              >
                编辑
              </button>
              <button aria-label="关闭选文操作" onClick={() => pop(undefined)}>
                <X />
              </button>
            </div>
          )}
        </div>
        <div className="ar-right" hidden={!showRight}>
          <Notes
            p={p}
            entries={entries}
            related={related}
            active={active}
            draft={draft}
            finish={(id) => {
              compose(undefined)
              say("")
              focus(id ? { id } : undefined)
            }}
            locate={locate}
            edit={(note) => annotate(note, note)}
            retarget={(note) => {
              say("")
              retarget(note)
              show(undefined)
            }}
          />
        </div>
      </div>
      {edit !== undefined && (
        <Editor
          article={article}
          line={edit}
          revise={reading.revise}
          close={() => revise(undefined)}
        />
      )}
    </div>
  )
}
