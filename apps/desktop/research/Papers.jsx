import "./papers.css"
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { PanelLeft, Search, SlidersHorizontal, X } from "lucide-react"
import { PdfReader } from "./pdf/Reader"
import { LegacyPage } from "./library-ui/LegacyPage"
import {
  prepare,
  drag,
  filterRows,
  initView,
  labelType,
  alternatives,
  clean,
} from "./library-ui/model.mjs"
import { libraryStore } from "./library-ui/store.mjs"
import { Shelf, scopes, CollectionEditor } from "./library-ui/Shelf"
import { Detail } from "./library-ui/Detail"
import { Metadata } from "./library-ui/Metadata"

function FilterBar({ grouped, data, filter, view }) {
  const fields = [
    [
      "sort",
      "文献排序",
      [
        ["auto", "默认排序"],
        ["year", "年份从新到旧"],
        ["added", "最近添加"],
        ["name", "按题名排序"],
      ],
    ],
    [
      "type",
      "文献类型",
      [
        ["", "全部类型"],
        ...grouped.types.map(([value, n]) => [value, labelType(value) + " · " + n]),
      ],
    ],
    [
      "project",
      "文献用途范围",
      [
        ["", "全部项目"],
        ...data.localProjects.map((p) => [p.id, p.title]),
        ...data.projects.map((s) => [s, s]),
      ],
    ],
  ]
  return (
    <div className="wp-filters">
      {fields.map(([key, label, options]) => (
        <select
          key={key}
          aria-label={label}
          title={label}
          value={view[key]}
          disabled={key === "sort" && view.scope === "reading"}
          onChange={(e) => filter({ [key]: e.target.value })}
        >
          {options.map(([id, text]) => (
            <option key={id} value={id}>
              {text}
            </option>
          ))}
        </select>
      ))}
      <button
        type="button"
        onClick={() => filter({ type: "", project: "", tag: "", sort: "auto", query: "" })}
      >
        重置筛选
      </button>
    </div>
  )
}
const Results = memo(function Results({
  rows,
  data,
  portRef,
  selected,
  file,
  recent,
  onSelect,
  onRead,
  reset,
}) {
  return rows.length ? (
    rows.map((r) => {
      const preferred = r.versions?.find((f) => f.id === r.last?.id) ?? r.primary
      const attachment = r.id === selected && file ? file : preferred
      const summary = r.asset
        ? [r.id, r.asset.state]
        : [
            r.creators.length > 0 && r.creators[0] + (r.creators.length > 1 ? " 等" : ""),
            r.year,
            r.publication || labelType(r.type),
          ]
      const status = r.asset
        ? []
        : [
            ...r.ids,
            r.status === "pending" && "待核题录",
            !r.versions.length && "未附全文",
            r.versions.length > 1 && r.versions.length + " 份原文",
            r.annotated > 0 && r.annotated + " 条批注",
            r.notes.length > 0 && r.notes.length + " 条笔记",
            r.uses.length > 0 && r.uses.length + " 条用途",
            recent && r.last?.at && new Date(r.last.at).toLocaleDateString("zh-CN"),
            r.last?.page && "上次第 " + r.last.page + " 页",
          ].filter(Boolean)
      return (
        <button
          key={r.id}
          type="button"
          className="wp-item"
          aria-current={selected === r.id}
          title={
            r.name +
            " · 拖动引用" +
            (r.versions?.length ? " · 双击阅读，Ctrl+单击在新标签打开" : "")
          }
          onPointerDown={(e) => {
            if (!e.ctrlKey && !e.metaKey) drag(e, portRef.current, data.cite(r, attachment))
          }}
          onClick={(e) =>
            e.ctrlKey || e.metaKey ? onRead(r, attachment, true) : onSelect(r, attachment)
          }
          onAuxClick={(e) => {
            if (e.button === 1) onRead(r, attachment, true)
          }}
          onDoubleClick={(e) => {
            if (!e.ctrlKey && !e.metaKey) onRead(r, attachment)
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.repeat) {
              e.preventDefault()
              onRead(r, attachment, e.ctrlKey || e.metaKey)
            }
          }}
        >
          <strong>{r.name}</strong>
          <small title={summary.filter(Boolean).join(" · ")}>
            {summary.filter(Boolean).join(" · ")}
          </small>
          {status.length > 0 && <small className="wp-item-state">{status.join(" · ")}</small>}
        </button>
      )
    })
  ) : (
    <div className="wp-empty">
      没有匹配项。<button onClick={reset}>清除筛选</button>
    </div>
  )
})

export function paperPanel(index, catalog, request, reference, ImportPdf) {
  const data = prepare(index, catalog, reference)
  const store = libraryStore(data, request)
  Papers.dispose = store.dispose
  return Papers
  function Papers(port) {
    const { state, saveState, revealId } = port
    const root = useRef(null),
      list = useRef(null)
    const portRef = useRef(port)
    portRef.current = port
    const grouped = useSyncExternalStore(store.subscribe, store.snapshot)
    const [view, set] = useState(() => initView(data, state, revealId))
    const latest = useRef(view)
    const reveal = useRef(revealId && !state.scroll ? view.id : null)
    const [wide, resize] = useState(false)
    const [drawer, display] = useState(false)
    const [filters, toggle] = useState(false)
    const [editor, edit] = useState(null)
    const [problem, report] = useState("")
    const change = useCallback(
      (delta) => {
        const next = { ...latest.current, ...delta }
        latest.current = next
        set(next)
        saveState(next)
      },
      [saveState],
    )
    const scroll = useCallback(
      () => (list.current?.clientHeight ? list.current.scrollTop : latest.current.scroll),
      [],
    )
    const filter = useCallback(
      (delta) => {
        change({ id: "", scroll: 0, focus: false, page: 0, version: "", warning: "", ...delta })
      },
      [change],
    )
    const reset = useCallback(
      () =>
        filter({
          project: "",
          query: "",
          type: "",
          scope: "all",
          tag: "",
          collection: "",
          sort: "auto",
        }),
      [filter],
    )
    const select = useCallback(
      (r, f) =>
        change({
          id: r.id,
          focus: true,
          version: f?.id ?? "",
          page: 0,
          scroll: scroll(),
          warning: "",
        }),
      [change, scroll],
    )
    const open = useCallback(
      (r, file, page, zoom = 100, anchor) => {
        if (!request || !file?.pages || file.locked || page < 1 || page > file.pages) return
        store.remember(file, page, zoom)
        change({
          id: r.id,
          version: file.id,
          focus: true,
          page,
          anchor: anchor ?? null,
          zoom,
          scroll: scroll(),
          warning: "",
        })
      },
      [change, scroll],
    )
    const activate = useCallback(
      (r, file, extra = false) => {
        if (r.asset) return portRef.current.open({ kind: "assets", revealId: r.id })
        if (!request || !file?.pages || file.locked) return select(r, file)
        const previous = store.positions[file.id]
        if (extra)
          return portRef.current.open({
            kind: "papers",
            revealId: file.id + "@" + (previous?.page ?? 1),
          })
        open(r, file, previous?.page ?? 1, previous?.zoom ?? 100)
      },
      [open, select],
    )
    const imported = useCallback(
      (result) => {
        if (!result?.item?.id || !result.file?.id) return
        store.merge(result)
        const row = data.byId.get(result.item.id)
        if (!row || !row.versions.some((f) => f.id === result.file.id)) {
          report("新增题录需要重新载入。")
          return
        }
        display(false)
        toggle(false)
        reveal.current = row.id
        filter({
          works: false,
          id: row.id,
          version: result.file.id,
          focus: true,
          query: "",
          scope: "all",
          project: "",
          tag: "",
          type: "",
          collection: "",
          sort: "auto",
        })
      },
      [filter],
    )
    const scope = view.scope
    const { query, works, project, collection, tag, type, sort } = view
    const rows = useMemo(
      () =>
        filterRows(data, grouped, { query, works, project, collection, tag, type, sort, scope }),
      [grouped, query, works, project, collection, tag, type, sort, scope],
    )
    const row = rows.find((r) => r.id === view.id) ?? (view.warning ? undefined : rows[0])
    const file = row?.versions?.find((f) => f.id === (view.version || row.last?.id)) ?? row?.primary
    const version = data.files.get(view.version)
    const active = data.byId.get(view.id)
    const reading =
      !!request &&
      !!version &&
      !!active &&
      active.id === version.parent &&
      view.page >= 1 &&
      view.page <= version.pages &&
      !version.locked
    const doc = useMemo(
      () => (reading ? { ...version, title: active.name } : null),
      [active, version, reading],
    )
    const clipAt = useCallback((n) => data.cite(active, version, n), [active, version])
    const update = useCallback(
      (delta) => {
        change(delta)
        store.remember(version, latest.current.page, latest.current.zoom)
      },
      [change, version],
    )
    const annotate = useCallback((items) => store.setAnnotations(version.id, items), [version])
    const back = useCallback(() => {
      change({ page: 0 })
      store.flush()
    }, [change])
    useLayoutEffect(() => {
      if (reading) return
      const box = root.current
      const measure = () => resize(box.clientWidth >= 910)
      const observer = new ResizeObserver(measure)
      observer.observe(box)
      measure()
      return () => observer.disconnect()
    }, [reading])
    useLayoutEffect(() => {
      const el = list.current
      if (!el) return
      el.scrollTop = view.scroll
      if (reveal.current && el.clientHeight) {
        if (reveal.current === row?.id)
          el.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" })
        reveal.current = null
      }
    }, [rows, reading, view.focus, view.id])
    useEffect(() => {
      if (!drawer) return
      function onKey(e) {
        if (e.key === "Escape") display(false)
      }
      window.addEventListener("keydown", onKey)
      return () => window.removeEventListener("keydown", onKey)
    }, [drawer])
    const opened = !works && (wide ? view.shelf : drawer)
    const showShelf = () => (wide ? change({ shelf: !view.shelf }) : display(!drawer))
    const close = () => (wide ? change({ shelf: false }) : display(false))
    const tags = [
      [collection && (grouped.folders.get(collection)?.name || "合集已变化"), { collection: "" }],
      [scope !== "all" && scopes.find(([id]) => id === scope)?.[1], { scope: "all" }],
      [type && labelType(type), { type: "" }],
      [data.localProjects.find((p) => p.id === project)?.title ?? project, { project: "" }],
      [tag, { tag: "" }],
    ].filter(([title]) => title)
    if (reading) {
      const controls = {
        port,
        request,
        page: view.page,
        anchor: view.anchor,
        zoom: view.zoom,
        clip: clipAt(view.page),
        change: update,
        back,
      }
      return (
        <div className="wp-papers" ref={root} data-reading="true">
          {data.library ? (
            <PdfReader
              key={doc.id}
              file={doc}
              {...controls}
              clipAt={clipAt}
              onAnnotations={annotate}
            />
          ) : (
            <LegacyPage key={doc.id + "-" + view.page} pdf={doc} {...controls} />
          )}
        </div>
      )
    }
    return (
      <div
        className="wp-papers"
        ref={root}
        data-focus={view.focus && !!row}
        data-shelf={opened}
        data-wide={wide}
      >
        <div className="wp-head">
          {!works && store.writable && ImportPdf && <ImportPdf onImported={imported} />}
          {!works && (
            <button
              type="button"
              className="wp-toggle"
              aria-label="文献分类"
              title="显示或收起文献分类"
              aria-expanded={opened}
              onClick={showShelf}
            >
              <PanelLeft />
            </button>
          )}
          <div className="wp-tabs">
            {[false, true].map((work) => (
              <button
                type="button"
                key={String(work)}
                aria-pressed={work === works}
                onClick={() => {
                  if (work === works) return
                  display(false)
                  toggle(false)
                  filter({
                    works: work,
                    project: "",
                    query: "",
                    collection: "",
                    type: "",
                    scope: "all",
                    tag: "",
                    sort: "auto",
                  })
                }}
              >
                {work ? "论文与成果" : "文献库"}
                <small>{work ? data.works.length : data.papers.length}</small>
              </button>
            ))}
          </div>
          <label className="wp-search">
            <Search />
            <input
              type="search"
              aria-label="搜索论文"
              placeholder={works ? "题名、编号或用途" : "题名、作者、期刊、年份、DOI 或用途"}
              value={query}
              onChange={(e) => filter({ query: e.target.value })}
            />
          </label>
          {!works && (
            <button
              type="button"
              className="wp-filter"
              title="筛选与排序"
              aria-label="筛选与排序"
              aria-expanded={filters}
              onClick={() => toggle(!filters)}
            >
              <SlidersHorizontal />
              <span>筛选</span>
            </button>
          )}
          <small role="status">{rows.length} 条</small>
        </div>
        {filters && !works && <FilterBar {...{ grouped, data, filter, view }} />}
        {!works && tags.length > 0 && (
          <div className="wp-active-filters">
            {tags.map(([title, delta]) => (
              <button
                key={Object.keys(delta)[0]}
                onClick={() => filter(delta)}
                title={"清除 " + title}
              >
                <span>{title}</span>
                <X />
              </button>
            ))}
          </div>
        )}
        {clean(view.query)
          .split(" ")
          .some((w) => alternatives(w).length > 1) && (
          <small className="wp-query-hint">
            同时检索{" "}
            {clean(view.query)
              .split(" ")
              .flatMap((w) => alternatives(w).filter((t) => t !== w))
              .join("、")}
          </small>
        )}
        {(problem || view.warning || grouped.status) && (
          <div className="wp-warning" role="alert">
            {problem || view.warning || grouped.status}
            {grouped.status ? (
              <button onClick={store.refresh}>刷新合集</button>
            ) : (
              <button
                onClick={() => {
                  report("")
                  change({ warning: "" })
                }}
              >
                知道了
              </button>
            )}
          </div>
        )}
        <div className="wp-content">
          {opened && (
            <>
              {!wide && <div className="wp-dim" onClick={close} />}
              <Shelf
                {...{ view, store, grouped, change, edit, close }}
                choose={(delta) => {
                  filter(delta)
                  if (!wide) display(false)
                }}
              />
            </>
          )}
          <div
            className="wp-list"
            ref={list}
            aria-label={works ? "成果列表" : "文献列表"}
            role="region"
            onScroll={(e) => {
              const el = e.currentTarget
              if (el.clientHeight && el.scrollTop !== latest.current.scroll)
                change({ scroll: el.scrollTop })
            }}
          >
            {!works && !data.papers.length && ImportPdf ? (
              <div className="wp-first">
                <strong>添加第一份文献</strong>
                <p>选择一份或多份 PDF，工作台会保留原文件并跳过重复内容。</p>
                <button
                  className="wp-open"
                  onClick={() =>
                    root.current?.querySelector('input[aria-label="选择本地 PDF"]')?.click()
                  }
                >
                  选择 PDF 文件
                </button>
                <p>导入后，在「核对题录」中补充作者、标签和关联项目。</p>
              </div>
            ) : (
              <Results
                {...{ rows, data, portRef, reset }}
                selected={row?.id}
                file={file}
                recent={scope === "reading"}
                onSelect={select}
                onRead={activate}
              />
            )}
          </div>
          {row && (
            <Detail
              key={row.id}
              {...{ row, file, store, port, change, edit, grouped, data, filter }}
              extra={(r, f) => activate(r, f, true)}
              back={() => change({ focus: false })}
              read={request ? (f, n, z, anchor) => open(row, f, n, z, anchor) : undefined}
            />
          )}
        </div>
        {editor &&
          (editor.op === "metadata" ? (
            <Metadata
              projects={data.localProjects}
              item={editor.item}
              store={store}
              close={() => edit(null)}
            />
          ) : (
            <CollectionEditor {...{ grouped, store, view, editor }} close={() => edit(null)} />
          ))}
      </div>
    )
  }
}
