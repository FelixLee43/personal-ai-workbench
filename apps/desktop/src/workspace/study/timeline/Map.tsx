import { useId, type MouseEvent } from "react"
import { ChevronDown, ChevronRight, Focus, GitFork, GitMerge, Layers, Rows3 } from "lucide-react"
import { Handle, type Port } from "../../research/Read"
import { studyTitle, type Drawing, type Group, type Step } from "./graph"
import type { Frame } from "./state"

type Props = {
  p: Port
  drawing: Drawing
  frame: Frame
  reading?: string
  width: number
  offset: number
  fold: (g: Group) => void
  toggleRun: (s: Step) => void
  focus: (g: Group) => void
  inspect: (s: Step) => void
  open: (s: Step) => void
  menu: (e: MouseEvent, s: Step) => void
}

function Arrows({ drawing, frame }: Pick<Props, "drawing" | "frame">) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "")
  return (
    <svg className="st-arrows" aria-hidden="true">
      <defs>
        <marker
          id={id}
          orient="auto"
          markerWidth="10"
          markerHeight="10"
          markerUnits="userSpaceOnUse"
          viewBox="0 0 6 6"
          refX="5"
          refY="3"
        >
          <path fill="var(--aw-flow)" d="M0 0L6 3L0 6Z" />
        </marker>
      </defs>
      {[...drawing.edges, ...(frame.references ? drawing.references : [])].map(
        ({ from, to, path }, i) => {
          const ref = i >= drawing.edges.length
          const active = frame.selected === from.event.id || frame.selected === to.event.id
          return (
            <path
              key={i}
              d={path}
              fill="none"
              data-from={from.event.id}
              data-to={to.event.id}
              className={ref ? "st-reference" : "st-arrow"}
              strokeWidth={active ? 2.6 : 1.8}
              markerEnd={ref ? undefined : "url(#" + id + ")"}
            >
              <title>
                {from.event.title}
                {ref ? " · 旁证 · " : " → "}
                {to.event.title}
              </title>
            </path>
          )
        },
      )}
    </svg>
  )
}

export function FlowMap({
  p,
  drawing,
  frame,
  reading,
  width,
  offset,
  fold,
  toggleRun,
  focus,
  inspect,
  open,
  menu,
}: Props) {
  const { cardWidth, cardHeight } = drawing
  return (
    <>
      <Arrows drawing={drawing} frame={frame} />
      {drawing.rows.map(({ group: g, y, collapsed }) => {
        const name = g.studies.map(studyTitle).join(" / ")
        return (
          <div
            className="st-row"
            key={g.id}
            style={{ top: y, width, left: offset }}
            data-group={g.id}
          >
            {!frame.focus && (
              <button
                onClick={() => focus(g)}
                title={"聚焦这组 · " + name}
                aria-label={"聚焦 " + name}
              >
                <Focus />
              </button>
            )}
            <button
              className="st-name"
              aria-expanded={!collapsed}
              onClick={() => fold(g)}
              title={g.studies.map((s) => s.title).join(" / ")}
            >
              {collapsed ? <ChevronRight /> : <ChevronDown />}
              <strong>{name}</strong>
            </button>
            <span>{g.steps.length} 项</span>
            {g.forks > 0 && (
              <span>
                <GitFork />
                {g.forks} 分叉
              </span>
            )}
            {g.joins > 0 && (
              <span>
                <GitMerge />
                {g.joins} 汇合
              </span>
            )}
            {collapsed && <span className="st-summary">{g.steps[0].event.title}</span>}
          </div>
        )
      })}
      {!!drawing.singles.length && (
        <div className="st-row" style={{ top: drawing.singleTop, width, left: offset }}>
          <Rows3 />
          <strong>独立记录</strong>
          <span>{drawing.singles.length} 项</span>
        </div>
      )}
      {drawing.boxes.map(({ x, y, steps }) => {
        const s = steps[0],
          { event: e, study } = s
        const active = e.id === frame.selected
        const junction = s.next.length > 1 || s.prev.length > 1
        const style = { left: x, top: y, width: cardWidth, height: cardHeight }
        if (steps.length > 1)
          return (
            <button
              key={e.id}
              className="st-box st-run"
              style={style}
              onClick={() => toggleRun(s)}
              data-run={e.id}
              aria-expanded="false"
              title={steps.map((t) => t.event.title).join(" → ")}
            >
              <small>
                <Layers />
                <span>{studyTitle(study)}</span>展开 {steps.length} 项
              </small>
              <b>{e.title}</b>
            </button>
          )
        const lit = reading === e.id
        return (
          <div
            className="st-box"
            key={e.id}
            style={style}
            data-event={e.id}
            data-selected={active || undefined}
            data-reading={lit || undefined}
            data-junction={junction || undefined}
            onContextMenu={(ev) => menu(ev, s)}
          >
            <button
              className="st-node"
              aria-pressed={active}
              aria-current={lit ? "location" : undefined}
              onDoubleClick={() => open(s)}
              onClick={() => inspect(s)}
              title={study.title + " · " + e.title + "\n" + e.detail}
            >
              <small>
                {s.prev.length > 1 && <GitMerge aria-label="汇合" />}
                {s.next.length > 1 && <GitFork aria-label="分叉" />}
                <span>{studyTitle(study)}</span>
              </small>
              <b>{e.title}</b>
            </button>
            <Handle p={p} clip={p.c.eventClip(e)} />
            {s.run.length > 1 && s.run[0] === s && (
              <button
                className="st-collapse"
                title={"收起连续 " + s.run.length + " 项"}
                aria-expanded="true"
                aria-label={"收起连续 " + s.run.length + " 项"}
                onClick={() => toggleRun(s)}
              >
                <Layers />
              </button>
            )}
          </div>
        )
      })}
    </>
  )
}
