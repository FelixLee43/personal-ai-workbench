import { useLayoutEffect, useState, useRef } from "react"
import { Plus, LibraryBig, ChevronDown, FileText, FolderOpen, X, ListTree } from "lucide-react"
import "./local-controls.css"

export function LocalControls({ study, data, create, browse, flush }) {
  const [creating, setCreating] = useState(false)
  const [menu, setMenu] = useState(false)
  const anchor = useRef(null)
  useLayoutEffect(() => {
    if (!menu) return
    const outside = (e) => {
      if (!anchor.current?.contains(e.target)) setMenu(false)
    }
    const key = (e) => {
      if (e.key === "Escape") setMenu(false)
    }
    document.addEventListener("pointerdown", outside)
    document.addEventListener("keydown", key)
    return () => {
      document.removeEventListener("pointerdown", outside)
      document.removeEventListener("keydown", key)
    }
  }, [menu])
  const go = (kind) => {
    setMenu(false)
    browse(kind)
  }
  return (
    <>
      <button onClick={() => go("tree")} title="项目列表">
        <ListTree size={16} />
        项目列表
      </button>
      <div ref={anchor} className="local-assets">
        <button onClick={() => setMenu(!menu)} aria-expanded={menu}>
          <LibraryBig size={16} />
          资产
          <ChevronDown size={13} />
        </button>
        {menu && (
          <div className="local-menu">
            <button onClick={() => go("papers")}>
              <FileText size={16} />
              文献库
            </button>
            <button onClick={() => go("assets")}>
              <FolderOpen size={16} />
              资料与方法
            </button>
          </div>
        )}
      </div>
      <button className="local-new" onClick={() => setCreating(true)}>
        <Plus size={16} />
        新建项目
      </button>
      {creating && (
        <CreateProject {...{ data, study, create, flush }} close={() => setCreating(false)} />
      )}
    </>
  )
}

function CreateProject({ data, study, create, flush, close }) {
  const dialog = useRef(null)
  const [busy, wait] = useState(false)
  const [error, fail] = useState("")
  const parents = study.data.nodes.filter((n) => data.localIds.includes(n.id))
  useLayoutEffect(() => {
    const d = dialog.current
    d.showModal()
    d.querySelector("input")?.focus()
    return () => d.close()
  }, [])
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    if (!fields.title.trim()) return fail("请填写项目名称")
    wait(true)
    try {
      if (!(await flush())) throw Error("请先处理面板保存问题")
      await create(fields)
    } catch (err) {
      fail(err.message)
      wait(false)
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-label="新建项目"
      className="project-dialog"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form onSubmit={submit}>
        <header>
          <strong>新建项目</strong>
          <button type="button" disabled={busy} aria-label="关闭新建项目" onClick={close}>
            <X size={18} />
          </button>
        </header>
        <label>
          项目名称
          <input required name="title" maxLength={100} placeholder="例如，毕业设计或旅行计划" />
        </label>
        <div className="project-fields">
          <label>
            类型
            <select name="form">
              {data.forms.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            上级项目
            <select name="parent">
              <option value="">无 · 独立项目</option>
              {parents.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          负责人
          <input name="owner" maxLength={60} placeholder="可选" />
        </label>
        <label>
          项目说明
          <textarea
            rows={5}
            name="summary"
            maxLength={4000}
            placeholder="写下目标、思路和下一步。支持 Markdown。"
          />
        </label>
        {error && <div role="alert">{error}</div>}
        <footer>
          <small>保存为本机 Markdown 文件</small>
          <button type="button" onClick={close} disabled={busy}>
            取消
          </button>
          <button className="local-new" disabled={busy}>
            {busy ? "正在保存…" : "创建并打开"}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
