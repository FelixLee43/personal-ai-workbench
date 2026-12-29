import { useState, useEffect, useRef } from "react"
import "./references.css"

export function lookup(input) {
  if (window.localWorkbench) {
    const service =
      input.op === "translate"
        ? "将所选文本发送给 Google 翻译"
        : "将 DOI 或 ISSN 发送给公开文献索引"
    if (!window.confirm(service + "，继续吗？")) return Promise.reject(Error("已取消查询"))
    return window.localWorkbench.request({ kind: "desk_reference", ...input })
  }
  if (!window.researchDesk) return Promise.reject(Error("请在安装版中使用文献工具"))
  return window.researchDesk.request({ kind: "desk_reference", ...input })
}
export function Translation({ text, close }) {
  const [result, show] = useState({})
  useEffect(() => {
    let current = true
    lookup({ op: "translate", text })
      .then((v) => {
        if (current) show(v)
      })
      .catch((e) => {
        if (current) show({ error: e.message })
      })
    return () => {
      current = false
    }
  }, [text])
  return (
    <aside className="wp-translation" aria-label="选段翻译" role="region">
      <header>
        <strong>Google 翻译 · 简体中文</strong>
        <button aria-label="关闭译文" onClick={close}>
          ×
        </button>
      </header>
      <div role="status">{result.text || result.error || "正在翻译…"}</div>
      {result.text && (
        <button
          onClick={() =>
            navigator.clipboard
              .writeText(result.text)
              .catch(() => show({ ...result, error: "请手动复制" }))
          }
        >
          复制译文
        </button>
      )}
      {result.error && result.text && <small>{result.error}</small>}
    </aside>
  )
}
export function ReferenceTools({ row, store, data, port }) {
  const [result, set] = useState(null),
    seq = useRef(0)
  const labels = {
    translate: "翻译题名",
    journal: "核对期刊",
    references: "查参考文献",
    citations: "查施引文献",
  }
  const find = async (op, offset = 0) => {
    const token = ++seq.current
    const prior = offset ? (result?.items ?? []) : []
    set({ op, loading: true, items: prior })
    try {
      const query =
        op === "translate"
          ? { op, text: row.original || row.name }
          : { op, doi: row.doi, issn: row.issn, offset }
      const answer = await lookup(query)
      if (token === seq.current)
        set({ ...answer, op, items: answer.items ? [...prior, ...answer.items] : undefined })
    } catch (e) {
      if (token === seq.current) set({ op, error: e.message, items: prior, next: offset })
    }
  }
  async function save() {
    try {
      await store.metadata(row, { translatedTitle: result.text }, false)
      set({ ...result, saved: true })
    } catch (e) {
      set({ ...result, error: e.message })
    }
  }
  return (
    <section className="wp-ref-tools" aria-label="文献工具">
      <div className="wp-actions">
        {Object.entries(labels).map(([op, title]) => (
          <button
            type="button"
            key={op}
            title={
              op === "translate"
                ? "将题名交给 Google 翻译"
                : op === "journal"
                  ? "按 ISSN 或 DOI 查询 Crossref"
                  : "按 DOI 向 Semantic Scholar 等公开索引查询"
            }
            onClick={() => find(op)}
          >
            {title}
          </button>
        ))}
      </div>
      {result && (
        <section className="wp-output" aria-live="polite">
          <header>
            <strong>
              {labels[result.op]}
              {result.source ? " · " + result.source : ""}
            </strong>
            <button
              aria-label="关闭查询结果"
              onClick={() => {
                seq.current++
                set(null)
              }}
            >
              ×
            </button>
          </header>
          {result.loading && <div>正在查询…</div>}
          {result.error && <div>{result.error}</div>}
          {result.text && <p>{result.text}</p>}
          {result.op === "translate" && result.text && store.writable && (
            <button type="button" disabled={result.saved} onClick={save}>
              {result.saved ? "已保存译名" : row.translatedTitle ? "替换现有译名" : "保存译名"}
            </button>
          )}
          {result.op === "journal" && result.text && (
            <small>期刊身份信息 · 收录和分区需按年版另核</small>
          )}
          {result.items?.map((r, i) => {
            const local =
              r.doi && [...data.byId.values()].find((x) => x.doi?.toLowerCase() === r.doi)
            return (
              <div className="wp-related" key={i}>
                {r.year && <small>{r.year} · </small>}
                {r.title}
                {local ? (
                  <button onClick={() => port.open({ kind: "papers", revealId: local.id })}>
                    打开库内题录
                  </button>
                ) : (
                  r.doi && r.title !== r.doi && <small>{r.doi}</small>
                )}
              </div>
            )
          })}
          {!result.loading && !result.error && result.items?.length === 0 && (
            <small>该索引未提供记录</small>
          )}
          {result.next > 0 && !result.loading && (
            <button onClick={() => find(result.op, result.next)}>加载更多</button>
          )}
        </section>
      )}
    </section>
  )
}
