import { useEffect, useRef, useState } from "react"
import { MarkdownBody } from "../src/workspace/files/markdown"
const type = { link: "引用", uses: "取用", considering: "拟用" }
const name = (entry) => entry.path.split(/[\\/]/).at(-1)
export function Evidence({ rows = [], request, direct, dismiss }) {
  const dialog = useRef(null),
    token = useRef(0)
  const [item, show] = useState(null)
  async function load(row) {
    const local = ++token.current
    show({ row, loading: true })
    dialog.current.showModal()
    if (row.index == null) {
      show({ row, location: true })
      return
    }
    try {
      const value = await request({ kind: "evidence_read", index: row.index, lines: row.lines })
      if (token.current === local) show({ row, ...value })
    } catch (e) {
      if (token.current === local) show({ row, error: e.message })
    }
  }
  useEffect(() => {
    if (direct) void load(direct)
  }, [direct])
  const uses = rows.filter((row) => row.mentions.some((m) => m.kind === "uses")).length
  return (
    <>
      {!direct && (
        <section className="ap-unmatched rw-evidence">
          <h3>独立材料与原始依据 · {rows.length} 条</h3>
          <small>其中 {uses} 条明确取用，同一文件可引用不同行段。</small>
          {rows.map((row) => {
            const preview =
              request &&
              row.sourceSha256 &&
              row.openMode !== "locate" &&
              row.resolution !== "invalid-anchor" &&
              /\.(md|txt|json|csv|png)$/i.test(row.path) &&
              (!row.anchor || /^L\d+(?:-L?\d+)?$/.test(row.anchor))
            return (
              <details key={row.index}>
                <summary>
                  <span>
                    {row.mentions.some((m) => m.kind === "uses")
                      ? "取用"
                      : type[row.mentions[0]?.kind] || "资料"}
                  </span>
                  {row.mentions[0]?.description || name(row)}
                  <small>
                    {name(row)}　{row.anchor}
                  </small>
                </summary>
                {row.mentions.slice(1).map((m, i) => (
                  <p key={i}>
                    {type[m.kind]} · {m.description}
                  </p>
                ))}
                {!!row.candidateAssets?.length && (
                  <b>检索候选 · {row.candidateAssets.join("、")}</b>
                )}
                <code>{row.path}</code>
                {preview ? (
                  <button onClick={() => load(row)}>核对原文</button>
                ) : (
                  <small>{row.resolution === "invalid-anchor" ? "原锚点失效" : "仅定位"}</small>
                )}
              </details>
            )
          })}
        </section>
      )}
      <dialog
        ref={dialog}
        className="rw-proof"
        aria-label="原始依据"
        onClose={() => {
          token.current++
          show(null)
          dismiss?.()
        }}
      >
        <div className="rw-choice">
          <b>
            {item && name(item.row)} {item?.row.anchor}
          </b>
          <button onClick={() => dialog.current.close()}>关闭原文</button>
        </div>
        {item && (
          <div className="rw-proof-content">
            {item.location ? (
              <p>仅定位 · 当前目录未登记这段原文，可复制下方路径。</p>
            ) : item.loading ? (
              "核对中…"
            ) : item.error ? (
              <p role="alert">{item.error}</p>
            ) : (
              <>
                <small>
                  版本一致 · {item.row.sourceSha256.slice(0, 10)}{" "}
                  {item.first && " · 第 " + item.first + "–" + item.last + " 行"}
                  {item.more && " · 节选"}
                </small>
                {item.image ? (
                  <img src={item.image} alt={item.row.mentions[0]?.description || name(item.row)} />
                ) : item.markdown ? (
                  <MarkdownBody text={item.text} />
                ) : (
                  <pre>{item.text}</pre>
                )}
              </>
            )}
            <code>{item.row.path}</code>
          </div>
        )}
      </dialog>
    </>
  )
}
