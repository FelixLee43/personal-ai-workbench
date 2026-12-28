import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react"
import { ArrowLeft, ArrowRight, Maximize, Minus, Plus, Undo2 } from "lucide-react"
import type { TimelinePaneProps } from "../contracts"
import { layout, studyTitle, timeline, type Step, type Group } from "./graph"
import { change, focus, initial, restore, toggle, type Frame, type Scene } from "./state"
import { useSize, useViewport } from "./viewport"
import { FlowMap } from "./Map"
import { Preview } from "./Preview"
import "../../research/research.css"
import "./timeline.css"

export function TimelinePane(props: TimelinePaneProps) {
  return <Pane key={props.viewId} {...props} />
}

function Pane(props: TimelinePaneProps) {
  const { data, reading, view, state, saveState, open } = props
  const follow = state.follow === true
  const lastReading = useRef("")
  const save = (next: Scene, enabled = follow) => saveState({ ...next, follow: enabled })
  const m = useMemo(() => timeline(data), [data])
  const p = { ...props, c: m.c }
  const scene = useMemo(() => restore(m, state, view.revealId), [m, state, view.revealId])
  const { current: f, before, undo } = scene
  const { ref, w } = useSize()
  const { study, focus: scope, folded, compact } = f
  const d = useMemo(
    () => layout(m, { study, focus: scope, folded, compact }, w),
    [m, study, scope, folded, compact, w],
  )
  const selected = f.selected ? m.steps.get(f.selected) : undefined
  const group = selected && m.byEvent.get(selected.event.id)
  const article = study && m.c.nodes.get(study)
  const [full, setFull] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; s: Step } | null>(null)
  const context = useRef<HTMLDivElement>(null)
  function patch(delta: Partial<Frame>) {
    save({ ...scene, current: { ...f, ...delta } })
  }
  const pos = reading.position
  const event =
    pos?.eventId && m.steps.get(pos.eventId)?.study.id === pos.studyId ? pos.eventId : undefined
  const anchor = follow && study === pos?.studyId ? event : undefined
  const vp = useViewport(
    d,
    f.camera,
    d.exposed.get(f.selected ?? anchor ?? ""),
    !!scope,
    (camera) => patch({ camera }),
  )
  const { camera, zoom, stage } = vp
  const z = camera.z
  const width = Math.max(d.width, (vp.w - vp.left * 2) / z)
  const height = d.height
  const level = d.rows.every((row) => row.collapsed)
    ? "groups"
    : d.rows.some((row) => row.collapsed)
      ? "custom"
      : !compact.length
        ? "events"
        : compact.length === m.runs.length
          ? "branches"
          : "custom"
  function depth(value: string) {
    save(
      change(scene, {
        folded: value === "groups" ? d.rows.map((row) => row.group.id) : [],
        compact: value === "branches" ? m.runs.map((s) => s.event.id) : [],
      }),
    )
  }
  function fold(g: Group) {
    const row = d.rows.find((r) => r.group === g)!
    save(
      change(scene, {
        folded: toggle(folded, g.id),
        camera: { x: 0, y: Math.min(stage.ref.current!.scrollTop, row.y * z), z },
      }),
    )
  }
  function toggleRun(s: Step) {
    save(change(scene, { compact: toggle(compact, s.event.id), camera }))
  }
  function focusOn(g: Group, id: string | null = null) {
    setFull(false)
    save(focus(scene, g, id))
  }
  function inspect(s: Step, locate = false) {
    const id = s.event.id,
      box = d.exposed.get(id)
    if (box) {
      if (locate || id !== f.selected)
        patch({ selected: id, camera: locate || !vp.visible(box) ? vp.locate(box) : camera })
      return
    }
    // A deliberate step to an unexposed predecessor can expand that run.
    // Unrelated evidence is always inspected in its own component.
    const g = m.byEvent.get(id)!
    if (g !== group) return focusOn(g, id)
    save(
      change(scene, {
        selected: id,
        folded: folded.filter((v) => v !== g.id),
        compact: compact.filter((v) => v !== s.run[0].event.id),
      }),
    )
  }
  function locateSelected(s: Step) {
    setFull(false)
    inspect(s, true)
  }
  function read(s: Step) {
    open({ kind: "read", nodeId: s.study.id, eventId: s.event.id })
  }
  function showMenu(e: MouseEvent, s: Step) {
    e.preventDefault()
    e.stopPropagation()
    const r = ref.current!.getBoundingClientRect()
    setMenu({
      x: Math.max(0, Math.min(r.width - 152, e.clientX - r.left)),
      y: Math.max(0, Math.min(r.height - 155, e.clientY - r.top)),
      s,
    })
  }
  function dismiss() {
    setFull(false)
    patch({ selected: null })
  }
  // Move this tab once per reading change. Pan and zoom remain manual between changes.
  useLayoutEffect(() => {
    if (!follow || !pos || !w || !vp.h) {
      lastReading.current = ""
      return
    }
    const node = m.c.nodes.get(pos.studyId)
    if (!node || node.reader?.navigation) return
    const key = JSON.stringify([pos.viewId, pos.studyId, event])
    if (lastReading.current === key) return
    lastReading.current = key
    const same = study === pos.studyId
    if (same && !event && !scope) return
    const step = event ? m.steps.get(event) : undefined
    const branch = event ? m.byEvent.get(event) : undefined
    const next = same ? f : initial(m, pos.studyId)
    setFull(false)
    setMenu(null)
    save({
      current: {
        ...next,
        study: pos.studyId,
        focus: null,
        selected: null,
        folded: next.folded.filter((id) => id !== branch?.id),
        compact: next.compact.filter((id) => id !== step?.run[0].event.id),
        camera:
          same && event && d.exposed.has(event) && !scope ? vp.locate(d.exposed.get(event)) : null,
      },
      before: null,
      undo: [],
    })
  }, [follow, pos?.viewId, pos?.studyId, event, !!w, !!vp.h])
  const hint = pos?.eventId && d.exposed.get(pos.eventId)
  const readingId =
    hint && !full && hint.steps[0].study.id === pos.studyId && vp.visible(hint)
      ? pos.eventId
      : undefined

  return (
    <div
      ref={ref}
      className="st-pane"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return
        if (menu) setMenu(null)
        else if (full) setFull(false)
        else if (selected) dismiss()
      }}
    >
      <div className="st-bar st-tools">
        {before ? (
          <button
            className="st-return"
            onClick={() => {
              setFull(false)
              save({ ...before, before: null })
            }}
          >
            <ArrowLeft />
            返回
          </button>
        ) : (
          <select
            aria-label="研究范围"
            value={study ?? ""}
            title={article ? article.title : "全部研究"}
            onChange={(e) => {
              setFull(false)
              save(change(scene, initial(m, e.target.value || null)), false)
            }}
          >
            <option value="">全部研究</option>
            {data.nodes
              .filter((n) => !n.reader?.navigation)
              .map((n) => (
                <option key={n.id} value={n.id} title={n.title}>
                  {studyTitle(n)}
                </option>
              ))}
          </select>
        )}
        <button
          className="st-follow"
          type="button"
          role="switch"
          aria-checked={follow}
          aria-label="跟随正文"
          title="跟随当前阅读的研究和小节，手动切换研究范围时关闭"
          onClick={() => save({ ...scene, current: { ...f, camera } }, !follow)}
        >
          跟随正文
        </button>
        {!!d.rows.length && (
          <select aria-label="展开层级" value={level} onChange={(e) => depth(e.target.value)}>
            <option value="groups">脉络概览</option>
            <option value="branches">展开分支</option>
            <option value="events">全部事件</option>
            {level === "custom" && (
              <option value="custom" disabled>
                逐组展开
              </option>
            )}
          </select>
        )}
        <button
          title="撤销层级或范围"
          aria-label="撤销层级"
          disabled={!undo.length}
          onClick={() => {
            setFull(false)
            save({ ...scene, current: undo.at(-1)!, undo: undo.slice(0, -1) })
          }}
        >
          <Undo2 />
        </button>
        {!!d.count && (
          <div className="st-zoom st-push">
            <button aria-label="缩小" title="缩小" onClick={() => zoom(1 / 1.2)}>
              <Minus />
            </button>
            <button title="恢复原大" aria-label="恢复原大" onClick={() => zoom(1 / z)}>
              {Math.round(z * 100)}%
            </button>
            <button aria-label="放大" title="放大" onClick={() => zoom(1.2)}>
              <Plus />
            </button>
            <button
              title="全图"
              aria-label="全图"
              onClick={() => patch({ camera: { x: 0, y: 0, z: vp.fit } })}
            >
              <Maximize />
            </button>
          </div>
        )}
      </div>
      <div className="st-body">
        <div className="st-stage" inert={full} {...stage} tabIndex={0} aria-label="研究发展脉络">
          {d.count ? (
            <div
              className="st-surface"
              style={{
                width: width * z,
                height: height * z,
                marginLeft: vp.left,
                marginTop: vp.top,
              }}
            >
              <div className="st-world" style={{ width, height, transform: "scale(" + z + ")" }}>
                <FlowMap
                  p={p}
                  drawing={d}
                  frame={f}
                  reading={readingId}
                  width={Math.min(width, vp.w / z)}
                  offset={camera.x / z}
                  fold={fold}
                  toggleRun={toggleRun}
                  focus={(g) => focusOn(g, group === g ? f.selected : null)}
                  inspect={inspect}
                  open={read}
                  menu={showMenu}
                />
              </div>
            </div>
          ) : (
            <div className="st-empty" role="status">
              {article && (
                <strong>
                  {article.status === "proposal" && "提议 · "}
                  {article.title}
                </strong>
              )}
              尚未登记沿革
              {article && (
                <button onClick={() => open({ kind: "read", nodeId: article.id })}>阅读正文</button>
              )}
            </div>
          )}
        </div>
        {selected && group && (
          <Preview
            p={p}
            m={m}
            step={selected}
            locate={() => locateSelected(selected)}
            focus={scope ? undefined : () => focusOn(group, selected.event.id)}
            showReferences={f.references}
            inspect={(s) => inspect(s, true)}
            close={dismiss}
            full={full}
            expand={() => setFull(!full)}
          />
        )}
      </div>
      {!!d.count && (
        <div className="st-caption">
          {!window.researchHeader && (
            <>
              <span title="当前范围含折叠的事件和承接">共 {d.count} 项</span>
              <span className="st-key">
                <ArrowRight />
                承接 {d.total}
              </span>
              {!!d.cross && <span>跨篇 {d.cross}</span>}
            </>
          )}
          {!!(m.references.length || selected?.event.reader?.missingReferences?.length) && (
            <button
              title="只连接均已展开的旁证端点"
              aria-pressed={f.references}
              onClick={() => patch({ references: !f.references })}
            >
              旁证 {m.references.length || "未收录"}
            </button>
          )}
          {!window.researchHeader && (
            <span className="st-note">
              {d.rows.length} 组 · {d.singles.length} 独立
            </span>
          )}
          <span className="st-help st-push">拖动平移 · 滚轮缩放 · 双击打开正文</span>
        </div>
      )}
      {menu && (
        <div
          role="menu"
          className="st-menu"
          ref={context}
          style={{ left: menu.x, top: menu.y }}
          onBlur={(e) => {
            if (!context.current?.contains(e.relatedTarget)) setMenu(null)
          }}
          onClick={() => setMenu(null)}
        >
          <button role="menuitem" autoFocus onClick={() => read(menu.s)}>
            打开正文
          </button>
          {!scope && (
            <button
              role="menuitem"
              onClick={() => focusOn(m.byEvent.get(menu.s.event.id)!, menu.s.event.id)}
            >
              聚焦这组
            </button>
          )}
          <button role="menuitem" onClick={() => p.place(m.c.eventClip(menu.s.event))}>
            放入画布
          </button>
          {!!data.roles.length && (
            <button role="menuitem" onClick={() => p.quote(m.c.eventClip(menu.s.event))}>
              引用
            </button>
          )}
        </div>
      )}
    </div>
  )
}
