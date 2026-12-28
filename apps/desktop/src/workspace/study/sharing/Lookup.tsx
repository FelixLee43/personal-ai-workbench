import { useState } from "react"
import type { MockContext } from "./index"
import "./sharing.css"

type Selection = { directory: string; item?: string; board?: string }

// The local stand-in keeps only keys. Re-resolve an open view on each render
// so a board switch or a lost grant also closes access to an already open item.
export function Lookup({ context, live = false }: { context: MockContext; live?: boolean }) {
  const [selection, select] = useState<Selection>()
  const { directories, notice } = context
  const count = notice.added.length + notice.changed.length + notice.removed.length
  const next = [
    notice.directories.length && notice.directories.length + " 个新目录",
    count && count + " 项变化",
  ]
    .filter(Boolean)
    .join("、")
  const list = selection && context.read(selection.directory)
  const detail =
    list?.kind === "directory" &&
    selection?.item &&
    list.entries.some((e) => e.id === selection.item) &&
    context.read(selection.item)
  const board =
    list?.kind === "directory" &&
    selection?.board &&
    list.boardId === selection.board &&
    context.snapshot(selection.board)
  return (
    <details
      className="sharing-lookup"
      onToggle={(e) => {
        if (!e.currentTarget.open) select(undefined)
      }}
    >
      <summary>
        {live ? "开放给 Codex" : "模拟查阅"} · {directories.length} 个目录
        {next && <strong>下轮附 {next}</strong>}
      </summary>
      <p>
        {live
          ? "这里可预览当前开放范围。实际查阅会列在每轮答复中，关闭后停止后续查阅。"
          : "仅演示当前身份可以查阅的内容。查阅结果不会附入消息。"}
      </p>
      <div className="cs-row">
        {directories.map(({ id, title }) => (
          <button
            key={id}
            aria-pressed={selection?.directory === id}
            onClick={() => select({ directory: id })}
          >
            {title}
          </button>
        ))}
      </div>
      {selection &&
        (list?.kind === "directory" ? (
          <>
            <div className="cs-row">
              {list.boardId && (
                <button
                  aria-pressed={!!selection.board}
                  onClick={() => select({ directory: list.id, board: list.boardId })}
                >
                  查看当前板面
                </button>
              )}
              {list.entries.map(({ id, title }, i) => (
                <button
                  key={i}
                  aria-pressed={selection.item === id}
                  onClick={() => select({ directory: list.id, item: id })}
                >
                  {i + 1} · {title}
                </button>
              ))}
              {!list.entries.length && <span>目录为空</span>}
            </div>
            {selection.item &&
              (detail && detail.kind !== "directory" ? (
                detail.kind === "annotation" ? (
                  <pre>
                    {detail.annotation.quote}
                    {"\n\n"}
                    {detail.annotation.body}
                  </pre>
                ) : (
                  <pre>
                    {detail.clip.title} · {detail.clip.source}
                    {"\n"}
                    {detail.clip.text}
                  </pre>
                )
              ) : (
                <p>条目已移除或不可见</p>
              ))}
            {board && (
              <pre>
                {board.name} · 当前快照{"\n"}
                {board.cards.map(({ id, x, y, w, h, clip, annotations }) => (
                  <span key={id}>
                    {"\n"}
                    {clip.title} · ({Math.round(x)}, {Math.round(y)}) · {Math.round(w)} ×{" "}
                    {Math.round(h)}
                    {"\n"}
                    {clip.text}
                    {"\n"}
                    {annotations.map((a) => (
                      <span key={a.id}>
                        批注 · {a.body}
                        {"\n"}
                      </span>
                    ))}
                  </span>
                ))}
              </pre>
            )}
          </>
        ) : (
          <p role="status">入口已失效，当前对话无权查阅。</p>
        ))}
    </details>
  )
}
