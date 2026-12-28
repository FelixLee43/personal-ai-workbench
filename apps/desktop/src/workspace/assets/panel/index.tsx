import { assetDrag } from "./drag"
import { useLayoutEffect, useMemo, useRef, useState, type ComponentType } from "react"
import { ArrowLeft, ListTree, Search, SlidersHorizontal, X } from "lucide-react"
import type { AssetPanelProps, AssetQuery } from "../contracts"
import { Details } from "./details"
import { Directory, Results } from "./list"
import { identity, initial, label, maxText, visit, type Position } from "./navigation"
import "./panel.css"

const filters = { root: "分类", maturity: "证据成熟度", maintenance: "维护建议", relation: "关系" }
const keys = Object.keys(filters) as (keyof typeof filters)[]

type Panel = AssetPanelProps & {
  extensions?: {
    Evidence?: ComponentType<{ rows: readonly import("../contracts").AssetCitation[] }>
    Packages: ComponentType<{ catalog: AssetPanelProps["catalog"]; choose(text: string): void }>
    Reading: ComponentType<{
      catalog: AssetPanelProps["catalog"]
      node: import("../contracts").AssetNode
      tab: string
      visit(key: string): void
    }>
  }
}

export function AssetPanel(props: Panel) {
  // The shell can reuse the pane when switching tabs or replacing its edition.
  return <Browser key={JSON.stringify([props.viewId, identity(props)])} {...props} />
}

function Browser(props: Panel) {
  const { catalog, search, saveState, view, openStudy } = props
  const { Packages, Reading, Evidence } = props.extensions ?? {}
  const [trail, setTrail] = useState(() => initial(props))
  const { current, back } = trail
  const { expanded, query, reading } = current
  const list = useRef<HTMLDivElement>(null)
  const detail = useRef<HTMLDivElement>(null)
  const previous = catalog.nodes.get(back.at(-1)?.selected ?? "")
  const active = keys.filter((key) => query[key])
  const hits = useMemo(
    () =>
      query.text.trim() || query.studyId || keys.some((k) => query[k]) ? search.query(query) : null,
    [search, query],
  )
  const selected = hits
    ? (hits.find((h) => h.key === current.selected)?.key ?? hits[0]?.key ?? "")
    : current.selected || catalog.roots[0] || ""
  const node = catalog.nodes.get(selected)
  const study = query.studyId ? (catalog.byStudy.get(query.studyId) ?? []) : []
  const evidence =
    Evidence && !active.length
      ? study.filter(
          (c) =>
            !c.targets.length &&
            query.text
              .trim()
              .toLowerCase()
              .split(/\s+/)
              .every((q) =>
                [c.path, c.anchor, ...c.mentions.map((m) => m.description)]
                  .join(" ")
                  .toLowerCase()
                  .includes(q),
              ),
        )
      : []
  const options = { ...catalog.facets, relation: catalog.facets.relations, root: catalog.roots }
  const optionName = (key: keyof typeof filters, v: string) =>
    key === "root" ? catalog.nodes.get(v)?.name : v

  // Read both live offsets before *each* change, even if the scroll event is still queued.
  function snapshot(): Position {
    return {
      ...current,
      selected,
      listTop: list.current!.scrollTop,
      detailTop: detail.current!.scrollTop,
    }
  }
  function remember() {
    saveState({ ...identity(props), current: snapshot(), back })
  }
  useLayoutEffect(() => {
    const el = list.current!
    if (current.listTop < 0) {
      const row = el.querySelector("[aria-current]")
      if (row)
        el.scrollTop +=
          row.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 3
    } else el.scrollTop = current.listTop
    detail.current!.scrollTop = current.detailTop
    remember()
  }, [trail])

  function update(changes: Partial<Position>) {
    setTrail({ current: { ...snapshot(), ...changes }, back })
  }
  function filter(next: AssetQuery) {
    update({ query: next, selected: "", listTop: 0, detailTop: 0, reading: false })
  }
  function select(key: string) {
    update({
      selected: key,
      reading: true,
      detailTop: selected === key ? detail.current!.scrollTop : 0,
    })
  }
  function toggle(key: string) {
    update({
      expanded: expanded.includes(key) ? expanded.filter((k) => k !== key) : [...expanded, key],
    })
  }
  function jump(key: string) {
    setTrail(visit(catalog, key, snapshot(), back))
  }

  // The host echoes saveState on scroll. Reuse the visible rows until navigation changes.
  const rows = useMemo(
    () =>
      hits ? (
        !hits.length && evidence.length ? null : (
          <Results
            {...{ catalog, hits, selected, select }}
            showResolution={!!props.extensions}
            studyId={query.studyId}
            unmatched={
              !Evidence && !query.text.trim() && !active.length
                ? study.filter((c) => !c.targets.length)
                : []
            }
          />
        )
      ) : (
        <Directory {...{ catalog, expanded, selected, select, toggle }} />
      ),
    [catalog, hits, selected, trail],
  )

  return (
    <div
      className="asset-panel"
      data-reading={reading && !!node}
      data-draggable={!!props.dragAsset}
      onPointerDown={(e) => assetDrag(e, node, props.dragAsset)}
    >
      <div className="ap-tools">
        <div className="ap-bar">
          {!!back.length && (
            <button
              type="button"
              className="ap-back"
              title={previous ? "返回 " + label(previous) : "返回上次查阅"}
              onClick={() => setTrail({ current: back.at(-1)!, back: back.slice(0, -1) })}
            >
              <ArrowLeft />
              返回
            </button>
          )}
          <label className="ap-search">
            <Search aria-hidden="true" />
            <input
              aria-label="搜索科研资产"
              type="search"
              maxLength={maxText}
              value={query.text}
              placeholder="编号、名称、路径或用途"
              onChange={(e) => filter({ ...query, text: e.target.value })}
            />
          </label>
          <button
            type="button"
            aria-label="筛选"
            aria-expanded={current.filters}
            onClick={() => update({ filters: !current.filters })}
          >
            <SlidersHorizontal />
            筛选{active.length ? " · " + active.length : ""}
          </button>
          {(hits || query.text) && (
            <button type="button" aria-label="清空筛选" onClick={() => filter({ text: "" })}>
              清空
            </button>
          )}
        </div>
        {current.filters && (
          <div className="ap-filters">
            {keys.map((key) => (
              <label key={key}>
                {filters[key]}
                <select
                  aria-label={filters[key]}
                  value={query[key] ?? ""}
                  onChange={(e) => {
                    const next = { ...query }
                    if (e.target.value) next[key] = e.target.value
                    else delete next[key]
                    filter(next)
                  }}
                >
                  <option value="">全部</option>
                  {options[key].map((v) => (
                    <option key={v} value={v}>
                      {optionName(key, v)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        )}
        <div className="ap-meta">
          {Packages && <Packages catalog={catalog} choose={(text) => filter({ text })} />}
          <span role="status">
            {evidence.length
              ? [hits?.length ? hits.length + " 项资产与材料" : "", evidence.length + " 条原始依据"]
                  .filter(Boolean)
                  .join(" · ")
              : hits
                ? hits.length + " 项命中"
                : catalog.roots.length + " 个分类"}
          </span>
          {query.studyId ? (
            <button
              type="button"
              className="ap-study"
              aria-label="清除本篇筛选"
              title={"清除本篇筛选 · " + (study[0]?.studyTitle || query.studyId)}
              onClick={() => {
                const next = { ...query }
                delete next.studyId
                filter(next)
              }}
            >
              <span>本篇引用 · {study[0]?.studyTitle || query.studyId}</span>
              <X />
            </button>
          ) : (
            view.studyId && (
              <button type="button" onClick={() => filter({ ...query, studyId: view.studyId })}>
                只看本篇
              </button>
            )
          )}
          {!current.filters && active.map((k) => <span key={k}>{optionName(k, query[k]!)}</span>)}
          {!hits && !!expanded.length && (
            <button type="button" onClick={() => update({ expanded: [], listTop: 0 })}>
              全部收起
            </button>
          )}
          {node && (
            <button
              type="button"
              className="ap-switch"
              onClick={() => update({ reading: !reading })}
            >
              {reading ? (
                <>
                  <ListTree />
                  {hits ? "结果" : "目录"}
                </>
              ) : (
                "详情"
              )}
            </button>
          )}
        </div>
        {view.revealId && catalog.nodes.get(view.revealId)?.kind !== "asset" && (
          <div className="ap-warning" role="status">
            本版目录未找到该资产编号。
          </div>
        )}
        {view.material &&
          (view.material.catalog !== catalog.sha256 ||
            catalog.nodes.get(view.material.id)?.kind !== "material") && (
            <div className="ap-warning" role="status">
              原材料位置与本版不一致，请重新检索。
            </div>
          )}
      </div>
      <div
        className="ap-columns"
        data-evidence-only={(!!evidence.length && !hits?.length) || undefined}
      >
        <div
          className="ap-list"
          role="region"
          aria-label={hits ? "搜索结果" : "逐级浏览"}
          ref={list}
          onScroll={remember}
          tabIndex={0}
        >
          {rows}
          {Evidence && !!evidence.length && <Evidence rows={evidence} />}
        </div>
        <div
          className="ap-detail"
          role="region"
          aria-label="资产详情"
          ref={detail}
          onScroll={remember}
          tabIndex={0}
        >
          {node ? (
            <Details
              {...{ catalog, node, openStudy }}
              useAsset={props.useAsset}
              reading={
                Reading && (
                  <Reading
                    key={node.key}
                    catalog={catalog}
                    node={node}
                    tab={props.viewId}
                    visit={jump}
                  />
                )
              }
              filtered={!!hits}
              studyId={query.studyId}
              visit={jump}
            />
          ) : (
            <p className="ap-empty">选择目录项可查看来源、版本和关联研究。</p>
          )}
        </div>
      </div>
    </div>
  )
}
