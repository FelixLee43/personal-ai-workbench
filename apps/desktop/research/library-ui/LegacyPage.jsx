// For published snapshots that do not carry the independent library.
import { useRef, useState, useLayoutEffect, useEffect } from "react"
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Minus,
  Plus,
  Paperclip,
} from "lucide-react"
import { drag } from "./model.mjs"
export function LegacyPage({ pdf, page, zoom, change, back, request, clip, port }) {
  const [result, set] = useState()
  const [field, edit] = useState(String(page))
  const box = useRef(null)
  useEffect(() => {
    let expired = false
    const timer = setTimeout(() => {
      request({ kind: "paper_page", key: pdf.attachment, page })
        .then((v) => {
          if (!expired) set(v)
        })
        .catch((e) => {
          if (!expired) set({ error: e.message })
        })
    }, 70)
    return () => {
      expired = true
      clearTimeout(timer)
    }
  }, [pdf, page, request])
  useLayoutEffect(() => {
    box.current?.scrollTo(0, 0)
  }, [page])
  const go = (n) => {
    if (Number.isInteger(n) && n >= 1 && n <= pdf.pages) change({ page: n })
  }
  return (
    <section className="wp-pdf">
      <div className="wp-tools">
        <button onClick={back} title="返回题录" aria-label="返回题录">
          <ArrowLeft />
        </button>
        <button
          className="wp-cite"
          title="拖动引用本页"
          onPointerDown={(e) => drag(e, port, clip)}
          onClick={() => port.quote(clip)}
        >
          <GripVertical />
          {clip.title}
        </button>
        <button disabled={page === 1} onClick={() => go(page - 1)} aria-label="上一页">
          <ChevronLeft />
        </button>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            go(Number(field))
            edit(String(page))
          }}
        >
          <input
            aria-label="PDF 页码"
            value={field}
            inputMode="numeric"
            onChange={(e) => edit(e.target.value)}
            onBlur={() => edit(String(page))}
          />
          <span>/ {pdf.pages}</span>
        </form>
        <button disabled={page === pdf.pages} onClick={() => go(page + 1)} aria-label="下一页">
          <ChevronRight />
        </button>
        <button
          disabled={zoom <= 50}
          aria-label="缩小原文"
          onClick={() => change({ zoom: zoom - 25 })}
        >
          <Minus />
        </button>
        <button title="适应宽度" onClick={() => change({ zoom: 100 })}>
          {zoom}%
        </button>
        <button
          disabled={zoom >= 300}
          aria-label="放大原文"
          onClick={() => change({ zoom: zoom + 25 })}
        >
          <Plus />
        </button>
        <button aria-label="引用当前 PDF 页" title="附入本页出处" onClick={() => port.quote(clip)}>
          <Paperclip />
        </button>
      </div>
      <div className="wp-sheet" ref={box}>
        {!result ? (
          <p role="status">正在核对并读取第 {page} 页…</p>
        ) : result.error ? (
          <p role="alert">
            {result.error}
            <br />
            {pdf.source}
          </p>
        ) : (
          <img
            draggable={false}
            alt={pdf.file + " · 第 " + page + " 页"}
            src={result.image}
            style={{ width: zoom + "%" }}
          />
        )}
      </div>
    </section>
  )
}
