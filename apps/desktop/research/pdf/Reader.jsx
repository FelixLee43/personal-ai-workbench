import "./reader.css"
import { useMemo, useRef, useState, useLayoutEffect, useEffect, useCallback } from "react"
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  GripVertical,
  Highlighter,
  Languages,
  MessageSquareText,
  Minus,
  Paperclip,
  Plus,
  Scan,
  Search,
  X,
} from "lucide-react"
import { Page, useDocument } from "./Document"
import {
  clamp,
  clipFrom,
  orderedDrag,
  pageFraction,
  pickSelection,
  points,
  segments,
} from "./geometry.mjs"
import { Outline, Notes, Editor, Tool, colors } from "./sidebars"
import { useViewport } from "./useViewport"

import { Translation } from "../ReferenceTools"
export function PdfReader(props) {
  return <Mounted key={props.file.id} {...props} />
}

function Mounted(props) {
  const { file, request, back } = props
  const view = useDocument(file, request, props.page)
  if (!view?.doc)
    return (
      <section className="pr-reader">
        <div className="pr-bar">
          <Tool label="返回题录" onClick={back}>
            <ArrowLeft />
            题录
          </Tool>
        </div>
        <p className="pr-loading" role={view?.error ? "alert" : "status"}>
          {view?.error || "正在读取原文…"}
        </p>
      </section>
    )
  return <Reader {...props} {...view} />
}

function Pg({ page, last, jump }) {
  const [text, edit] = useState(String(page))
  useEffect(() => edit(String(page)), [page])
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const n = Number(text)
        if (Number.isInteger(n) && n > 0 && n <= last) jump(n)
        else edit(String(page))
      }}
    >
      <input
        aria-label="PDF 页码"
        inputMode="numeric"
        value={text}
        onChange={(e) => edit(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => edit(String(page))}
      />
      <small>/ {last}</small>
    </form>
  )
}

function Reader({
  file,
  request,
  port,
  doc,
  estimated,
  labels,
  page: current,
  anchor,
  zoom: magnification,
  change,
  clip,
  clipAt: sourceAt,
  back,
  onAnnotations,
}) {
  const page = clamp(Number(current) || 1, 1, doc.numPages)
  const zoom = clamp(Number(magnification) || 100, 50, 300)
  const root = useRef(null),
    box = useRef(null),
    serial = useRef(0)
  const callback = useRef(onAnnotations)
  callback.current = onAnnotations
  const [left, toc] = useState(false),
    [right, notes] = useState(false)
  const [openSearch, find] = useState(false),
    [query, search] = useState("")
  const [store, load] = useState(null)
  const [draft, compose] = useState(null)
  const [notice, say] = useState("")
  const [edited, changedElsewhere] = useState(false)
  const [busy, saving] = useState(false)
  const [active, focus] = useState(null)
  const [area, frame] = useState(false)
  const [translation, translate] = useState("")
  const [drawing, paint] = useState(null)
  const drawingRef = useRef(null)
  const [selection, select] = useState(null)
  const { layout, visible, ready, registered, go, measure, register, interval, updateView } =
    useViewport(box, doc, estimated, page, zoom, change)
  const initialAnchor = useRef(anchor)
  useLayoutEffect(() => {
    const rect = initialAnchor.current
    if (ready && box.current?.clientHeight && rect?.length === 4 && rect.every(Number.isFinite)) {
      initialAnchor.current = null
      go(page, rect)
      change({ anchor: null })
    }
  }, [ready, page, layout])
  const clipAt = (n) =>
    sourceAt?.(n) ?? {
      ...clip,
      sourceId: "paper:" + file.id + "@" + n,
      source: "PDF 第 " + n + " 页",
      text: clip.text.replace(/#page=\d+/, "#page=" + n),
    }
  const notify = useCallback((data) => {
    load(data)
    callback.current?.(data.items)
  }, [])
  const refresh = useCallback(async () => {
    const sequence = ++serial.current
    try {
      const reply = await request({ kind: "library_annotations", key: file.id })
      if (sequence === serial.current) notify(reply)
    } catch (e) {
      if (sequence === serial.current) say("批注读取失败 · " + e.message)
    }
  }, [file.id, request, notify])
  useEffect(() => {
    const event = (e) => {
      if (e.detail?.key === file.id) void refresh()
    }
    window.addEventListener("wb:annotations", event)
    void refresh()
    return () => {
      serial.current++
      window.removeEventListener("wb:annotations", event)
    }
  }, [refresh, file.id])
  const items = useMemo(
    () =>
      [...(store?.items ?? [])].sort(
        (a, b) => a.page - b.page || (b.rects[0]?.[3] ?? 0) - (a.rects[0]?.[3] ?? 0),
      ),
    [store],
  )
  const marks = useMemo(() => {
    const byPage = new Map()
    for (const item of items)
      for (const s of segments(item)) {
        if (!s.rects?.length) continue
        if (!byPage.has(s.page)) byPage.set(s.page, [])
        byPage.get(s.page).push({ item, rects: s.rects })
      }
    return byPage
  }, [items])
  function compact() {
    return root.current?.clientWidth < 800
  }
  function openNotes(v) {
    notes(v)
    if (v && compact()) toc(false)
  }
  function jump(n, rect) {
    if (!Number.isInteger(n) || n < 1 || n > doc.numPages) return
    select(null)
    go(n, rect)
    if (compact()) {
      toc(false)
      notes(false)
    }
  }
  function showNote(item) {
    focus(item.id)
    openNotes(true)
  }
  function toNote(item) {
    focus(item.id)
    jump(item.page, item.rects?.[0])
  }
  function edit(item) {
    changedElsewhere(false)
    compose({ item, revision: store?.revision, exists: items.some((a) => a.id === item.id) })
    select(null)
    if (compact()) notes(false)
  }
  async function update(item, op = "save", asNew = false) {
    if (busy || !store) return
    saving(true)
    say("")
    const revision = asNew ? store.revision : (draft?.revision ?? store.revision)
    if (asNew) item = { ...item, id: crypto.randomUUID() }
    const sequence = ++serial.current
    try {
      const data = await request({ kind: "library_annotate", key: file.id, revision, op, item })
      if (sequence === serial.current) notify(data)
      else await refresh()
      compose(null)
      select(null)
      window.getSelection()?.removeAllRanges()
      focus(op === "save" ? item.id : null)
    } catch (e) {
      say("批注未保存 · " + e.message)
      if (draft) changedElsewhere(true)
      await refresh()
    } finally {
      saving(false)
    }
  }
  function fresh(hit) {
    return {
      type: hit.type,
      page: hit.page,
      rects: hit.rects,
      text: hit.text,
      segments: hit.segments,
      pageLabel: labels[hit.page - 1] || String(hit.page),
      comment: "",
      color: colors[0],
      fileId: file.id,
      id: crypto.randomUUID(),
    }
  }
  function drag(e, c) {
    if (!e.isPrimary || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    port.beginDrag(e, c)
  }
  function selectText() {
    interval.current = null
    if (draft || area) return
    const hit = pickSelection(box.current, registered.current)
    if (!hit) return
    select(hit)
  }
  function down(e) {
    if (!e.isPrimary || e.button !== 0 || draft || !(e.target instanceof Element)) return
    const source = e.target.closest(".pr-page")
    if (!source) return
    const n = Number(source.dataset.page)
    if (area) {
      const layer = registered.current.get(n)
      if (!layer) return
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      const bounds = source.getBoundingClientRect()
      drawingRef.current = {
        page: n,
        bounds,
        viewport: layer.viewport,
        start: { x: e.clientX, y: e.clientY },
      }
      select(null)
      return
    }
    if (e.target.closest("button")) return
    const layer = registered.current.get(n)
    const b = source.getBoundingClientRect()
    function contains(item) {
      if (!layer) return false
      const x = (e.clientX - b.left) / b.width,
        y = (e.clientY - b.top) / b.height
      return segments(item).some(
        (s) =>
          s.page === n &&
          s.rects.some((r) => {
            const [l, t, right, btm] = pageFraction(layer.viewport, r)
            return x >= l && x <= right && y >= t && y <= btm
          }),
      )
    }
    if (selection && contains(selection)) {
      drag(e, clipFrom(selection, clipAt))
      return
    }
    select(null)
    interval.current = n
    const note = marks.get(n)?.find((r) => contains(r.item))
    if (note) focus(note.item.id)
  }
  function drawRect(e) {
    const d = drawingRef.current
    if (!d) return
    const b = d.bounds
    const r = orderedDrag(d.start, {
      x: clamp(e.clientX, b.left, b.right),
      y: clamp(e.clientY, b.top, b.bottom),
    })
    const outer = box.current.getBoundingClientRect()
    return {
      rect: r,
      style: {
        left: r.left - outer.left + box.current.scrollLeft,
        top: r.top - outer.top + box.current.scrollTop,
        width: r.right - r.left,
        height: r.bottom - r.top,
      },
    }
  }
  function cancelRect() {
    drawingRef.current = null
    paint(null)
    interval.current = null
  }
  function finish(e) {
    const d = drawingRef.current
    interval.current = null
    if (!d) return
    const r = drawRect(e)
    cancelRect()
    if (!r || r.style.width < 4 || r.style.height < 4) return
    const rects = [points(d.viewport, d.bounds, r.rect)]
    select({ page: d.page, type: "area", text: "", rects })
    frame(false)
  }
  useEffect(() => {
    const clear = () => {
      interval.current = null
    }
    window.addEventListener("pointerup", clear)
    return () => window.removeEventListener("pointerup", clear)
  }, [interval])
  const selectedClip = selection && clipFrom(selection, clipAt)
  const sheet = []
  if (ready)
    for (let n = visible.first; n <= visible.last; n++) {
      sheet.push(
        <Page
          key={n}
          doc={doc}
          number={n}
          width={layout.width}
          top={layout.top[n]}
          height={layout.top[n + 1] - layout.top[n] - 14}
          measure={measure}
          register={register}
          areaPreview={
            selection?.type === "area" && selection.page === n ? selection.rects[0] : null
          }
          dragArea={(e) => drag(e, selectedClip)}
          records={marks.get(n) ?? []}
          query={query}
          focus={active}
          inspect={showNote}
        />,
      )
    }
  const label = labels[page - 1]
  function escape(e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && !draft) {
      e.preventDefault()
      find(true)
      root.current.querySelector(".pr-search input")?.focus()
      return
    }
    if (e.key !== "Escape") return
    e.stopPropagation()
    cancelRect()
    if (draft) compose(null)
    else if (selection || area) {
      select(null)
      frame(false)
      window.getSelection()?.removeAllRanges()
    } else if (openSearch) {
      find(false)
      search("")
    } else {
      toc(false)
      notes(false)
    }
  }
  return (
    <section className="pr-reader" ref={root} onKeyDown={escape} data-zoom={zoom} data-page={page}>
      {translation && <Translation text={translation} close={() => translate("")} />}
      <div className="pr-bar">
        <Tool label="返回题录" onClick={back}>
          <ArrowLeft />
        </Tool>
        <Tool
          label="文献目录"
          aria-pressed={left}
          onClick={() => {
            if (compact()) notes(false)
            toc(!left)
          }}
        >
          <BookOpen />
        </Tool>
        <button
          className="wp-cite pr-cite"
          title={"拖动引用本页 · " + clip.title}
          onPointerDown={(e) => drag(e, clipAt(page))}
          onClick={() => port.quote(clipAt(page))}
        >
          <GripVertical />
          <span>{clip.title}</span>
        </button>
        <div className="pr-paging">
          <Tool disabled={page === 1} label="上一页" onClick={() => jump(page - 1)}>
            <ChevronLeft />
          </Tool>
          <Pg {...{ page, jump }} last={doc.numPages} />
          {label && label !== String(page) && <small>原页 {label}</small>}
          <Tool disabled={page === doc.numPages} label="下一页" onClick={() => jump(page + 1)}>
            <ChevronRight />
          </Tool>
        </div>
        <div className="pr-zoom">
          <Tool disabled={zoom <= 50} label="缩小原文" onClick={() => change({ zoom: zoom - 25 })}>
            <Minus />
          </Tool>
          <Tool label="适应宽度" onClick={() => change({ zoom: 100 })}>
            {zoom}%
          </Tool>
          <Tool disabled={zoom >= 300} label="放大原文" onClick={() => change({ zoom: zoom + 25 })}>
            <Plus />
          </Tool>
        </div>
        <div className="pr-options">
          <Tool
            label="搜索原文"
            aria-pressed={openSearch}
            onClick={() => {
              find(!openSearch)
              search("")
            }}
          >
            <Search />
          </Tool>
          <Tool
            label="框选区域"
            aria-pressed={area}
            onClick={() => {
              window.getSelection()?.removeAllRanges()
              select(null)
              frame(!area)
            }}
          >
            <Scan />
          </Tool>
          <Tool label="批注目录" aria-pressed={right} onClick={() => openNotes(!right)}>
            <MessageSquareText />
            {items.length || null}
          </Tool>
          <Tool label="引用当前 PDF 页" onClick={() => port.quote(clipAt(page))}>
            <Paperclip />
          </Tool>
        </div>
      </div>
      {openSearch && (
        <SearchBar
          {...{ doc, page, jump, search }}
          close={() => {
            search("")
            find(false)
          }}
        />
      )}
      {notice && (
        <div className="pr-notice" role="alert">
          {notice}
          <Tool label="关闭提示" onClick={() => say("")}>
            <X />
          </Tool>
        </div>
      )}
      <div className="pr-body">
        {left && <Outline {...{ doc, labels, page, jump }} close={() => toc(false)} />}
        <div className="pr-middle">
          <div
            className="wp-sheet pr-sheet"
            tabIndex={0}
            ref={box}
            aria-label="PDF 连续阅读"
            data-area={area}
            onScroll={updateView}
            onMouseUp={(e) => {
              if (e.button === 0 && !e.target.closest("button")) selectText()
            }}
            onKeyUp={(e) => {
              if (e.shiftKey) selectText()
            }}
            onPointerDown={down}
            onPointerMove={(e) => {
              const r = drawRect(e)
              if (r) paint(r.style)
            }}
            onPointerUp={finish}
            onPointerCancel={cancelRect}
            onDragStart={(e) => e.preventDefault()}
          >
            <div className="pr-columns" style={{ height: layout.height, width: layout.width }}>
              {sheet}
            </div>
            {drawing && <div className="pr-drawing" style={drawing} />}
          </div>
          {selection && !draft && (
            <section
              className="pr-palette"
              aria-label="PDF 选段操作"
              role="toolbar"
              onMouseDown={(e) => e.preventDefault()}
            >
              <Tool
                label="拖动选段"
                onPointerDown={(e) => drag(e, selectedClip)}
                onClick={() => port.place(selectedClip)}
              >
                <GripVertical />
              </Tool>
              <Tool
                label={selection.type === "area" ? "标记区域" : "高亮"}
                disabled={!store || busy}
                onClick={() => update(fresh(selection))}
              >
                <Highlighter />
              </Tool>
              <Tool
                label="添加批注"
                disabled={!store || busy}
                onClick={() => edit(fresh(selection))}
              >
                <MessageSquareText />
                <span>批注</span>
              </Tool>
              <Tool label="附到草稿" onClick={() => port.quote(selectedClip)}>
                <Paperclip />
              </Tool>
              {selection.text && (
                <Tool label="翻译选段" onClick={() => translate(selection.text)}>
                  <Languages />
                </Tool>
              )}
              {selection.text && (
                <Tool
                  label="复制选段"
                  onClick={() =>
                    navigator.clipboard
                      .writeText(selection.text)
                      .catch(() => say("请使用 Ctrl+C 复制选中文字"))
                  }
                >
                  <Clipboard />
                </Tool>
              )}
              <Tool
                label="取消选段"
                onClick={() => {
                  select(null)
                  window.getSelection()?.removeAllRanges()
                }}
              >
                <X />
              </Tool>
            </section>
          )}
          {draft && (
            <Editor
              key={draft.item.id}
              {...draft}
              busy={busy}
              cancel={() => compose(null)}
              stale={edited && draft.revision !== store?.revision}
              onSave={(item, asNew) => update(item, "save", asNew)}
              remove={() => update(draft.item, "delete")}
            />
          )}
        </div>
        {right && (
          <Notes
            {...{ items, active, port, clipAt, edit }}
            onDrag={drag}
            close={() => notes(false)}
            goto={toNote}
          />
        )}
      </div>
    </section>
  )
}

function SearchBar({ doc, page, jump, search, close }) {
  const [value, set] = useState("")
  const [matches, show] = useState([])
  const [busy, working] = useState(false)
  const [skipped, skip] = useState(0)
  useEffect(() => {
    let stopped = false
    const q = value.trim().toLowerCase()
    show([])
    working(!!q)
    search(q)
    skip(0)
    if (!q) return
    const timer = setTimeout(async () => {
      const found = []
      try {
        for (let i = 1; i <= doc.numPages && !stopped; i++) {
          try {
            const p = await doc.getPage(i)
            const content = await p.getTextContent()
            if (
              content.items
                .map((x) => x.str ?? "")
                .join("")
                .toLowerCase()
                .includes(q)
            )
              found.push(i)
          } catch {
            if (!stopped) skip((n) => n + 1)
          }
          if (!stopped && (i % 12 === 0 || i === doc.numPages)) show([...found])
        }
      } finally {
        if (!stopped) working(false)
      }
    }, 300)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [doc, value])
  function next() {
    if (matches.length) jump(matches.find((n) => n > page) ?? matches[0])
  }
  return (
    <div className="pr-bar pr-search">
      <input
        type="search"
        autoFocus
        aria-label="查找 PDF 文字"
        value={value}
        onChange={(e) => set(e.target.value)}
        placeholder="搜索原文"
        onKeyDown={(e) => {
          if (e.key === "Enter") next()
        }}
      />
      <small>
        {busy ? "检索中 · " : ""}
        {matches.length} 页{skipped ? " · " + skipped + " 页读取失败" : ""}
      </small>
      <Tool
        label="上一匹配页"
        disabled={!matches.length}
        onClick={() => jump(matches.findLast((n) => n < page) ?? matches.at(-1))}
      >
        <ChevronLeft />
      </Tool>
      <Tool label="下一匹配页" disabled={!matches.length} onClick={next}>
        <ChevronRight />
      </Tool>
      <Tool label="关闭原文检索" onClick={close}>
        <X />
      </Tool>
    </div>
  )
}
