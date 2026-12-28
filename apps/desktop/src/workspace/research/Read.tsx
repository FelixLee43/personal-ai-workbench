import { useLayoutEffect, useRef, useState } from "react"
import { BookOpen } from "lucide-react"
import type { Clip, ResearchNode, ResearchPaneProps } from "../api"
import { articleLink, type Catalog } from "./data"
import { MaterialUse, Participation } from "./Connections"
import { ReaderLinks } from "./ReaderLinks"
import { eventName, projectName, sourceLabel } from "./labels"

export type Port = ResearchPaneProps & { c: Catalog }
export function Handle({
  p,
  clip,
  label,
  hint,
}: {
  p: Port
  clip: Clip
  label?: string
  hint?: string
}) {
  return (
    <button
      type="button"
      className="rs-handle"
      aria-label={"拖动" + clip.title}
      title={hint ?? "拖到画布、阅读栏或对话"}
      onPointerDown={(e) => {
        if (e.button === 0 && e.isPrimary) {
          e.stopPropagation()
          p.beginDrag(e, clip)
        }
      }}
    >
      ⠿{label}
    </button>
  )
}
function Actions({ clip, p }: { clip: Clip; p: Port }) {
  const event = clip.kind === "event" ? p.c.byEvent.get(clip.sourceId) : undefined
  const id =
    clip.kind === "node" ? clip.sourceId : clip.kind === "event" ? clip.questionId : undefined
  const node = id && p.c.nodes.get(id)
  // Legacy events point at a hidden declaration. Keep that location on the
  // snapshot, but open the readable page instead of highlighting an HTML comment.
  const at = node && event?.source !== node.source ? event?.reader?.at : undefined
  const article =
    node && node.article && (node.reader ? articleLink(node.article, at) : node.article)
  return (
    <>
      <button onClick={() => p.place(clip)}>放入画布</button>
      {(!p.data.reader || p.data.roles.length > 0) && (
        <button onClick={() => p.quote(clip)}>引用</button>
      )}
      {article && p.openMarkdown ? (
        <button onClick={() => p.openMarkdown?.(article)}>
          {node.reader?.navigation ? "打开分组原文" : "打开研究正文"}
        </button>
      ) : (
        <button onClick={() => p.open({ kind: "source", clip })}>查看出处</button>
      )}
    </>
  )
}
export function Passage({ clip, p }: { clip: Clip; p: Port }) {
  const body = useRef<HTMLParagraphElement>(null)
  const [selection, set] = useState("")
  function select() {
    const s = window.getSelection()
    set(
      s &&
        body.current?.contains(s.anchorNode) &&
        body.current.contains(s.focusNode) &&
        s.toString().trim()
        ? s.toString()
        : "",
    )
  }
  const proposal = clip.kind === "node" && p.c.nodes.get(clip.sourceId)?.status === "proposal"
  const excerpt = {
    ...clip,
    excerpt: true,
    text: selection,
    title: proposal && !clip.excerpt ? "提议 · " + clip.title : clip.title,
  }
  return (
    <div className="rs-passage" data-source={clip.sourceId}>
      <div className="rs-row">
        <Handle
          clip={clip}
          p={p}
          label={
            p.view.kind === "read" && p.view.nodeId === clip.sourceId && clip.kind === "node"
              ? "概况"
              : clip.title
          }
        />
        <Actions p={p} clip={clip} />
      </div>
      <p ref={body} onPointerUp={select} onKeyUp={select} onDoubleClick={select}>
        {clip.text || "缺少正文"}
      </p>
      {selection && (
        <div className="rs-row rs-selection">
          <Handle p={p} clip={excerpt} label="选段" />
          <span title={selection}>{selection}</span>
          <Actions clip={excerpt} p={p} />
          <button onClick={() => set("")}>取消</button>
        </div>
      )}
      <div className="rs-row rs-meta">
        <span title={clip.source + " · " + clip.version}>{sourceLabel(p.data, clip)}</span>
        {clip.excerpt ? " · 摘录" : ""}
        {clip.kind === "material" && p.data.schema === 2 && (
          <span>
            {clip.projectId && "原项目 · "}
            {projectName(p.c, clip.projectId)}
          </span>
        )}
        {clip.questionId &&
          !(p.view.kind === "read" && p.view.nodeId === clip.questionId && clip.kind === "node") &&
          p.c.nodes.get(clip.questionId)?.projectId === clip.projectId && (
            <button onClick={() => p.open({ kind: "read", nodeId: clip.questionId! })}>
              原问题 · {p.c.nodes.get(clip.questionId)?.title}
            </button>
          )}
        {clip.kind === "event" && p.c.byEvent.get(clip.sourceId)?.projectId === clip.projectId && (
          <button onClick={() => p.open({ kind: "timeline", revealId: clip.sourceId })}>
            时间定位
          </button>
        )}
      </div>
    </div>
  )
}

export function Relations({ p, ids }: { p: Port; ids: Set<string> }) {
  const links = p.c.links.filter((l) => ids.has(l.from.id) || ids.has(l.to.id))
  const missing = [...ids].flatMap((id) => p.c.byEvent.get(id)?.reader?.missingReferences ?? [])
  return (
    <div className="rs-links">
      <strong>关联记录 · {links.length}</strong>
      {missing.length > 0 && <div>未收录的旁证 · {missing.join("、")}</div>}
      {links.map(({ from, to, relation }) => (
        <div className="rs-row" key={JSON.stringify([from.id, to.id, relation])}>
          <button onClick={() => p.open({ kind: "source", clip: p.c.eventClip(from) })}>
            {eventName(p.c, from)}
          </button>
          {relation === "reference" ? "联系 · 旁证" : "脉络 →"}
          <button onClick={() => p.open({ kind: "source", clip: p.c.eventClip(to) })}>
            {eventName(p.c, to)}
          </button>
        </div>
      ))}
    </div>
  )
}

function Source({ p, clip }: { p: Port; clip: Clip }) {
  const { c } = p,
    id = clip.sourceId
  const event = clip.kind === "event" && c.byEvent.get(id)
  const node = clip.kind === "node" && c.nodes.get(id)
  const current = event
    ? c.eventClip(event)
    : node
      ? c.nodeClip(node)
      : clip.kind === "material"
        ? c.materials.get(id)
        : undefined
  const known = current?.projectId === clip.projectId
  const home =
    clip.kind === "file"
      ? clip.title
      : !clip.projectId && (clip.kind === "message" || clip.kind === "note")
        ? "全局"
        : p.data.reader
          ? clip.title
          : projectName(c, clip.projectId)
  return (
    <>
      <h2>
        来源快照 · {home}
        {p.data.schema === 1 && clip.kind !== "file" && " ／ " + id}
      </h2>
      <Passage p={p} clip={clip} />
      {clip.kind === "file" && clip.sourceId.startsWith("approved:") && p.reopenExcerpt && (
        <button onClick={() => p.reopenExcerpt?.(clip)}>打开本机原文</button>
      )}
      {known && node && (
        <button onClick={() => p.open({ kind: "read", nodeId: id })}>阅读正文</button>
      )}
      {!known || !current ? (
        <p>当前资料库未收录原件，仅显示快照。</p>
      ) : (
        (clip.excerpt ||
          current.version !== clip.version ||
          current.text !== clip.text ||
          current.source !== clip.source) && (
          <>
            <h3>当前原件</h3>
            <Passage p={p} clip={current} />
          </>
        )
      )}
      {known && event && <Relations p={p} ids={new Set([id])} />}
      {known && clip.kind === "material" && <MaterialUse p={p} id={id} />}
    </>
  )
}

function Materials({ p, node }: { p: Port; node: ResearchNode }) {
  const ids = new Set(node.materialIds)
  const external = new Set<string>()
  if (p.data.schema === 2 && node.kind === "project") {
    for (const m of p.data.materials) if (m.projectId === node.id) ids.add(m.sourceId)
    for (const r of p.data.relations ?? [])
      if (r.kind !== "participates" && r.projectId === node.id) {
        external.add(r.materialId)
        ids.delete(r.materialId)
      }
  }
  return (
    <>
      {external.size > 0 && <h3>跨项目材料</h3>}
      {[...external].map((id) => (
        <section key={id}>
          <MaterialUse p={p} id={id} userId={node.id} />
          <Passage p={p} clip={p.c.materials.get(id)!} />
        </section>
      ))}
      {ids.size > 0 && <h3>原始材料与回交</h3>}
      {[...ids].map((id) => (
        <section key={id}>
          <Passage p={p} clip={p.c.materials.get(id)!} />
          <MaterialUse p={p} id={id} />
        </section>
      ))}
      {!ids.size && !external.size && (node.kind === "question" || p.data.schema === 2) && (
        <p>尚未登记原始材料</p>
      )}
    </>
  )
}

function Reading({ p, id }: { p: Port; id: string }) {
  const { c } = p,
    n = c.nodes.get(id)
  if (!n) return <p>当前资料库未收录此项研究。</p>
  const children = c.data.nodes.filter((child) => child.parentId === id)
  const history = c.events.filter((e) => c.path(c.nodes.get(e.questionId)!).includes(n))
  const role = c.data.roles.find((r) => r.id === n.roleId)
  return (
    <>
      <div className="rs-row rs-path">
        {c
          .path(n)
          .slice(0, -1)
          .map((a) => (
            <button key={a.id} onClick={() => p.open({ kind: "read", nodeId: a.id })}>
              {a.title} ›
            </button>
          ))}
      </div>
      <h2>{n.title}</h2>
      {n.reader && (
        <div className="rs-row rs-meta">
          {n.reader.navigation ? "导航组" : (n.form ?? "研究")}
          {!n.reader.navigation && n.reader.owner && <span>负责人 · {n.reader.owner}</span>}
          {n.reader.groupIds.map((key) => (
            <button key={key} onClick={() => p.open({ kind: "read", nodeId: key })}>
              导航组 · {c.nodes.get(key)?.shortTitle ?? c.nodes.get(key)?.title}
            </button>
          ))}
        </div>
      )}
      {!p.data.studyTitle && (
        <small>
          {n.shortTitle && n.shortTitle !== n.title && n.shortTitle + " · "}
          {n.projectId === null && "无直属项目 · "}
          {role?.name ?? "负责人未登记"}
        </small>
      )}
      <Passage p={p} clip={c.nodeClip(n)} />
      {n.reader && <ReaderLinks p={p} node={n} />}
      {!n.reader && !!n.relatedIds?.length && (
        <section className="rs-participation">
          <h3>关联研究</h3>
          {n.relatedIds.map((key) => (
            <div key={key} className="rs-row">
              <button onClick={() => p.open({ kind: "read", nodeId: key })}>
                {c.nodes.get(key)?.title} ›
              </button>
            </div>
          ))}
        </section>
      )}
      <Participation p={p} node={n} />
      {p.data.schema === 2 && (!p.data.studyTitle || n.materialIds?.length) && (
        <Materials p={p} node={n} />
      )}
      {p.data.schema === 2 && children.length > 0 && (
        <h3>
          {n.reader
            ? "直属研究"
            : children.every((child) => child.kind === "question")
              ? "直属问题"
              : "下级条目"}
        </h3>
      )}
      {children.map((child) => (
        <div className="rs-child" key={child.id}>
          <button onClick={() => p.open({ kind: "read", nodeId: child.id })}>
            {child.status === "proposal" && "提议 · "}
            {child.title} ›
          </button>
          <Passage clip={c.nodeClip(child)} p={p} />
        </div>
      ))}
      {p.data.schema === 1 && <Materials p={p} node={n} />}
      {(history.length > 0 || p.data.schema === 1) && <h3>进展 · {history.length}</h3>}
      {!history.length && (!p.data.studyTitle || (n.reader && !n.reader.navigation)) && (
        <p>尚未登记进展</p>
      )}
      {history.map((e) => (
        <div className="rs-row rs-progress" key={e.id}>
          {!p.data.studyTitle && "时段 " + e.period}
          <button onClick={() => p.open({ kind: "source", clip: c.eventClip(e) })}>
            {eventName(c, e)}
          </button>
          <button onClick={() => p.open({ kind: "timeline", revealId: e.id })}>时间定位</button>
        </div>
      ))}
      {n.reader && history.length > 0 && (
        <Relations p={p} ids={new Set(history.map((e) => e.id))} />
      )}
    </>
  )
}
export function Reader(p: Port) {
  const ref = useRef<HTMLDivElement>(null)
  const [paper, setPaper] = useState(false)
  const node = p.view.kind === "read" && p.c.nodes.get(p.view.nodeId)
  const choices = p.data.nodes.filter(
    (q) => p.data.studyTitle || q.kind === "question" || q.status === "proposal",
  )
  const top = p.state.top
  useLayoutEffect(() => {
    if (typeof top === "number" && ref.current) ref.current.scrollTop = top
  }, [p.viewId])
  return (
    <div className="rs-reading" data-paper={paper}>
      <div className="rs-reader-bar">
        {node && (
          <>
            <select
              aria-label="切换问题"
              value={choices.includes(node) ? node.id : ""}
              disabled={!choices.length}
              onChange={(e) => p.open({ kind: "read", nodeId: e.target.value })}
            >
              <option value="" disabled>
                {!choices.length ? "暂无问题" : p.data.schema === 2 ? "选择问题或提议" : "选择问题"}
              </option>
              {p.data.reader && choices.some((q) => q.reader?.navigation) && (
                <optgroup label="导航组">
                  {choices
                    .filter((q) => q.reader?.navigation)
                    .map((q) => (
                      <option key={q.id} value={q.id}>
                        导航组 · {q.shortTitle ?? q.title}
                      </option>
                    ))}
                </optgroup>
              )}
              {choices
                .filter((q) => !q.reader?.navigation)
                .map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.form ??
                      (q.status === "proposal"
                        ? "提议"
                        : q.reader
                          ? "研究"
                          : projectName(p.c, q.projectId, true))}{" "}
                    · {q.title}
                  </option>
                ))}
            </select>
            {!node.reader?.navigation && (
              <button
                title="在研究列表中定位"
                onClick={() => p.open({ kind: "tree", revealId: node.id })}
              >
                列表定位
              </button>
            )}
          </>
        )}
        {p.view.kind === "source" && <span>{p.view.clip.title}</span>}
        <button
          className="rs-paper-toggle"
          type="button"
          aria-label="切换阅读纸色"
          aria-pressed={paper}
          title={paper ? "跟随工作区主题" : "使用浅纸色"}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => setPaper((value) => !value)}
        >
          <BookOpen size={15} />
          纸色
        </button>
      </div>
      <div
        className="rs-reader"
        ref={ref}
        onScroll={(e) => {
          const value = e.currentTarget.scrollTop
          if (value !== (top ?? 0) && e.currentTarget.clientHeight) p.saveState({ top: value })
        }}
      >
        {p.view.kind === "read" ? (
          <Reading p={p} id={p.view.nodeId} />
        ) : (
          p.view.kind === "source" && <Source p={p} clip={p.view.clip} />
        )}
      </div>
    </div>
  )
}
