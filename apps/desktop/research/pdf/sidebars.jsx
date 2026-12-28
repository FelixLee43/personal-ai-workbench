import { useEffect, useState, useRef } from "react"
import {
  Check,
  ChevronRight,
  GripVertical,
  Pencil,
  Trash2,
  X,
  MessageSquareText,
  BookOpen,
  Paperclip,
} from "lucide-react"
import { resolvePage } from "./Document"
import { clipFrom } from "./geometry.mjs"

export function Tool({ label, children, ...rest }) {
  return (
    <button type="button" aria-label={label} title={label} {...rest}>
      {children}
    </button>
  )
}
function OutlineRow({ entry, doc, jump, depth }) {
  const [open, set] = useState(depth === 0)
  const [error, fail] = useState(false)
  async function go() {
    try {
      const page = await resolvePage(doc, entry.dest)
      if (page) return jump(page)
    } catch {}
    if (entry.items.length) set((v) => !v)
    else fail(true)
  }
  return (
    <li>
      <div className="pr-outline-row" style={{ paddingLeft: Math.min(depth * 11, 64) }}>
        {entry.items.length ? (
          <Tool
            label={open ? "收起子目录" : "展开子目录"}
            aria-expanded={open}
            onClick={() => set((v) => !v)}
          >
            <ChevronRight style={{ transform: open ? "rotate(90deg)" : "" }} />
          </Tool>
        ) : (
          <span />
        )}
        <button type="button" title={entry.title} onClick={go}>
          {entry.title}
          {error ? " · 无法定位" : ""}
        </button>
      </div>
      {open && !!entry.items.length && (
        <ul>
          {entry.items.map((e, i) => (
            <OutlineRow key={i} entry={e} doc={doc} jump={jump} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  )
}

export function Outline({ doc, labels, jump, page, close }) {
  const [items, set] = useState(null)
  const list = useRef(null)
  useEffect(() => {
    let disposed = false
    doc
      .getOutline()
      .then((result) => {
        if (!disposed) set(result ?? [])
      })
      .catch(() => {
        if (!disposed) set([])
      })
    return () => {
      disposed = true
    }
  }, [doc])
  useEffect(() => {
    const el = list.current
    const active = el?.querySelector('[aria-current="page"]')
    if (active) el.scrollTop = active.offsetTop - el.clientHeight * 0.4
  }, [items, page])
  return (
    <aside className="pr-side pr-outline" aria-label="文献大纲">
      <header>
        <BookOpen />
        目录
        <Tool label="收起文献目录" onClick={close}>
          <X />
        </Tool>
      </header>
      <div ref={list} className="pr-index">
        {items === null ? (
          <p>正在读取目录…</p>
        ) : items.length ? (
          <ul>
            {items.map((entry, i) => (
              <OutlineRow key={i} entry={entry} doc={doc} jump={jump} depth={0} />
            ))}
          </ul>
        ) : (
          <>
            <p>原件未设书签，按页查阅。</p>
            <div className="pr-pages">
              {Array.from({ length: doc.numPages }, (_, i) => (
                <button
                  type="button"
                  key={i}
                  aria-current={page === i + 1 ? "page" : undefined}
                  onClick={() => jump(i + 1)}
                  title={"PDF 第 " + (i + 1) + " 页"}
                >
                  {labels[i] || i + 1}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </aside>
  )
}
export function Notes({ items, active, close, goto, port, clipAt, onDrag, edit }) {
  const list = useRef(null)
  useEffect(() => {
    const el = list.current,
      current = el?.querySelector('[aria-current="true"]')
    if (current) el.scrollTop = current.offsetTop - el.clientHeight * 0.1
  }, [active])
  return (
    <aside className="pr-side pr-notes" aria-label="文献批注">
      <header>
        <MessageSquareText />
        批注 · {items.length}
        <Tool label="收起文献批注" onClick={close}>
          <X />
        </Tool>
      </header>
      <div ref={list} className="pr-index">
        {!items.length ? (
          <p>暂无批注</p>
        ) : (
          items.map((item) => {
            const label =
              item.pageLabel && String(item.pageLabel) !== String(item.page)
                ? " · 原页 " + item.pageLabel
                : ""
            const clip = clipFrom(item, clipAt)
            return (
              <article
                key={item.id}
                aria-current={item.id === active}
                style={{ "--mark": item.color }}
              >
                <button type="button" className="pr-note-main" onClick={() => goto(item)}>
                  <small>
                    第 {item.page} 页{label}
                  </small>
                  <span>
                    {item.text ||
                      (item.type === "area" || item.type === "image" ? "框选区域" : "页内批注")}
                  </span>
                  {item.comment && <strong>{item.comment}</strong>}
                </button>
                <div className="pr-note-tools">
                  <Tool
                    label="拖动批注"
                    onPointerDown={(e) => onDrag(e, clip)}
                    onClick={() => port.place(clip)}
                  >
                    <GripVertical />
                  </Tool>
                  <Tool label="引用批注" onClick={() => port.quote(clip)}>
                    <Paperclip />
                  </Tool>
                  <Tool label="编辑批注" onClick={() => edit(item)}>
                    <Pencil />
                  </Tool>
                </div>
              </article>
            )
          })
        )}
      </div>
    </aside>
  )
}
export const colors = ["#ffd400", "#5fb236", "#2ea8e5", "#a28ae5", "#ff6666"]
export function Editor({ item, onSave, busy, cancel, remove, exists, stale }) {
  const [comment, set] = useState(item.comment ?? "")
  const [color, choose] = useState(item.color ?? colors[0])
  const [deleting, ask] = useState(false)
  const save = () => onSave({ ...item, comment: comment.trim(), color }, stale)
  return (
    <section
      className="pr-editor"
      role="dialog"
      aria-label="编辑文献批注"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === "Escape") {
          e.stopPropagation()
          cancel()
        }
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !busy && !stale) {
          e.preventDefault()
          save()
        }
      }}
    >
      <header>
        第 {item.page} 页 · {item.type === "area" ? "框选区域" : "批注"}
        <Tool label="关闭批注编辑" disabled={busy} onClick={cancel}>
          <X />
        </Tool>
      </header>
      {item.text && <blockquote>{item.text}</blockquote>}
      <textarea
        autoFocus
        aria-label="PDF 批注内容"
        placeholder="写下想法…"
        value={comment}
        disabled={busy}
        onChange={(e) => set(e.target.value)}
      />
      <footer>
        {deleting && !stale ? (
          <>
            <button type="button" onClick={() => ask(false)}>
              取消
            </button>
            <button type="button" className="pr-danger" disabled={busy} onClick={remove}>
              确认删除
            </button>
          </>
        ) : (
          <>
            {colors.map((c, i) => (
              <Tool
                key={c}
                label={["黄色", "绿色", "蓝色", "紫色", "红色"][i]}
                aria-pressed={c === color}
                className="pr-color"
                style={{ "--dot": c }}
                onClick={() => choose(c)}
              >
                {color === c && <Check />}
              </Tool>
            ))}
            {exists && !stale && (
              <Tool label="删除批注" disabled={busy} onClick={() => ask(true)}>
                <Trash2 />
              </Tool>
            )}
            <button type="button" className="pr-save" disabled={busy} onClick={save}>
              {stale ? "另存为新批注" : "保存批注"}
            </button>
          </>
        )}
      </footer>
    </section>
  )
}
