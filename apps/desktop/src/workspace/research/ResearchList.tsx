import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Columns3,
  ListTree,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { useObjectControls } from "../ObjectMenu"
import { Handle, type Port } from "./Read"
import {
  columns,
  columnKeys,
  listLines,
  listModel,
  listState,
  modeKeys,
  modes,
  sorts,
  type Column,
  type ListState,
  type Mode,
  type Sort,
} from "./listModel"
import "./list.css"

const filters = { all: "全部研究", proposal: "仅看提议", current: "排除提议", events: "有进展记录" }
const widths: Record<Column, number> = {
  form: 89,
  summary: 205,
  owner: 106,
  parent: 110,
  region: 105,
  events: 91,
  links: 91,
  updated: 110,
}
const flipped = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter((k) => k !== id) : [...ids, id]
const tools = { depth: "层级", filter: "筛选和排序", columns: "显示列" }
type Tool = keyof typeof tools

export function ResearchList({ p, reveal }: { p: Port; reveal?: string }) {
  const model = useMemo(() => listModel(p.c), [p.c])
  const state = useMemo(() => {
    const s = listState(p.state, model, reveal)
    if (window.researchHeader && p.state.filter === undefined && !reveal) s.filter = "current"
    return s
  }, [p.state, model, reveal])
  const normalFilter = window.researchHeader ? "current" : "all"
  const { mode, visible, selected, focus, filter, query, depth, from } = state
  const { lines, matches } = useMemo(() => listLines(model, state), [model, state])
  const [tool, show] = useState<Tool>()
  const bar = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const target = useRef<HTMLButtonElement>(null)
  const latest = useRef(state)
  latest.current = state
  function patch(change: Partial<ListState>, reset = false) {
    const next = { ...latest.current, ...change }
    if (reset) {
      next.scroll = 0
      if (scroller.current) scroller.current.scrollTop = 0
    }
    latest.current = next
    p.saveState(next)
  }
  function search(q: string, f = filter) {
    patch({ query: q, filter: f, depth: -1, exceptions: [], groups: [] }, true)
  }
  function selectMode(m: Mode) {
    patch(
      {
        mode: m,
        sort: "default",
        descending: false,
        groups: [],
        depth: -1,
        exceptions: [],
        from: 0,
      },
      true,
    )
    show(undefined)
  }
  function sortBy(key: Sort) {
    const descending =
      mode === "recent" && key === "updated"
        ? false
        : state.sort === key
          ? !state.descending
          : key !== "name" && key !== "default"
    patch(
      {
        sort: key,
        descending,
        mode: mode === "recent" ? "flat" : mode,
        ...(mode === "recent" && key === "updated" && !visible.includes("updated")
          ? { visible: [...visible, "updated"] }
          : {}),
      },
      true,
    )
  }
  function sortLabel(key: Sort, name: string) {
    const active = mode === "recent" ? key === "updated" : state.sort === key
    return (
      <button
        type="button"
        onClick={() => sortBy(key)}
        title={"按" + name + "排序"}
        aria-label={"按" + name + "排序"}
      >
        {name}
        {active && (mode === "recent" || state.descending ? <ArrowDown /> : <ArrowUp />)}
      </button>
    )
  }
  const controls = useObjectControls(p, undefined, (id) => {
    patch(
      {
        mode: "hierarchy",
        focus: id,
        selected: id,
        query: "",
        filter: "all",
        from: 0,
        depth: -1,
        exceptions: [],
      },
      true,
    )
  })

  useLayoutEffect(() => {
    const box = scroller.current
    if (!box) return
    if (p.state.listVersion === 1) box.scrollTop = state.scroll
    else if (reveal && target.current) {
      const pos = target.current.getBoundingClientRect()
      box.scrollTop = Math.max(
        0,
        pos.top - box.getBoundingClientRect().top - box.clientHeight / 2 + pos.height / 2,
      )
    }
  }, [p.viewId])
  useEffect(() => {
    if (!tool) return
    const onClose = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !bar.current?.contains(e.target as Node))
        show(undefined)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        show(undefined)
        bar.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus()
      }
    }
    document.addEventListener("pointerdown", onClose, true)
    document.addEventListener("keydown", escape)
    return () => {
      document.removeEventListener("pointerdown", onClose, true)
      document.removeEventListener("keydown", escape)
    }
  }, [tool])
  const level = model.rows.get(focus)?.level ?? from
  const count = matches === model.rows.size ? matches + " 项" : matches + " / " + model.rows.size
  const display =
    mode === "recent" && !visible.includes("updated") ? [...visible, "updated" as const] : visible
  const style = {
    "--rl-template": [
      "minmax(218px,2.15fr)",
      ...display.map((k) =>
        k === "events" || k === "links" || k === "updated"
          ? widths[k] + "px"
          : "minmax(" + widths[k] + "px," + (k === "summary" ? 2.85 : 0.84) + "fr)",
      ),
    ].join(" "),
    "--rl-min": display.reduce((w, k) => w + widths[k] + 12, 230) + "px",
    "--rl-rows": Math.max(1, display.length),
  } as CSSProperties
  const dates = model.hasTime
  const levels = Array.from({ length: model.max + 1 }, (_, i) => i)
  const ordered = (Object.keys(sorts) as Sort[]).filter((k) => k !== "updated" || dates)
  function toggle(key: Tool, icon: React.ReactNode, active = false) {
    return (
      <button
        type="button"
        className="rl-tool"
        aria-label={tools[key]}
        aria-expanded={tool === key}
        title={tools[key]}
        data-active={active}
        onClick={() => show(tool === key ? undefined : key)}
      >
        {icon}
      </button>
    )
  }
  return (
    <section className="rl" aria-label="研究列表" style={style}>
      {controls.menu}
      <div className="rl-toolbar" ref={bar}>
        <select
          aria-label="列表分组"
          value={mode}
          onChange={(e) => selectMode(e.target.value as Mode)}
        >
          {modeKeys.map((k) => (
            <option
              value={k}
              key={k}
              disabled={(k === "region" && !model.hasRegions) || (k === "recent" && !dates)}
            >
              {modes[k]}
            </option>
          ))}
        </select>
        <label className="rl-search">
          <Search />
          <input
            type="search"
            aria-label="搜索研究列表"
            placeholder="搜索研究"
            value={query}
            onFocus={() => show(undefined)}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        {(!!query || !window.researchHeader) && (
          <span className="rl-count" aria-live="polite">
            {count}
          </span>
        )}
        {mode === "hierarchy" && toggle("depth", <ListTree />, depth !== -1 || !!from)}
        {toggle(
          "filter",
          <SlidersHorizontal />,
          filter !== normalFilter || state.sort !== "default",
        )}
        {toggle("columns", <Columns3 />)}
      </div>
      {tool && (
        <div className="rl-options" ref={panel} role="group" aria-label={tools[tool]}>
          <div className="rl-option-head">
            <strong>{tools[tool]}</strong>
            <button aria-label="关闭列表设置" onClick={() => show(undefined)}>
              <X />
            </button>
          </div>
          {tool === "columns" ? (
            <>
              {columnKeys.map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={display.includes(k)}
                    disabled={k === "updated" && mode === "recent"}
                    onChange={() =>
                      patch({
                        visible: columnKeys.filter((key) =>
                          key === k ? !visible.includes(key) : visible.includes(key),
                        ),
                      })
                    }
                  />
                  {columns[k]}
                </label>
              ))}
              <button onClick={() => patch({ visible: ["form", "summary"] })}>恢复默认列</button>
            </>
          ) : tool === "depth" ? (
            <>
              {!focus && (
                <label>
                  起始层级
                  <select
                    aria-label="起始层级"
                    value={from}
                    onChange={(e) =>
                      patch({ from: Number(e.target.value), exceptions: [], depth: -1 }, true)
                    }
                  >
                    {levels.map((l) => (
                      <option value={l} key={l}>
                        第 {l + 1} 层
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                统一展开到
                <select
                  aria-label="统一展开到"
                  value={depth}
                  onChange={(e) => patch({ depth: Number(e.target.value), exceptions: [] }, true)}
                >
                  <option value="-1">全部层级</option>
                  {levels.slice(level).map((l) => (
                    <option value={l} key={l}>
                      第 {l + 1} 层
                    </option>
                  ))}
                </select>
              </label>
              <div className="rl-buttons">
                <button
                  onClick={() => {
                    patch({ depth: level, exceptions: [] }, true)
                    show(undefined)
                  }}
                >
                  全部收起
                </button>
                <button
                  onClick={() => {
                    patch({ depth: -1, exceptions: [] }, true)
                    show(undefined)
                  }}
                >
                  全部展开
                </button>
              </div>
            </>
          ) : (
            <>
              <label>
                筛选
                <select
                  aria-label="筛选研究"
                  value={filter}
                  onChange={(e) => search(query, e.target.value as ListState["filter"])}
                >
                  {Object.entries(filters).map(([k, name]) => (
                    <option value={k} key={k}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                排序
                <select
                  aria-label="研究排序"
                  value={mode === "recent" ? "updated" : state.sort}
                  onChange={(e) => sortBy(e.target.value as Sort)}
                >
                  {ordered.map((k) => (
                    <option value={k} key={k}>
                      {sorts[k]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={state.descending || mode === "recent"}
                  disabled={mode === "recent" || state.sort === "default"}
                  onChange={() => patch({ descending: !state.descending }, true)}
                />
                降序
              </label>
              <button
                onClick={() => {
                  patch(
                    {
                      filter: normalFilter,
                      sort: "default",
                      descending: false,
                      query: "",
                      mode: mode === "recent" ? "flat" : mode,
                    },
                    true,
                  )
                  show(undefined)
                }}
              >
                清除筛选和排序
              </button>
            </>
          )}
        </div>
      )}
      {(focus || filter !== normalFilter || (mode === "hierarchy" && from > 0)) && (
        <div className="rl-applied">
          {focus && (
            <button
              onClick={() => patch({ focus: "", from: 0, depth: -1, exceptions: [] }, true)}
              title="返回完整列表"
            >
              {model.rows.get(focus)?.title}
              <X />
            </button>
          )}
          {filter !== normalFilter && (
            <button onClick={() => search(query, normalFilter)}>
              {filters[filter]}
              <X />
            </button>
          )}
          {mode === "hierarchy" && from > 0 && (
            <button onClick={() => patch({ from: 0 }, true)}>
              从第 {from + 1} 层开始
              <X />
            </button>
          )}
        </div>
      )}
      <div
        className="rl-scroll"
        ref={scroller}
        tabIndex={0}
        aria-label="研究条目"
        onScroll={(e) => {
          const el = e.currentTarget
          if (el.clientHeight && Math.round(el.scrollTop) !== latest.current.scroll)
            patch({ scroll: Math.round(el.scrollTop) })
        }}
      >
        <div
          className="rl-sheet"
          data-summary={display.includes("summary")}
          data-form={display.includes("form")}
        >
          <div className="rl-grid rl-head">
            <div>{sortLabel("name", "研究名称")}</div>
            {display.map((k) => (
              <div className={"rl-" + k} key={k}>
                {k === "updated" || k === "events" || k === "links"
                  ? sortLabel(k, columns[k])
                  : columns[k]}
              </div>
            ))}
          </div>
          {lines.map((line) => {
            if (line.kind === "group")
              return (
                <button
                  key={"group:" + line.id}
                  className="rl-section"
                  aria-expanded={line.open}
                  onClick={() => patch({ groups: flipped(state.groups, line.id) })}
                >
                  <ChevronRight />
                  {line.name}
                  <small>{line.count}</small>
                </button>
              )
            const { row, indent, context, open } = line
            const n = row.node
            const hit = n.id === selected
            const isBranch = !!row.children.length
            const clip = p.c.nodeClip(n)
            return (
              <div
                className="rl-line"
                data-item={n.id}
                data-parent={n.parentId ?? undefined}
                data-context={context}
                data-level={row.level}
                data-expanded={open}
                data-nested={indent > 0}
                data-selected={hit}
                key={"node:" + n.id}
                style={{ "--rl-indent": Math.min(indent, 6) } as CSSProperties}
              >
                <div className="rl-controls">
                  <Handle p={p} clip={clip} />
                  {open !== undefined ? (
                    <button
                      className="rl-toggle"
                      aria-expanded={open}
                      aria-label={(open ? "收起" : "展开") + row.title}
                      onClick={() => patch({ exceptions: flipped(state.exceptions, n.id) })}
                    >
                      <ChevronRight />
                    </button>
                  ) : (
                    <i />
                  )}
                </div>
                <button
                  className="rl-grid rl-row"
                  ref={hit ? target : undefined}
                  {...controls.context(n)}
                  title={n.title + "\n" + n.summary}
                  aria-label={"阅读" + n.title}
                  aria-current={hit ? "true" : undefined}
                  onClick={() => {
                    patch({ selected: n.id })
                    controls.read(n.id)
                  }}
                >
                  <span className="rl-name" data-branch={isBranch}>
                    {n.status === "proposal" && <span className="rl-proposal">提议</span>}
                    {row.title}
                  </span>
                  {display.map((k) => (
                    <span
                      key={k}
                      className={"rl-" + k}
                      data-label={columns[k]}
                      title={
                        k === "updated" && n.modifiedAt !== undefined
                          ? new Date(n.modifiedAt).toLocaleString()
                          : row.cells[k] || "未登记"
                      }
                    >
                      {row.cells[k] || "—"}
                    </span>
                  ))}
                </button>
              </div>
            )
          })}
        </div>
        {!lines.length && (
          <div className="rl-empty" role="status">
            {model.rows.size ? "没有匹配的研究" : "尚未登记研究内容"}
            {!!model.rows.size && (
              <button onClick={() => patch({ ...listState({}, model) }, true)}>重置列表</button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
