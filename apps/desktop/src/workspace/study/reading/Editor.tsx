import { useLayoutEffect, useRef, useState } from "react"
import { Eye, Pencil, X } from "lucide-react"
import { MarkdownBody } from "../../files/markdown"
import type { Article, ReadingPort } from "../contracts"

export function Editor({
  article,
  line,
  revise,
  close,
}: {
  article: Article
  line: number
  revise: ReadingPort["revise"]
  close: () => void
}) {
  const [base] = useState(article)
  const [value, setValue] = useState(base.text.replace(/\r\n?/g, "\n"))
  const [preview, toggle] = useState(false)
  const [busy, wait] = useState(false)
  const [error, say] = useState("")
  const input = useRef<HTMLTextAreaElement>(null)
  const stale = base.version !== article.version
  useLayoutEffect(() => {
    const area = input.current!
    const index = area.value
      .split("\n")
      .slice(0, line - 1)
      .reduce((sum, s) => sum + s.length + 1, 0)
    area.focus()
    area.setSelectionRange(index, index)
    const mirror = area.cloneNode() as HTMLTextAreaElement
    mirror.style.cssText =
      "position:absolute;visibility:hidden;height:1px;width:" + area.offsetWidth + "px"
    mirror.value = area.value.slice(0, index)
    area.after(mirror)
    area.scrollTop = Math.max(0, mirror.scrollHeight - 60)
    mirror.remove()
  }, [])
  async function save() {
    if (!revise || stale || busy) return
    wait(true)
    try {
      await revise(
        base.id,
        base.version,
        base.text.includes("\r\n") ? value.replaceAll("\n", "\r\n") : value,
      )
      close()
    } catch (e) {
      say("未保存，草稿仍在。" + String(e))
      wait(false)
    }
  }
  return (
    <section className="ar-editor" aria-label="编辑草稿">
      <div className="ar-bar">
        <strong>隔离草稿</strong>
        <button aria-pressed={preview} onClick={() => toggle(!preview)}>
          {preview ? (
            <>
              <Pencil />
              继续编辑
            </>
          ) : (
            <>
              <Eye />
              预览
            </>
          )}
        </button>
        {revise && (
          <button
            disabled={busy || stale || !value.trim() || value === base.text.replace(/\r\n?/g, "\n")}
            className="ar-primary"
            onClick={save}
          >
            {busy ? "保存中…" : "保存试改"}
          </button>
        )}
        <button disabled={busy} onClick={close}>
          <X />
          取消
        </button>
      </div>
      <small role="status">
        {stale
          ? "正文已更新。请对照新版，复制需要保留的改动后取消本次编辑。"
          : revise
            ? "试改只提交给隔离草稿，不修改原文件。"
            : "仅在本栏预览，取消或关闭后丢弃。"}
      </small>
      {error && <small role="alert">{error}</small>}
      <div className="ar-compare">
        <textarea
          hidden={preview}
          aria-label="Markdown 草稿"
          ref={input}
          value={value}
          disabled={busy}
          onChange={(e) => {
            setValue(e.target.value)
            say("")
          }}
        />
        {preview && (
          <div className="ar-preview">
            <MarkdownBody text={value} />
          </div>
        )}
        {stale && <textarea aria-label="最新正文" value={article.text} readOnly />}
      </div>
    </section>
  )
}
