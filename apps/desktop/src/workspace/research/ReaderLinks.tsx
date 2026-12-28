import type { Origin } from "../../reader/contracts"
import type { ResearchNode } from "../api"
import type { Port } from "./Read"
import { articleLink, sourceRange } from "./data"
import { useObjectControls } from "../ObjectMenu"

function Location({ p, at }: { p: Port; at: Origin }) {
  const range = sourceRange(at)
  const target = articleLink(p.data.reader!.root + "/" + at.path, at)
  if (!target || !p.openMarkdown || !/\.(md|markdown)$/i.test(at.path))
    return <small>{range}</small>
  return (
    <button title="打开原文对应行" onClick={() => p.openMarkdown?.(target)}>
      {range}
    </button>
  )
}

export function ReaderLinks({ p, node }: { p: Port; node: ResearchNode }) {
  const { references, relations } = p.data.reader!
  const { id, reader } = node
  const controls = useObjectControls(p)
  const members = reader?.navigation
    ? p.data.nodes.filter((n) => n.reader?.groupIds.includes(id))
    : []
  const related = (node.relatedIds ?? []).filter((key) => !members.some((m) => m.id === key))
  const links = references.filter((r) => r.fromId === id)
  const back = references.filter((r) => r.toId === id && r.fromId !== id)
  const claims = relations.filter(
    (r) => r.fromId === id || (r.kind === "participates" && r.target === id),
  )

  function shortcut(key: string) {
    const n = p.c.nodes.get(key)!
    return (
      <button data-read={key} {...controls.context(n)} onClick={() => controls.read(key)}>
        {n.reader?.navigation ? "导航组 · " : n.status === "proposal" ? "提议 · " : ""}
        {n.title} ›
      </button>
    )
  }
  function list(title: string, ids: string[]) {
    if (!ids.length) return null
    return (
      <section>
        <h3>
          {title} · {ids.length}
        </h3>
        {ids.map((key) => (
          <div className="rs-row" key={key}>
            {shortcut(key)}
          </div>
        ))}
      </section>
    )
  }
  return (
    <div className="rs-reader-links">
      {controls.menu}
      {list(
        "组内入口",
        members.map((n) => n.id),
      )}
      {list(
        "关联研究",
        related.filter((key) => !p.c.nodes.get(key)?.reader?.navigation),
      )}
      {list(
        "相关导航组",
        related.filter((key) => p.c.nodes.get(key)?.reader?.navigation),
      )}
      {claims.map((r, i) => (
        <div className="rs-relation" key={i}>
          <div className="rs-row">
            {r.kind === "participates" ? (
              <>
                <strong>参与分工</strong>
                {shortcut(r.fromId === id ? r.target : r.fromId)}
              </>
            ) : (
              <>
                <strong>{r.kind === "uses" ? "已用材料" : "拟用材料"}</strong>
                {r.target}
              </>
            )}
          </div>
          <p>{r.detail}</p>
          <small>声明于 {sourceRange(r.at)}</small>
        </div>
      ))}
      {links.length > 0 && (
        <details>
          <summary>正文引用 · {links.length}</summary>
          {links.map((r, i) => (
            <div className="rs-relation" key={i}>
              <div>{r.label}</div>
              <small>{r.href}</small>
              <div className="rs-row">
                引自 <Location p={p} at={r.at} />
                {r.destination && (
                  <>
                    指向 <Location p={p} at={r.destination} />
                  </>
                )}
              </div>
            </div>
          ))}
        </details>
      )}
      {back.length > 0 && (
        <details>
          <summary>引用本页 · {back.length}</summary>
          {back.map((r, i) => (
            <div className="rs-relation" key={i}>
              {r.fromId ? shortcut(r.fromId) : "普通文档"}
              <div className="rs-row">
                {r.label} <Location p={p} at={r.at} />
              </div>
            </div>
          ))}
        </details>
      )}
    </div>
  )
}
