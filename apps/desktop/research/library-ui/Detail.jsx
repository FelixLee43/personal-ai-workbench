import { useState } from "react"
import {
  BookOpen,
  ArrowLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FolderPlus,
  GripVertical,
  Paperclip,
  Pencil,
  PanelsTopLeft,
  Check,
} from "lucide-react"
import { citation, drag, labelType } from "./model.mjs"

function CopyReference({ row }) {
  const [result, set] = useState("")
  return (
    <>
      <button
        type="button"
        title="复制题录文本"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(citation(row))
            set("ok")
          } catch {
            set("manual")
          }
        }}
      >
        {result === "ok" ? <Check /> : <Copy />}
        {result === "ok" ? "已复制" : "复制引用"}
      </button>
      {result === "manual" && (
        <textarea
          readOnly
          aria-label="可复制的题录"
          value={citation(row)}
          onFocus={(e) => e.target.select()}
        />
      )}
    </>
  )
}

import { ReferenceTools } from "../ReferenceTools"
function Usage({ row, file, read, port }) {
  const links = [...row.leads].filter(([id]) => port.reading?.book.articles.has(id))
  return (
    <>
      {!!row.uses.length && (
        <section>
          <h3>
            历史用途 <small>{row.uses.length}</small>
          </h3>
          {row.uses.map((u, i) => {
            const at =
              u.page &&
              row.versions.find(
                (v) =>
                  v.id === u.pdf && v.id === u.attachmentKey && u.page >= 1 && u.page <= v.pages,
              )
            return (
              <div className="wp-use" key={i}>
                <strong>{[u.project, u.title].filter(Boolean).join(" · ")}</strong>
                <p>{u.purpose}</p>
                {!!at && (
                  <button
                    disabled={!read || at.locked}
                    title={at.file}
                    onClick={() => read(at, u.page)}
                  >
                    {at !== file ? "打开登记版本 · " : ""}PDF 第 {u.page} 页
                    {u.pageLabel ? " · " + u.pageLabel : ""}
                  </button>
                )}
              </div>
            )
          })}
        </section>
      )}
      {!!links.length && (
        <section>
          <h3>现有研究线索</h3>
          <small>根据旧课题整理。是否取用以研究正文为准。</small>
          <div className="wp-links">
            {links.map(([id, name]) => (
              <button key={id} onClick={() => port.open({ kind: "read", nodeId: id })}>
                {name}
                <ExternalLink />
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  )
}

export function Detail({
  data,
  grouped,
  row,
  file,
  read,
  extra,
  store,
  port,
  change,
  back,
  filter,
  edit,
}) {
  const clip = data.cite(row, file)
  const previous = file && store.positions[file.id]
  const notes = (file && store.annotations.get(file.id)) || []
  const available = file && !file.locked && file.pages > 0
  const details = row.asset
    ? []
    : [
        ["作者", row.creators.join("、")],
        ["发表来源", row.publication || row.fields.publisher],
        ["DOI", row.doi],
        ["ISSN", row.issn],
        ["ISBN", row.isbn],
        ["网址", row.fields.url],
        ["文献编号", row.id],
      ].filter(([, v]) => v)
  const reference = (c) => port.quote(c)
  return (
    <article className="wp-detail">
      <button type="button" className="wp-back" onClick={back}>
        <ArrowLeft />
        返回列表
      </button>
      <small className="wp-eyebrow">
        {row.asset
          ? [row.id, row.asset.state].join(" · ")
          : [row.status === "pending" ? "待核题录" : labelType(row.type), row.year, ...row.ids]
              .filter(Boolean)
              .join(" · ")}
      </small>
      <h2 title="拖动引用" onPointerDown={(e) => drag(e, port, clip)}>
        <GripVertical />
        {row.name}
      </h2>
      {row.original && row.original !== row.name && <p className="wp-original">{row.original}</p>}
      {row.asset ? (
        <>
          <p>{row.asset.scope}</p>
          <button
            className="wp-open"
            onClick={() => port.open({ kind: "assets", revealId: row.id })}
          >
            <ExternalLink />
            查看成果与材料 · {row.id}
          </button>
        </>
      ) : (
        <>
          {(row.creators.length > 0 || row.publication) && (
            <div className="wp-credit">
              {row.creators.length > 0 && (
                <div>
                  {row.creators.slice(0, 4).join("、")}
                  {row.creators.length > 4 && " 等 " + row.creators.length + " 人"}
                </div>
              )}
              <span>
                {[row.publication, row.fields.volume, row.fields.pages].filter(Boolean).join(" · ")}
              </span>
            </div>
          )}
          {row.versions.length > 1 && (
            <label className="wp-versions">
              <span>PDF 版本</span>
              <select
                className="wp-version"
                aria-label="文献版本"
                value={file?.id}
                title={file?.file}
                onChange={(e) => change({ id: row.id, version: e.target.value, page: 0 })}
              >
                {row.versions.map((f, i) => (
                  <option key={f.id} value={f.id}>
                    {i + 1} · {f.pages} 页 · {f.file}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="wp-actions">
            {read && available && (
              <button
                className="wp-open"
                onClick={() => read(file, previous?.page ?? 1, previous?.zoom ?? 100)}
              >
                <BookOpen />
                {previous?.page > 1 ? "继续阅读 · 第 " + previous.page + " 页" : "阅读 PDF"}
              </button>
            )}
            {read && available && (
              <button
                aria-label="在新标签中阅读"
                title="在新标签中阅读，也可 Ctrl+单击题录"
                onClick={() => extra(row, file)}
              >
                <PanelsTopLeft />
              </button>
            )}
            <button onClick={() => reference(clip)}>
              <Paperclip />
              附到草稿
            </button>
            <CopyReference key={row.revision ?? 0} row={row} />
            {store.writable && (
              <button onClick={() => edit({ op: "metadata", item: row })}>
                <Pencil />
                {row.status === "pending" ? "核对题录" : "编辑题录"}
              </button>
            )}
          </div>
          <ReferenceTools {...{ port, row, store, data }} />
          {file ? (
            <details className="wp-source">
              <summary title={file.source}>
                原件位置 · {file.pages ? file.pages + " 页" : "页序待核"}
                {previous?.page > 1 && " · 上次第 " + previous.page + " 页"}
              </summary>
              <div>{file.source}</div>
              <small>{file.id}</small>
            </details>
          ) : (
            <small>仅题录 · 未附全文</small>
          )}
          {file && !available && <p role="status">原件需要重新核对，暂时不能阅读。</p>}
          {row.status === "pending" && <p className="wp-pending">此题录尚待核对。</p>}
          {details.length > 0 && (
            <details className="wp-metadata">
              <summary>书目信息{row.doi && " · " + row.doi}</summary>
              <dl>
                {details.flatMap(([key, value]) => [
                  <dt key={key}>{key}</dt>,
                  <dd key={key + "v"}>{value}</dd>,
                ])}
              </dl>
            </details>
          )}
          {!!data.library && (
            <div className="wp-groups">
              {store.writable && (
                <button className="wp-manage" onClick={() => edit({ op: "assign", item: row })}>
                  <FolderPlus />
                  管理合集
                </button>
              )}
              {row.direct.map((id) => {
                const f = grouped.folders.get(id)
                return (
                  <button
                    key={id}
                    title={f.path.join(" › ")}
                    onClick={() => filter({ collection: id, scope: "all" })}
                  >
                    {f.name}
                  </button>
                )
              })}
            </div>
          )}
          {row.tags.length > 0 && (
            <details>
              <summary>标签 · {row.tags.length}</summary>
              <div className="wp-groups">
                {row.tags.map((tag) => (
                  <button key={tag} onClick={() => filter({ tag })}>
                    {tag}
                  </button>
                ))}
              </div>
            </details>
          )}
          {row.abstract && (
            <details className="wp-abstract">
              <summary>摘要</summary>
              <p>{row.abstract}</p>
            </details>
          )}
          {row.notes.length > 0 && (
            <details>
              <summary>阅读笔记 · {row.notes.length}</summary>
              {row.notes.map((n) => (
                <div key={n.id} className="wp-text-note">
                  <strong>{n.title}</strong>
                  <p>{n.text}</p>
                  {n.text?.trim() && (
                    <button
                      onClick={() =>
                        reference({
                          ...clip,
                          title: n.title || "阅读笔记",
                          excerpt: true,
                          text: n.text + "\n\n" + clip.text,
                        })
                      }
                    >
                      <Paperclip />
                      附上笔记
                    </button>
                  )}
                </div>
              ))}
            </details>
          )}
          {!!notes.length && (
            <details open className="wp-marks">
              <summary>本版批注 · {notes.length}</summary>
              {[...notes]
                .sort((a, b) => a.page - b.page)
                .map((n) => (
                  <button
                    key={n.id}
                    onClick={() => read?.(file, n.page, previous?.zoom, n.rects?.[0])}
                    disabled={!available || !read || n.page < 1 || n.page > file.pages}
                  >
                    <span>
                      <small>
                        第 {n.page} 页
                        {n.pageLabel && n.pageLabel !== String(n.page)
                          ? " · 印刷页 " + n.pageLabel
                          : ""}
                      </small>
                      {n.comment || n.text || "区域批注"}
                    </span>
                    <ChevronRight />
                  </button>
                ))}
            </details>
          )}

          {!!row.linked?.length && (
            <section>
              <h3>关联项目</h3>
              <div className="wp-links">
                {row.linked.map((p) => (
                  <button key={p.id} onClick={() => port.open({ kind: "read", nodeId: p.id })}>
                    {p.title}
                    <ExternalLink />
                  </button>
                ))}
              </div>
            </section>
          )}
          <Usage {...{ row, file, read, port }} />
        </>
      )}
    </article>
  )
}
