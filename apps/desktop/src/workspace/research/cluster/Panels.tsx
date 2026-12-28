import { useRef, useState } from "react"
import { ChevronRight, Search, X } from "lucide-react"
import type { Clip, ResearchNode } from "../../api"
import { readNode, type ObjectControls } from "../../ObjectMenu"
import { Handle, type Port } from "../Read"
import { articleLink } from "../data"
import { sourceLabel } from "../labels"
import { children, starName, type Frame } from "./scene"

export const densities = ["疏朗", "适中", "丰富"] as const
type Jump = (id: string, from?: string) => void
type Panel = { p: Port; jump: Jump; context: ObjectControls["context"]; close: () => void }

export function Density({
  density,
  set,
}: {
  density: Frame["density"]
  set: (value: Frame["density"]) => void
}) {
  return (
    <div className="rc-segment" role="group" aria-label="星图信息密度">
      {densities.map((name, i) => (
        <button key={name} aria-pressed={density === i} onClick={() => set(i as Frame["density"])}>
          {name}
        </button>
      ))}
    </div>
  )
}

export function Close({ close }: { close: () => void }) {
  return (
    <button aria-label="关闭浮层" className="rc-icon" onClick={close}>
      <X />
    </button>
  )
}

export function Find({ p, jump, context, close }: Panel) {
  const [query, search] = useState("")
  const [active, choose] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const q = query.trim().toLowerCase()
  const results = p.data.nodes
    .filter((n) => !n.reader?.navigation)
    .map((n) => {
      const keys = [n.id, n.title, starName(n)].map((k) => k.toLowerCase())
      const score = keys.includes(q)
        ? 0
        : keys.some((k) => k.includes(q))
          ? 1
          : (n.summary + " " + (n.next ?? "")).toLowerCase().includes(q)
            ? 2
            : 3
      return { n, score }
    })
    .filter((v) => v.score < 3)
    .sort((a, b) => a.score - b.score)
  return (
    <>
      <div className="rc-bar">
        <Search />
        <input
          type="search"
          autoFocus
          autoComplete="off"
          aria-label="查找星体"
          placeholder="名称、编号或摘要"
          value={query}
          onChange={(e) => {
            search(e.target.value)
            choose(0)
            list.current!.scrollTop = 0
          }}
          onKeyDown={(e) => {
            if (
              e.nativeEvent.isComposing ||
              e.ctrlKey ||
              e.metaKey ||
              e.altKey ||
              e.shiftKey ||
              !results.length
            )
              return
            if (e.key === "Enter") {
              e.preventDefault()
              jump(results[active].n.id)
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault()
              const i =
                (active + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length
              choose(i)
              list.current!.children[i].scrollIntoView({ block: "nearest" })
            }
          }}
        />
        <Close close={close} />
      </div>
      <div className="rc-results" ref={list}>
        {results.map(({ n }, i) => (
          <button
            key={n.id}
            data-result={n.id}
            aria-current={active === i}
            {...context(n)}
            onClick={() => jump(n.id)}
          >
            <span>
              {n.status === "proposal" && <b className="rc-proposal">提议</b>}
              {n.title}
              <small>
                {n.shortTitle && n.shortTitle + " · "}
                {p.c
                  .path(n)
                  .slice(0, -1)
                  .map((a) => a.title)
                  .join(" › ") || "总目录"}{" "}
                · {n.id}
              </small>
            </span>
            <ChevronRight />
          </button>
        ))}
        {!results.length && <p role="status">未找到匹配项</p>}
      </div>
    </>
  )
}

function Actions({ p, clip }: { p: Port; clip: Clip }) {
  return (
    <div className="rc-actions" data-source={clip.sourceId}>
      <Handle p={p} clip={clip} />
      {clip.kind === "node" ? (
        <button onClick={() => readNode(p, clip.sourceId)}>打开阅读</button>
      ) : (
        <button onClick={() => p.open({ kind: "source", clip })}>查看出处</button>
      )}
      <button onClick={() => p.place(clip)}>放入画布</button>
      {(!p.data.reader || p.data.roles.length > 0) && (
        <button onClick={() => p.quote(clip)}>附到草稿</button>
      )}
    </div>
  )
}

function RecordLine({ p, clip, prefix }: { p: Port; clip: Clip; prefix?: string }) {
  return (
    <details data-record={clip.sourceId}>
      <summary>
        {prefix && <small>{prefix} · </small>}
        {clip.title}
      </summary>
      <p>{clip.text}</p>
      <small>{sourceLabel(p.data, clip)}</small>
      <Actions p={p} clip={clip} />
    </details>
  )
}

export function Info({ p, node, jump, context, close }: Panel & { node: ResearchNode }) {
  const clip = p.c.nodeClip(node)
  const article = node.reader && node.article ? articleLink(node.article) : node.article
  const events = p.c.events.filter((e) => e.questionId === node.id)
  const links = p.c.links.filter(
    (l) =>
      l.relation === "reference" && (l.to.questionId === node.id || l.from.questionId === node.id),
  )
  const kids = children(p.c, node.id)
  const participants = p.data.relations?.filter(
    (r) => r.kind === "participates" && r.nodeId === node.id,
  )
  return (
    <>
      <div className="rc-bar">
        <strong>{node.title}</strong>
        <Close close={close} />
      </div>
      <div className="rc-copy">
        <small>{sourceLabel(p.data, clip)}</small>
        {node.reader?.owner && <div>负责人 · {node.reader.owner}</div>}
        <p>{clip.text}</p>
        {article && p.openMarkdown && (
          <button onClick={() => p.openMarkdown?.(article)}>打开研究正文</button>
        )}
        <Actions p={p} clip={clip} />
        {participants?.map((relation) => (
          <div className="rc-participation" key={relation.projectId}>
            <strong>
              {p.c.nodes.get(relation.projectId)!.title} ·{" "}
              {node.status === "proposal" ? "拟议分工" : "参与说明"}
            </strong>
            <p>{relation.detail}</p>
            <small>{relation.source}</small>
          </div>
        ))}
        {!!kids.length && (
          <>
            <h4>下一级</h4>
            {kids.map((n) => (
              <button
                key={n.id}
                className="rc-jump"
                {...context(n, node.id)}
                onClick={() => jump(n.id, node.id)}
              >
                <span>
                  {n.status === "proposal" && <b className="rc-proposal">提议</b>}
                  {n.title}
                </span>
                <ChevronRight />
              </button>
            ))}
          </>
        )}
        {!!node.materialIds?.length && (
          <>
            <h4>材料与回交</h4>
            {node.materialIds.map((id) => (
              <RecordLine key={id} p={p} clip={p.c.materials.get(id)!} />
            ))}
          </>
        )}
        {!!events.length && (
          <>
            <h4>进展</h4>
            {events.map((e) => (
              <RecordLine
                key={e.id}
                p={p}
                prefix={(p.data.reader ? "承接顺序 " : "时段 ") + e.period}
                clip={p.c.eventClip(e)}
              />
            ))}
          </>
        )}
        {!!links.length && (
          <>
            <h4>旁证</h4>
            {links.map(({ from, to }) => {
              const incoming = to.questionId === node.id
              return (
                <RecordLine
                  key={JSON.stringify([from.id, to.id])}
                  p={p}
                  prefix={incoming ? to.title + " 引用" : from.title + " 用于"}
                  clip={p.c.eventClip(incoming ? from : to)}
                />
              )
            })}
          </>
        )}
      </div>
    </>
  )
}
