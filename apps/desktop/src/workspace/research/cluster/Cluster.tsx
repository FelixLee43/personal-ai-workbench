import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from "react"
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Minus,
  Plus,
  Scan,
  Search,
  SlidersHorizontal,
} from "lucide-react"
import type { ClusterChange, ClusterMarks, ResearchNode } from "../../api"
import { useObjectControls } from "../../ObjectMenu"
import { applyClusterChanges } from "../../clusterState"
import { markIds, markKey } from "../data"
import type { Port } from "../Read"
import {
  arrange,
  children,
  clamp,
  destination,
  fit,
  metrics,
  restore,
  starName,
  stars,
  zoomAt,
  type Camera,
  type Frame,
} from "./scene"
import { Close, densities, Density, Find, Info } from "./Panels"
import { Sky, Starlight, DayStar } from "./Sky"
import { RegionLayer, starTone } from "./RegionLayer"
import { useGestures, useSize, useTravel } from "./useSky"
import "./cluster.css"

const colors = ["#82efdc", "#93bcff", "#ffd09b", "#c2a8ff"]
const day = ["#007e79", "#2069a9", "#a16125", "#8051ad"]
type Location = Camera & Pick<Frame, "scope" | "viaProjectId">
type Menu = "find" | "settings" | null

export function Cluster({ p, reveal }: { p: Port; reveal?: string }) {
  const { c, cluster } = p
  const [local, setLocal] = useState<ClusterMarks>({})
  const marks = cluster?.marks ?? local
  // Initial centering is one-shot. Another tab moving the target must not pan this tab.
  const [initialMarks] = useState(marks)
  const via = p.view.kind === "cluster" ? p.view.viaProjectId : undefined
  const frame = restore(
    c,
    p.state,
    initialMarks,
    cluster?.projectId,
    reveal,
    via,
    p.view.kind === "cluster" && p.view.locateOnly,
  )
  const { scope, selected, density, viaProjectId } = frame
  const current = scope ? c.nodes.get(scope)! : null
  const path = current ? c.path(current) : []
  const [menu, show] = useState<Menu>(null)
  const info = !menu && selected && c.nodes.get(selected)
  const [past, remember] = useState<Location[]>([])
  const stage = useRef<HTMLDivElement>(null)
  const [light, setLight] = useState(false)
  useLayoutEffect(() => {
    const root = stage.current?.closest<HTMLElement>("[data-aw-theme]")
    if (!root) return
    const update = () => setLight(root.dataset.awTheme === "light")
    update()
    const watch = new MutationObserver(update)
    watch.observe(root, { attributes: true, attributeFilter: ["data-aw-theme"] })
    return () => watch.disconnect()
  }, [])
  const pop = useRef<HTMLDivElement>(null)
  const size = useSize(stage)
  const m = useMemo(() => metrics(size), [size])
  const [ideas, showIdeas] = useState(!window.researchHeader)
  const baseLayer = useMemo(() => stars(c, scope, marks), [c, scope, marks])
  const isIdea = (n: { status?: string }) => n.status === "proposal"
  const available = baseLayer.some(
    (s) => isIdea(s.node) || s.kids.some(isIdea) || s.candidates.some(isIdea),
  )
  const included = ideas || !!(info && isIdea(info)) || baseLayer.every((s) => isIdea(s.node))
  const layer = useMemo(
    () =>
      included
        ? baseLayer
        : baseLayer
            .filter((s) => !isIdea(s.node))
            .map((s) => ({
              ...s,
              kids: s.kids.filter((k) => !isIdea(k)),
              candidates: s.candidates.filter((k) => !isIdea(k)),
            })),
    [baseLayer, included],
  )
  const scene = useMemo(() => arrange(layer, density, m), [layer, density, m])
  const travel = useTravel(stage, scope, frame.motion, size)

  // A promoted heading may have been entered from the sky or its own parent.
  const promoted = current && c.data.sky && children(c, null).includes(current)
  const up =
    viaProjectId ??
    (promoted && past.at(-1)?.scope !== current.parentId ? null : (current?.parentId ?? null))
  const keyFor = (id: string, parent = scope) => markKey(c.data, parent, id)
  function update(changes: ClusterChange[], parent = scope) {
    const batch = changes.map((change) => ({ ...change, nodeId: keyFor(change.nodeId, parent) }))
    if (cluster) cluster.updateMarks(batch)
    else setLocal((old) => applyClusterChanges(old, batch, markIds(c.data)))
  }
  const gestures = useGestures(stage, m, frame, layer, p.saveState, update, travel.stop)
  const controls = useObjectControls(p, (id, parent) => ({
    mark: marks[keyFor(id, parent)],
    update: (changes) => update(changes, parent),
  }))
  const { x, y, zoom } = gestures.camera
  function change(patch: Partial<Frame>) {
    gestures.cancel()
    gestures.clearWheel()
    p.saveState({ ...frame, x, y, zoom, ...patch })
  }
  function close() {
    show(null)
    if (selected) change({ selected: null })
    const origin = stage.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    ;(origin ?? stage.current)?.focus({ preventScroll: true })
  }
  function toggle(name: Menu) {
    travel.stop()
    if (menu === name) close()
    else show(name)
  }
  function inspect(id: string) {
    travel.stop()
    show(null)
    change({ selected: id })
  }
  function starControls(node: ResearchNode, parent: string | null, group: boolean) {
    const context = controls.context(node, parent)
    const activate = () => (group ? jump(node.id, parent) : controls.read(node.id))
    const active = info && info.id === node.id
    return {
      ...context,
      "aria-pressed": !!active,
      "aria-keyshortcuts": "Space Enter Shift+F10",
      onClick: (e: MouseEvent<HTMLButtonElement>) =>
        controls.click(e, () => inspect(node.id), activate),
      onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
        if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return
        if (e.key === "Enter") {
          e.preventDefault()
          if (!e.repeat) activate()
        } else if (e.key === "Tab" && active && !e.shiftKey) {
          e.preventDefault()
          pop.current?.querySelector("button")?.focus()
        } else context.onKeyDown(e)
      },
    }
  }
  function jump(id: string | null, from = scope) {
    const next = destination(c, id, marks, from)
    show(null)
    if (scope !== next.scope) {
      remember([...past.slice(-29), { scope, viaProjectId, x, y, zoom }])
      travel.prepare()
    } else if (next.selected) {
      const position = layer.find((s) => s.node.id === next.selected)?.position
      if (!position) return controls.read(next.selected)
      const visible =
        Math.abs(position.x - x) * zoom < 0.4 && Math.abs(position.y - y) * zoom < 0.37
      Object.assign(next, visible ? { x, y, zoom } : { ...position, zoom })
    }
    change(next)
    stage.current?.focus({ preventScroll: true })
  }
  function back() {
    if (menu || selected) return close()
    if (!current && !past.length) return
    const prev = past.at(-1) ?? destination(c, up, marks)
    remember(past.slice(0, -1))
    travel.prepare()
    change({ ...prev, selected: null })
    stage.current?.focus({ preventScroll: true })
  }
  function magnify(value?: number) {
    travel.stop()
    change(value ? zoomAt({ x, y, zoom }, value) : fit(layer))
  }
  function setDensity(value: Frame["density"]) {
    travel.stop()
    change({ density: value })
  }
  const tiny = m.w < 320

  const canGoBack = !!(past.length || scope)
  const scale = clamp(layer.length >= 4 && zoom < 1 ? zoom : zoom ** 0.58, 0.35, 1.32)

  // Leave the selected target reachable even after the user has read the preview.
  function infoSide() {
    if (!info) return
    for (const s of scene) {
      const peek = s.previews.find((v) => v.child.id === info.id)
      if (!peek && s.node.id !== info.id) continue
      if (m.w >= 480) return (s.position.x - x) * m.w + (peek?.dx ?? 0) > 0 ? "left" : "right"
      const dy = ((s.position.y - y) * m.h + (peek?.dy ?? 0)) * zoom - m.lift
      return dy > 0 ? "top" : "bottom"
    }
  }
  const sky = !current ? c.data.sky : undefined
  return (
    <div
      className="rs-cluster"
      role="region"
      aria-label="科研星团"
      data-scope={scope ?? ""}
      data-motion={frame.motion}
      data-crowded={layer.length >= 4}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey)
          return
        if (e.key === "Escape") {
          if ((e.target as Element).closest(".rs-handle")) return
          if (!gestures.cancel() && !travel.stop()) {
            if (!menu && !selected && !canGoBack) return
            back()
          }
        } else if ((e.target as Element).closest("input,textarea,select,[contenteditable=true]"))
          return
        else if (e.key === "/") toggle("find")
        else if (e.key === "+" || e.key === "=") magnify(zoom * 1.2)
        else if (e.key === "-") magnify(zoom / 1.2)
        else if (e.key === "0") magnify()
        else if (e.key === "Backspace" && (canGoBack || menu || selected)) back()
        else return
        e.preventDefault()
      }}
    >
      <Sky {...size} light={light} />
      {controls.menu}
      <div className="rc-top">
        {canGoBack && (
          <button className="rc-icon" title="返回" aria-label="返回" onClick={back}>
            <ArrowLeft />
          </button>
        )}
        <div className="rc-location">
          <div className="rc-path">
            {!!current && !tiny && (
              <>
                <button onClick={() => jump(null)}>总目录</button>
                <ChevronRight />
              </>
            )}
            {m.w >= 540 &&
              path.slice(0, -1).map((n) => (
                <span key={n.id}>
                  <button onClick={() => jump(n.id)}>{starName(n)}</button>
                  <ChevronRight />
                </span>
              ))}
            {current ? (
              <button
                className="rc-title"
                title="查看本层说明与引用"
                {...controls.context(current, up)}
                onClick={() => inspect(current.id)}
              >
                <strong>{starName(current)}</strong>
                <ChevronDown />
              </button>
            ) : (
              <strong>总目录</strong>
            )}
          </div>
        </div>
        {available && (
          <button
            className="rc-proposal-switch"
            aria-label="显示提议"
            aria-pressed={included}
            onClick={() => {
              if (included && info && info.status === "proposal") close()
              showIdeas(!included)
            }}
          >
            提议
          </button>
        )}
        <button
          className="rc-search"
          aria-label="查找星体"
          title="查找星体（/）"
          onClick={() => toggle("find")}
        >
          <Search />
          {m.w > 470 && "查找星体"}
        </button>
        <button
          className="rc-icon"
          title="显示设置"
          aria-label="显示设置"
          onClick={() => toggle("settings")}
        >
          <SlidersHorizontal />
        </button>
      </div>
      <div
        className="rc-stage"
        ref={stage}
        tabIndex={0}
        aria-label="单击或空格查看信息，双击或回车进入下级或打开阅读，右键或 Shift+F10 查看操作，拖动空白平移，滚轮缩放"
        data-dragging={!!gestures.draft}
        {...gestures.events}
        onClick={(e) => {
          if (e.target === e.currentTarget)
            controls.click(
              e,
              () => {
                if (info || menu) close()
              },
              back,
            )
        }}
      >
        {scope === null && c.data.sky && (
          <RegionLayer
            overview={c.data.sky}
            scene={scene}
            metrics={m}
            camera={gestures.camera}
            draft={gestures.draft}
          />
        )}
        {scene.map((s) => {
          const { node, radius, kids } = s
          const group = !!kids.length
          const proposal = node.status === "proposal"
          const color = proposal
            ? light
              ? "#a45b13"
              : "#ffc781"
            : sky
              ? starTone(sky, node.id, light)
              : (light ? day : colors)[s.i % colors.length]
          const pos = gestures.draft?.nodeId === node.id ? gestures.draft.point : s.position
          const left = m.w * (0.5 + (pos.x - x) * zoom),
            top = m.h * (0.5 + (pos.y - y) * zoom) - m.lift
          const d = Math.round(radius * (group ? 7.4 : 5.2) + (group ? 34 : 24))
          const style = {
            "--tone": color,
            "--hit": s.hit + "px",
            "--diameter": d + "px",
            "--label": s.label + "px",
            "--width": s.width + "px",
            "--label-x": s.labelX + "px",
            "--font": s.font + "px",
          } as CSSProperties
          return (
            <div
              className="rc-family"
              key={node.id}
              data-rank={s.rank}
              data-status={node.status}
              style={style}
            >
              <div className="rc-anchor" data-anchor={node.id} style={{ left, top }}>
                <div className="rc-star" style={{ transform: `scale(${scale})` }}>
                  {!light && <Starlight id={node.id} color={color} group={group} light={false} />}
                  <button
                    className="rc-body"
                    data-node={node.id}
                    aria-label={"查看 " + node.title + (proposal ? "（提议，尚未立项）" : "")}
                    title={
                      (proposal ? "提议 · 尚未立项　" : "") +
                      node.title +
                      " · " +
                      node.summary +
                      (group
                        ? "（单击查看，双击进入，右键操作）"
                        : "（单击查看，双击阅读，右键操作）")
                    }
                    {...starControls(node, scope, group)}
                  >
                    {light && <DayStar id={node.id} group={group} />}
                    {(proposal || (s.inline && !window.researchHeader)) && (
                      <span className="rc-tag" data-flip={s.flip}>
                        {proposal ? "提议" : kids.length + " 项"}
                      </span>
                    )}
                    <span className="rc-name">
                      <span>{starName(node)}</span>
                      {!window.researchHeader && s.count && !s.inline && (
                        <small>{kids.length} 个入口</small>
                      )}
                    </span>
                  </button>
                </div>
              </div>
              {s.previews.map(({ child, dx, dy, left: reverse, width }) => (
                <div
                  key={child.id}
                  className="rc-anchor"
                  data-anchor={child.id}
                  data-host={node.id}
                  style={{ left: left + dx * zoom, top: top + dy * zoom }}
                >
                  <button
                    className="rc-peek"
                    data-preview={child.id}
                    data-host={node.id}
                    style={{
                      width,
                      flexDirection: reverse ? "row-reverse" : "row",
                      transform: `translate(-50%,-50%) scale(${Math.min(zoom, 1.15)})`,
                    }}
                    title={
                      node.title +
                      " › " +
                      child.title +
                      " · " +
                      child.summary +
                      "（单击查看，双击进入或阅读，右键操作）"
                    }
                    aria-label={node.title + " 内的 " + child.title}
                    {...starControls(child, node.id, !!children(c, child.id).length)}
                  >
                    <i />
                    <span>
                      {child.status === "proposal" && "提议 · "}
                      {width < 105 ? starName(child).split("　")[0] : starName(child)}
                    </span>
                  </button>
                </div>
              ))}
            </div>
          )
        })}
      </div>
      <div className="rc-bottom">
        {tiny ? (
          <button className="rc-compact" aria-label="预览密度" onClick={() => toggle("settings")}>
            {densities[density]}
            <ChevronDown />
          </button>
        ) : (
          <Density density={density} set={setDensity} />
        )}
        <div className="rc-zoom">
          <button aria-label="缩小" title="缩小" onClick={() => magnify(zoom / 1.2)}>
            <Minus />
          </button>
          <button
            className="rc-percent"
            aria-label="原始倍率"
            title="原始倍率"
            onClick={() => magnify(1)}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button aria-label="放大" title="放大" onClick={() => magnify(zoom * 1.2)}>
            <Plus />
          </button>
          <button aria-label="适应视口" title="适应视口（0）" onClick={() => magnify()}>
            <Scan />
          </button>
        </div>
      </div>
      {(menu || info) && (
        <div
          className="rc-pop"
          ref={pop}
          data-info-side={infoSide()}
          key={menu ?? selected}
          role="dialog"
          aria-label={menu === "find" ? "星体搜索" : menu ? "显示设置" : "星体详情"}
        >
          {menu === "find" ? (
            <Find p={p} close={close} jump={jump} context={controls.context} />
          ) : menu === "settings" ? (
            <>
              <div className="rc-bar">
                <strong>显示设置</strong>
                <Close close={close} />
              </div>
              <div className="rc-copy">
                <div className="rc-actions">
                  预览密度
                  <Density density={density} set={setDensity} />
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={frame.motion}
                    onChange={(e) => change({ motion: e.target.checked })}
                  />
                  转场动画
                </label>
                <p>
                  单击星体或小星查看信息，双击进入下级或打开阅读。右键定位、调整星等或关联面板。拖动星体摆放，拖动空白平移。
                </p>
                <p>聚焦星体后，按空格查看信息，按回车进入或阅读，按 Shift+F10 打开菜单。</p>
                <p>滚轮缩放，按 0 适应视口，按 / 查找，按 Esc 取消或返回。</p>
                <button
                  disabled={!layer.some((s) => marks[keyFor(s.node.id)])}
                  onClick={() => {
                    update(layer.map((s) => ({ nodeId: s.node.id, position: null, rank: null })))
                  }}
                >
                  还原本层位置与星等
                </button>
              </div>
            </>
          ) : (
            info && <Info p={p} node={info} jump={jump} context={controls.context} close={close} />
          )}
        </div>
      )}
    </div>
  )
}
