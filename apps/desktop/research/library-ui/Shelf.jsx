import { useLayoutEffect, useRef, useState } from "react"
import {
  BookOpen,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileQuestion,
  Folder,
  FolderOpen,
  FolderPlus,
  Inbox,
  Library,
  MessageSquareText,
  NotebookPen,
  Pencil,
  Tag,
  X,
} from "lucide-react"
import { clean } from "./model.mjs"

export const scopes = [
  ["all", "全部文献", Library],
  ["reading", "最近阅读", Clock3],
  ["annotated", "有批注", MessageSquareText],
  ["notes", "有笔记", NotebookPen],
  ["links", "项目关联", BookOpen],
  ["waiting", "待核题录", Inbox],
  ["missing", "未附全文", FileQuestion],
  ["unfiled", "未归类", Bookmark],
]

function Branch({ node, view, choose, toggle, level = 0 }) {
  const expanded = view.expanded.includes(node.id)
  const Icon = expanded ? FolderOpen : Folder
  return (
    <>
      <div className="wp-branch" style={{ paddingLeft: Math.min(level, 6) * 12 }}>
        {node.children.length ? (
          <button
            className="wp-fold"
            aria-label={(expanded ? "收起" : "展开") + node.name}
            aria-expanded={expanded}
            onClick={() => toggle(node.id)}
          >
            {expanded ? <ChevronDown /> : <ChevronRight />}
          </button>
        ) : (
          <span className="wp-fold" />
        )}
        <button
          aria-label={node.name}
          aria-pressed={view.collection === node.id}
          title={node.path.join(" › ")}
          onClick={() => choose(node.id)}
        >
          <Icon />
          <span>{node.name}</span>
          <small>{node.count}</small>
        </button>
      </div>
      {expanded &&
        node.children.map((child) => (
          <Branch
            key={child.id}
            node={child}
            level={level + 1}
            view={view}
            choose={choose}
            toggle={toggle}
          />
        ))}
    </>
  )
}

export function Shelf({ grouped, view, choose, change, edit, store, close }) {
  const [find, set] = useState("")
  const [tags, show] = useState(false)
  const toggle = (id) =>
    change({
      expanded: view.expanded.includes(id)
        ? view.expanded.filter((k) => k !== id)
        : [...view.expanded, id],
    })
  const folder = grouped.folders.get(view.collection)
  return (
    <aside className="wp-shelf" aria-label="文献分类">
      <div className="wp-shelf-top">
        文献分类
        <button className="wp-toggle" aria-label="收起分类" onClick={close}>
          <X />
        </button>
      </div>
      {scopes.map(([key, label, Icon]) => (
        <button
          key={key}
          className="wp-folder"
          aria-pressed={!folder && key === view.scope}
          onClick={() => choose({ scope: key, collection: "" })}
        >
          <Icon />
          <span>{label}</span>
          <small>{grouped.counts[key]}</small>
        </button>
      ))}
      <div className="wp-subhead">
        <span>合集</span>
        {folder && store.writable && (
          <button
            onClick={() => edit({ op: "rename", folder })}
            title="重命名当前合集"
            aria-label="重命名当前合集"
          >
            <Pencil />
          </button>
        )}
        {store.writable && (
          <button onClick={() => edit({ op: "create" })} title="新建合集" aria-label="新建合集">
            <FolderPlus />
          </button>
        )}
      </div>
      {grouped.roots.map((c) => (
        <Branch
          key={c.id}
          node={c}
          toggle={toggle}
          view={view}
          choose={(id) => choose({ collection: id, scope: "all" })}
        />
      ))}
      {!!grouped.tags.length && (
        <>
          <button
            className="wp-folder wp-tag-toggle"
            aria-expanded={tags}
            onClick={() => show(!tags)}
          >
            <Tag />
            <span>标签 · {grouped.tags.length}</span>
            {tags ? <ChevronDown /> : <ChevronRight />}
          </button>
          {tags && (
            <div className="wp-tags">
              <input
                type="search"
                placeholder="查找标签"
                aria-label="查找标签"
                value={find}
                onChange={(e) => set(e.target.value)}
              />
              {grouped.tags
                .filter(([tag]) => clean(tag).includes(clean(find)))
                .map(([tag, count]) => (
                  <button
                    key={tag}
                    className="wp-folder"
                    title={tag}
                    aria-pressed={view.tag === tag}
                    onClick={() => choose({ tag: view.tag === tag ? "" : tag })}
                  >
                    <span>{tag}</span>
                    <small>{count}</small>
                  </button>
                ))}
            </div>
          )}
        </>
      )}
    </aside>
  )
}

export function CollectionEditor({ editor, grouped, store, close, view }) {
  const [text, edit] = useState(editor.folder?.name ?? "")
  const [parent, pick] = useState(view.collection ?? "")
  const [busy, set] = useState(false)
  const [error, warn] = useState("")
  const [find, search] = useState("")
  const box = useRef(null)
  useLayoutEffect(() => {
    const dialog = box.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const { folder, op, item } = editor
  const assigning = op === "assign"
  const title = assigning ? "管理合集" : folder ? "重命名合集" : "新建合集"
  const folders = [...grouped.folders.values()].sort((a, b) =>
    a.path.join("/").localeCompare(b.path.join("/"), "zh-CN", { numeric: true }),
  )
  const current = item && grouped.rows.find((r) => r.id === item.id)
  async function submit(values) {
    if (busy) return
    set(true)
    warn("")
    try {
      await store.update(values)
      if (!assigning) close()
    } catch (e) {
      warn(e.message)
    } finally {
      set(false)
    }
  }
  return (
    <dialog
      ref={box}
      className="wp-dialog"
      aria-label={title}
      onClose={close}
      onCancel={(e) => {
        if (busy) e.preventDefault()
      }}
      onClick={(e) => {
        if (e.target === box.current && !busy) close()
      }}
    >
      <div className="wp-dialog-inner">
        <div className="wp-dialog-title">
          <strong>{title}</strong>
          <button aria-label="关闭合集设置" disabled={busy} onClick={close}>
            <X />
          </button>
        </div>
        {assigning ? (
          <>
            <p>{item.name}</p>
            <input
              type="search"
              aria-label="搜索合集"
              value={find}
              onChange={(e) => search(e.target.value)}
              placeholder="搜索合集"
            />
            <div className="wp-members">
              {folders
                .filter((f) => clean(f.path.join(" ")).includes(clean(find)))
                .map((f) => {
                  const on = current?.direct.includes(f.id)
                  return (
                    <button
                      key={f.id}
                      aria-pressed={on}
                      disabled={busy || !current}
                      onClick={() =>
                        submit({ op: on ? "remove" : "assign", id: f.id, itemId: item.id })
                      }
                    >
                      <span>{f.path.join(" › ")}</span>
                      {on && <Check />}
                    </button>
                  )
                })}
            </div>
            <small>点击加入或移出，修改即时保存。</small>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!text.trim()) return
              void submit(
                folder
                  ? { op, id: folder.id, name: text.trim() }
                  : { op, name: text.trim(), parentId: parent || null },
              )
            }}
          >
            {!folder && (
              <label>
                上级合集
                <select
                  aria-label="上级合集"
                  value={parent}
                  disabled={busy}
                  onChange={(e) => pick(e.target.value)}
                >
                  <option value="">顶层</option>
                  {folders.map((f) => (
                    <option value={f.id} key={f.id}>
                      {f.path.join(" › ")}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              合集名称
              <input
                autoFocus
                aria-label="合集名称"
                value={text}
                disabled={busy}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <button
              className="wp-open"
              type="submit"
              disabled={busy || !text.trim() || text.trim() === folder?.name}
            >
              {folder ? "保存" : "创建"}
            </button>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </dialog>
  )
}
