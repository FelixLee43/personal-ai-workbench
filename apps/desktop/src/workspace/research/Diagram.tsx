import { useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { graph, layout, roots, descendants, type Item, type Frame, type Model } from "./graph"
import { Handle, Passage, Relations, type Port } from "./Read"
import { eventName } from "./labels"
import type { Fields } from "../api"

type Scene = { current: Frame; undo: Frame[]; before: { current: Frame; undo: Frame[] } | null }
function restore(state: Fields, m: Model, reveal?: string): Scene {
  function valid(f: Frame) {
    return (
      f &&
      Number.isInteger(f.from) &&
      !!m.names[f.from] &&
      Array.isArray(f.open) &&
      f.open.every((id) => m.items.has(id)) &&
      (f.scope === null || m.items.has(f.scope)) &&
      (f.selected === null || m.items.has(f.selected)) &&
      (f.camera === null ||
        (f.camera && [f.camera.x, f.camera.y, f.camera.z].every(Number.isFinite) && f.camera.z > 0))
    )
  }
  const s = state as Scene
  const ok = (x: Pick<Scene, "current" | "undo">) =>
    x && valid(x.current) && Array.isArray(x.undo) && x.undo.every(valid)
  return ok(s) && (s.before === null || ok(s.before))
    ? s
    : { current: m.initial(reveal), undo: [], before: null }
}

export function Diagram({ p, time, reveal }: { p: Port; time: boolean; reveal?: string }) {
  const m = useMemo(() => graph(p.c, time), [p.c, time])
  const target = time && reveal && !p.c.byEvent.has(reveal) && p.c.nodes.get(reveal)
  const noHistory =
    target && !p.c.events.some((e) => p.c.path(p.c.nodes.get(e.questionId)!).includes(target))
  if (!m.items.size || noHistory)
    return (
      <div className="rs-diagram rs-empty" role="status">
        {target && <strong>{target.title}</strong>}
        <p>{time ? "尚未登记进展" : "尚未登记研究内容"}</p>
        {target && (
          <button onClick={() => p.open({ kind: "read", nodeId: target.id })}>阅读正文</button>
        )}
      </div>
    )
  return <Drawing p={p} m={m} reveal={reveal} />
}

function Drawing({ p, m, reveal }: { p: Port; m: Model; reveal?: string }) {
  const { time } = m
  const scene = useMemo(() => restore(p.state, m, reveal), [p.state, m, reveal])
  const { current: f, undo, before } = scene
  const stage = useRef<HTMLDivElement>(null)
  const [size, resize] = useState({ w: 1, h: 1 })
  useLayoutEffect(() => {
    const el = stage.current!
    const observe = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight) resize({ w: el.clientWidth, h: el.clientHeight })
    })
    observe.observe(el)
    return () => observe.disconnect()
  }, [])
  const drawing = useMemo(() => layout(m, f), [m, f])
  const { width, height, edges, boxes, last } = drawing
  const [references, showReferences] = useState(true)
  const scale = Math.min(1, size.w / width, size.h / height)
  const camera = f.camera ?? {
    x: (size.w - width * scale) / 2,
    y: (size.h - height * scale) / 2,
    z: scale,
  }
  const marker = useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const selected = f.selected ? m.items.get(f.selected) : null
  const scope = f.scope ? m.items.get(f.scope) : null
  const branch = selected?.children.length
    ? selected
    : selected?.parent
      ? m.items.get(selected.parent)
      : null
  function save(next: Scene) {
    if (JSON.stringify(next) !== JSON.stringify(scene)) p.saveState(next)
  }
  function patch(change: Partial<Frame>) {
    save({ ...scene, current: { ...f, ...change } })
  }
  function change(delta: Partial<Frame>, anchor?: Item) {
    const next = { ...f, selected: null, camera: null, ...delta }
    if (anchor && f.camera) {
      const a = boxes.find((b) => b.n === anchor),
        b = layout(m, next).boxes.find((b) => b.n === anchor)
      if (a && b)
        next.camera = {
          ...camera,
          x: camera.x + (a.x - b.x) * camera.z,
          y: camera.y + (a.y - b.y) * camera.z,
        }
    }
    const old = { current: { ...f, selected: null }, undo }
    if (delta.scope && !scope) save({ current: next, before: old, undo: [] })
    else if (JSON.stringify(old.current) !== JSON.stringify(next))
      save({ current: next, before, undo: [...undo, old.current].slice(-30) })
    else patch({ selected: null })
  }
  function expand(n: Item, all = false) {
    const open = new Set(f.open)
    if (all)
      descendants(n)
        .filter((a) => a.children.length)
        .forEach((a) => open.add(a.id))
    else if (open.has(n.id)) descendants(n).forEach((a) => open.delete(a.id))
    else open.add(n.id)
    change({ open: [...open] }, n)
  }
  function depth(level: number) {
    change({
      open: roots(m, f)
        .flatMap(descendants)
        .filter((n) => n.level < level && n.children.length)
        .map((n) => n.id),
    })
  }
  function zoom(amount: number, x = size.w / 2, y = size.h / 2) {
    const z = Math.max(Math.min(scale, 0.08), Math.min(4, camera.z * amount))
    patch({
      camera: { x: x + ((camera.x - x) * z) / camera.z, y: y + ((camera.y - y) * z) / camera.z, z },
    })
  }
  const minimum = scope?.level ?? 0
  const names = useMemo(() => {
    if (!scope || !p.data.reader || time) return m.names
    const end = descendants(scope).reduce((max, n) => Math.max(max, n.level), scope.level)
    return m.names.slice(0, end + 1)
  }, [scope, m, p.data.reader, time])
  return (
    <div className="rs-diagram">
      <div className="rs-tools rs-row">
        {before && <button onClick={() => save({ ...before, before: null })}>← 返回全图</button>}
        <select
          aria-label="起始层级"
          value={f.from}
          onChange={(e) => change({ from: Number(e.target.value), open: [] })}
        >
          {names.map(
            (v, i) =>
              i >= minimum && (
                <option key={v} value={i}>
                  从{v}开始
                </option>
              ),
          )}
        </select>
        {f.from < names.length - 1 && (
          <>
            <select
              aria-label="统一展开到"
              value={last}
              onChange={(e) => depth(Number(e.target.value))}
            >
              <option disabled value={-1}>
                逐支展开
              </option>
              {names.map(
                (v, i) =>
                  i >= f.from && (
                    <option key={v} value={i}>
                      展开至{v}
                    </option>
                  ),
              )}
            </select>
            <button onClick={() => depth(f.from)}>收至{names[f.from]}</button>
          </>
        )}
        <button
          disabled={!undo.length}
          aria-label="撤销层级"
          title="撤销层级"
          onClick={() => save({ current: undo.at(-1)!, undo: undo.slice(0, -1), before })}
        >
          ↶
        </button>
        <div className="rs-row rs-zoom">
          <button aria-label="缩小" onClick={() => zoom(1 / 1.2)}>
            −
          </button>
          {Math.round(camera.z * 100)}%
          <button aria-label="放大" onClick={() => zoom(1.2)}>
            ＋
          </button>
          <button onClick={() => patch({ camera: null })}>全图</button>
        </div>
      </div>
      <div
        className={time ? "rs-stage rs-flow" : "rs-stage"}
        ref={stage}
        onWheel={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top)
        }}
        onPointerDown={(e) => {
          if (e.button || !e.isPrimary || (e.target as Element).closest("button")) return
          drag.current = { id: e.pointerId, x: e.clientX - camera.x, y: e.clientY - camera.y }
          e.currentTarget.setPointerCapture(e.pointerId)
          if (selected) patch({ selected: null })
        }}
        onPointerMove={(e) => {
          const a = drag.current
          if (a?.id === e.pointerId)
            patch({ camera: { x: e.clientX - a.x, y: e.clientY - a.y, z: camera.z } })
        }}
        onLostPointerCapture={() => (drag.current = null)}
      >
        {!boxes.length && <p className="rs-empty">这一层及以下没有研究条目，请调整起始层级。</p>}
        <div
          className="rs-world"
          style={{
            width,
            height,
            transform: `translate(${camera.x}px,${camera.y}px) scale(${camera.z})`,
          }}
        >
          <svg width={width} height={height}>
            <defs>
              <marker id={marker} orient="auto" markerWidth="6" markerHeight="6" refX="5" refY="3">
                <path fill="#246d65" d="M0 0L6 3L0 6Z" />
              </marker>
            </defs>
            {edges.map((e, i) => (
              <path
                key={i}
                className={"rs-edge" + (time ? (e.ref ? " rs-reference" : " rs-spine") : "")}
                visibility={e.ref && !references ? "hidden" : undefined}
                d={e.path}
                stroke={time ? (e.ref ? "#ad622c" : "#246d65") : "#719498"}
                strokeDasharray={e.ref ? "4 5" : undefined}
                markerEnd={time && !e.ref ? "url(#" + marker + ")" : undefined}
              >
                <title>{e.label}</title>
              </path>
            ))}
          </svg>
          {boxes.map(({ n, x, y, w, h, bar }) => {
            const opened = f.open.includes(n.id)
            return (
              <div
                key={n.id}
                data-item={n.id}
                className={"rs-box" + (bar ? " rs-bar" : "") + (selected === n ? " rs-active" : "")}
                style={{
                  left: x,
                  top: y,
                  width: w,
                  height: h,
                  borderLeftColor: m.colors.get(n.project),
                }}
              >
                {n.clip && <Handle p={p} clip={n.clip} />}
                <button
                  className="rs-label"
                  title={
                    [n.info, n.title].filter(Boolean).join(" · ") +
                    (time
                      ? (p.data.reader ? " ／ 承接顺序 " : " ／ 时段 ") +
                        n.first +
                        (n.first === n.last ? "" : "–" + n.last)
                      : "")
                  }
                  onClick={() => patch({ selected: n.id })}
                >
                  {n.info && (
                    <small>{bar ? m.names[n.level] + " · " + n.members[0].title : n.info}</small>
                  )}
                  {!bar && <span>{n.shortTitle ?? n.title}</span>}
                </button>
                {!!n.children.length && (
                  <button
                    aria-label={(opened ? "收起" : "展开") + (time ? n.info : n.title)}
                    aria-expanded={opened}
                    onClick={() => expand(n)}
                  >
                    {opened ? "−" : "＋"}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </div>
      <div className="rs-caption">
        {time ? (
          <>
            <span className="rs-key" title="实线箭头表示判断或工作沿此推进">
              脉络线 →
            </span>
            {p.c.links.some((link) => link.relation === "reference") && (
              <button
                className="rs-link-toggle"
                aria-pressed={references}
                title="显示或隐藏联系线，不改变节点位置"
                onClick={() => showReferences((v) => !v)}
              >
                联系线{references ? "" : "（已隐藏）"}
              </button>
            )}
            <span>
              {scope
                ? "只看 " + scope.title
                : (p.data.schema === 2 ? "全部研究 · " : "") +
                  p.c.events.length +
                  " 次进展 · " +
                  p.c.links.length +
                  " 条关系"}
            </span>
          </>
        ) : scope ? (
          "只看 " + scope.title
        ) : p.data.reader ? (
          "仅显示正式归属 · 点节点查看正文"
        ) : (
          "点节点查看正文 · 拖动空白平移"
        )}
      </div>
      {selected && (
        <div className="rs-inspector" key={selected.id}>
          <div className="rs-row rs-sticky">
            <button aria-label="关闭详情" onClick={() => patch({ selected: null })}>
              ×
            </button>
            {branch && branch !== scope && (
              <button
                onClick={() => change({ scope: branch.id, from: branch.level, open: [branch.id] })}
              >
                {branch === selected ? "只看这支" : "只看所属分支"}
              </button>
            )}
            {!!selected.children.length && (
              <>
                <button onClick={() => expand(selected, true)}>展开全部下级</button>
                <button
                  onClick={() =>
                    change({ open: f.open.filter((id) => m.items.get(id)!.level < selected.level) })
                  }
                >
                  全图收至{m.names[selected.level]}
                  {(!p.data.reader || time) && "层"}
                </button>
              </>
            )}
            {!time && (
              <button onClick={() => p.open({ kind: "read", nodeId: selected.id })}>
                阅读正文
              </button>
            )}
          </div>
          {selected.clip ? (
            <Passage p={p} clip={selected.clip} />
          ) : (
            <>
              <strong>
                {selected.info} · {selected.title}
              </strong>
              {selected.members.map((e) => (
                <div key={e.id} className="rs-row">
                  {p.data.reader ? "承接顺序 " : "时段 "}
                  {e.period}
                  <button onClick={() => p.open({ kind: "source", clip: p.c.eventClip(e) })}>
                    {eventName(p.c, e)}
                  </button>
                </div>
              ))}
            </>
          )}
          {time && <Relations p={p} ids={new Set(selected.members.map((e) => e.id))} />}
        </div>
      )}
    </div>
  )
}
