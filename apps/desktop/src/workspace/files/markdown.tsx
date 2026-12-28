import { memo, useLayoutEffect, useRef, useState, type HTMLAttributes } from "react"
import type { ExtraProps } from "react-markdown"
import Markdown, { defaultUrlTransform } from "react-markdown"
import gfm from "remark-gfm"
import math from "remark-math"
import katex from "rehype-katex"
// The desktop's Transcript component already imports the shared KaTeX stylesheet.
import type { Clip, Fields, PanePort } from "../api"
import "./markdown.css"

export type LocalFile = {
  name: string
  text: string
  id: string
  version: string
  origin?: { id: string; path: string }
}
export type Jump = { tab: string; anchor: string }
export function fileLink(raw: string) {
  try {
    const decoded = decodeURIComponent(raw.trim()).replace(/^(?:file:\/\/)?\/(?=[a-z]:[\\/])/i, "")
    if (/^(?:[a-z]{2,}:|\/\/|\\\\)/i.test(decoded)) return
    const match = /^([^#\n]+?\.(?:md|markdown))(?:(?:#(.+))|(?::(\d+)(?::\d+)?))?$/i.exec(decoded)
    if (match)
      return {
        path: match[1],
        name: match[1].split(/[\\/]/).at(-1)!,
        anchor: match[2] ?? (match[3] ? "L" + match[3] : ""),
      }
  } catch {
    /* Invalid escapes are not actionable links. */
  }
}

const markdownTags = [
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "pre",
  "table",
  "tr",
  "li",
  "blockquote",
] as const
// Keep source locations on actual rendered blocks. Fenced code is never a heading.
const mapped = Object.fromEntries(
  markdownTags.map((Tag) => [
    Tag,
    ({ node, ...attrs }: HTMLAttributes<HTMLElement> & ExtraProps) => (
      <Tag data-start={node?.position?.start.line} data-end={node?.position?.end.line} {...attrs} />
    ),
  ]),
)

// Research references are resolved against the catalogue by the host. Never
// turn paths into browser navigation or send a path to an execution handler.
function displayHref(s: string) {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
function localReference(s: string) {
  return (
    fileLink(s) || /^(?:A\d{4,}|(?:file:\/\/\/|\/)?[a-z]:[\\/][^\r\n#]+\.[\w]+(?:#.*)?)$/i.test(s)
  )
}
// Keep link buttons mounted during pane focus and scroll updates.
export function MarkdownBody({
  text,
  open,
  question,
}: {
  text: string
  open?: (ref: string) => void
  question?: string
}) {
  const handler = useRef(open)
  useLayoutEffect(() => {
    handler.current = open
  }, [open])
  return (
    <Rendered text={window.researchDesk?.citations?.(text, question) ?? text} handler={handler} />
  )
}
const Rendered = memo(function Rendered({
  text,
  handler,
}: {
  text: string
  handler: { current?: (ref: string) => void }
}) {
  return (
    <div className="aw-md">
      <Markdown
        skipHtml
        urlTransform={(s, key) =>
          key === "href" && localReference(s) ? s : defaultUrlTransform(s)
        }
        remarkPlugins={[gfm, math]}
        rehypePlugins={[[katex, { trust: false, strict: false, maxSize: 20, maxExpand: 200 }]]}
        components={{
          ...mapped,
          code: ({ children, className }) => {
            const ref = typeof children === "string" ? children : ""
            return ref &&
              !ref.includes("\n") &&
              (fileLink(ref) || (handler.current && localReference(ref))) ? (
              <button className="md-link" onClick={() => handler.current?.(ref)}>
                {ref}
              </button>
            ) : (
              <code className={className}>{children}</code>
            )
          },
          a: ({ href, children }) =>
            href &&
            (fileLink(href) ||
              (handler.current && localReference(href)) ||
              href.startsWith("#")) ? (
              <button
                className="md-link"
                data-paper={/\.pdf(?:#|$)/i.test(href) || undefined}
                title={displayHref(href)}
                onClick={() => handler.current?.(href)}
              >
                {children}
              </button>
            ) : (
              <span title={href}>{children}</span>
            ),
          img: ({ alt }) => <span>〔{alt || "图片"}〕</span>,
          input: ({ checked }) => <span>{checked ? "☑ " : "☐ "}</span>,
        }}
      >
        {text}
      </Markdown>
    </div>
  )
})

function headings(root: HTMLElement) {
  const path: string[] = []
  return Array.from(root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"), (el) => {
    const level = Number(el.tagName[1])
    path.length = level - 1
    path.push(el.innerText.trim())
    return { el, path: path.filter(Boolean), line: Number(el.dataset.start) }
  })
}
const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "-")

export function MarkdownFile({
  p,
  file,
  request,
  save,
  state,
  reopen,
  changed,
}: {
  p: PanePort
  file?: LocalFile
  request?: Jump
  save: (fields: Fields) => void
  state: Fields
  reopen: () => void
  changed?: boolean
}) {
  const area = useRef<HTMLDivElement>(null)
  const stop = useRef(() => {})
  const history = useRef<number[]>([])
  const [target, setTarget] = useState("")
  const [notice, say] = useState("")
  const [choices, choose] = useState<ReturnType<typeof headings>>([])
  const [clip, setClip] = useState<Clip>()
  const [canBack, back] = useState(false)
  const remember = () => {
    const entries = history.current
    entries.push(area.current!.scrollTop)
    if (entries.length > 24) entries.shift()
    back(true)
  }
  function locate(raw: string) {
    const box = area.current
    if (!box || !file) return
    stop.current()
    say("")
    choose([])
    setClip(undefined)
    const q = raw.trim().replace(/^#/, "")
    if (!q) {
      choose(headings(box))
      return
    }
    const range = /^L?(\d+)(?:-L?(\d+))?$/i.exec(q)
    let result: HTMLElement[] = []
    if (range) {
      const a = Number(range[1]),
        b = Number(range[2] ?? range[1])
      if (!a || a > b || b > file.text.split("\n").length) {
        say("行号超出文件范围")
        return
      }
      const hits = [...box.querySelectorAll<HTMLElement>("[data-start]")].filter(
        (el) => Number(el.dataset.end) >= a && Number(el.dataset.start) <= b,
      )
      const set = new Set(hits)
      result = hits.filter(
        (el) =>
          !Array.from(el.querySelectorAll("[data-start]")).some((n) => set.has(n as HTMLElement)),
      )
      if (!result.length) {
        say("此行没有可见正文，请核对原文行号")
        return
      }
      if (Number(result[0].dataset.start) !== a || Number(result.at(-1)!.dataset.end) !== b)
        say("已定位到包含目标行的段落")
    } else {
      const wanted = q.split("#").map(norm)
      const matches = headings(box).filter(
        (h) =>
          wanted.length <= h.path.length &&
          wanted.every((s, i) => s === norm(h.path[h.path.length - wanted.length + i])),
      )
      if (!matches.length) {
        say("找不到该标题，请核对章节")
        return
      }
      if (matches.length > 1) {
        choose(matches)
        say("有多个同名标题，请选择")
        return
      }
      result = [matches[0].el]
    }
    remember()
    for (const el of result) el.classList.add("md-hit")
    const align = () => {
      const a = result[0].getBoundingClientRect(),
        b = result.at(-1)!.getBoundingClientRect()
      const top = box.getBoundingClientRect().top
      const y =
        range && b.bottom - a.top < box.clientHeight * 0.85
          ? (a.top + b.bottom - box.clientHeight) / 2
          : a.top - Math.min(45, box.clientHeight * 0.15)
      if (Math.abs(y - top) > 1) box.scrollTop += y - top
    }
    const observer = new ResizeObserver(align)
    observer.observe(box)
    observer.observe(box.querySelector(".aw-md")!)
    align()
    const timer = setTimeout(() => observer.disconnect(), 2400)
    const clear = setTimeout(() => result.forEach((el) => el.classList.remove("md-hit")), 2700)
    stop.current = () => {
      observer.disconnect()
      clearTimeout(timer)
      clearTimeout(clear)
      result.forEach((el) => el.classList.remove("md-hit"))
    }
  }
  useLayoutEffect(() => {
    if (file && area.current && !changed && typeof state.top === "number")
      area.current.scrollTop = state.top
    return () => stop.current()
  }, [file])
  useLayoutEffect(() => {
    if (file && request?.tab === p.viewId && request.anchor) {
      setTarget(request.anchor)
      locate(request.anchor)
    }
  }, [request, file])
  function select() {
    const s = getSelection()
    if (!file || !s || s.isCollapsed || !s.rangeCount) {
      setClip(undefined)
      return
    }
    const r = s.getRangeAt(0)
    const block = (n: Node) =>
      (n instanceof Element ? n : n.parentElement)?.closest<HTMLElement>("[data-start]")
    const start = block(r.startContainer)
    const end = block(r.endContainer)
    if (
      !start ||
      !end ||
      !area.current?.contains(start) ||
      !area.current.contains(end) ||
      !s.toString().trim()
    ) {
      setClip(undefined)
      return
    }
    const lines =
      "L" +
      start.dataset.start +
      (start.dataset.start !== end.dataset.end ? "-L" + end.dataset.end : "")
    setClip({
      kind: "file",
      sourceId: file.id + "#" + lines,
      projectId: null,
      title: file.name,
      text: s.toString(),
      source:
        (file.origin && file.origin.id !== "local" ? file.origin.path : file.name) +
        "#" +
        lines +
        " · 渲染选段",
      version: file.version,
      excerpt: true,
    })
  }
  if (!file)
    return (
      <div className="md-empty">
        文件只在本次窗口内读取。<button onClick={reopen}>重新选择 Markdown 文件</button>
      </div>
    )
  return (
    <section className="md-reader">
      {changed && (
        <small className="md-version" role="status">
          原文版本已变化，请核对位置。此前摘录保持原样。
        </small>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          locate(target)
        }}
      >
        <button
          type="button"
          disabled={!canBack}
          onClick={() => {
            stop.current()
            area.current!.scrollTop = history.current.pop() ?? 0
            back(!!history.current.length)
            say("")
            choose([])
          }}
        >
          返回
        </button>
        {file.origin && (
          <button type="button" title={file.origin.path} onClick={reopen}>
            刷新
          </button>
        )}
        <input
          aria-label="标题或行号"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          placeholder="标题或 L20-L25"
        />
        <button>定位</button>
        <button
          type="button"
          onClick={() => {
            choose(headings(area.current!))
            say("")
          }}
        >
          大纲
        </button>
      </form>
      {notice && <small role="status">{notice}</small>}
      {!!choices.length && (
        <div className="md-toc">
          {choices.map((h) => (
            <button
              key={h.line}
              onClick={() => {
                setTarget("L" + h.line)
                locate("L" + h.line)
              }}
            >
              {h.path.join(" › ")} · L{h.line}
            </button>
          ))}
        </div>
      )}
      <div
        className="md-scroll"
        ref={area}
        tabIndex={0}
        onScroll={(e) => save({ top: e.currentTarget.scrollTop })}
        onWheel={() => stop.current()}
        onPointerDown={() => stop.current()}
        onTouchStart={() => stop.current()}
        onKeyDown={() => stop.current()}
        onMouseUp={select}
        onKeyUp={select}
      >
        <MarkdownBody
          text={file.text}
          open={(ref) => {
            if (ref.startsWith("#")) {
              let id = ref.slice(1)
              try {
                id = decodeURIComponent(id)
              } catch {}
              setTarget(id)
              locate(id)
            } else p.openMarkdown?.(ref)
          }}
        />
      </div>
      {clip && (
        <div className="md-tools">
          <small>{clip.source}</small>
          <button onClick={() => p.place(clip)}>放入画布</button>
          <button onClick={() => p.quote(clip)}>引用选段</button>
        </div>
      )}
    </section>
  )
}
