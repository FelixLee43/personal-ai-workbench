import { useState, useLayoutEffect, useRef } from "react"
import { X } from "lucide-react"
import { typeNames } from "./model.mjs"

const fields = [
  ["title", "原文题名"],
  ["translatedTitle", "中文题名"],
  ["creators", "作者", "每行一名作者，保留署名顺序"],
  ["year", "年份"],
  ["publication", "期刊或出版来源"],
  ["issn", "ISSN"],
  ["doi", "DOI"],
  ["type", "题录类型"],
  ["isbn", "ISBN"],
  ["tags", "标签", "每行一个标签"],
  ["abstract", "摘要", "摘要原文"],
]
const lines = (value) =>
  value
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter(Boolean)

export function Metadata({ item, store, close, projects = [] }) {
  const box = useRef(null)
  const pending = item.status === "pending"
  const title = pending ? "核对题录" : "编辑题录"
  const [confirm, set] = useState(false)
  const [busy, saving] = useState(false)
  const [error, warn] = useState("")
  useLayoutEffect(() => {
    const dialog = box.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    const form = new FormData(e.currentTarget)
    const values = Object.fromEntries(
      fields.map(([key]) => {
        const value = form.get(key).trim()
        return [key, ["creators", "tags"].includes(key) ? lines(value) : value]
      }),
    )
    if (projects.length) values.projectIds = form.getAll("projectIds")
    if (!values.title) {
      warn("请填写原文题名。")
      return
    }
    saving(true)
    warn("")
    try {
      await store.metadata(item, values, pending && confirm)
      close()
    } catch (e) {
      warn(e.message || "尚未收到保存回执")
    } finally {
      saving(false)
    }
  }
  return (
    <dialog
      ref={box}
      className="wp-dialog wp-metadata-dialog"
      aria-label={title}
      onCancel={(e) => {
        if (busy) e.preventDefault()
      }}
      onClose={close}
    >
      <div className="wp-dialog-inner">
        <div className="wp-dialog-title">
          <strong>{title}</strong>
          <button aria-label="关闭题录编辑" disabled={busy} onClick={close}>
            <X />
          </button>
        </div>
        <form onSubmit={submit}>
          <div className="wp-meta-fields">
            {fields.map(([key, label, hint]) => {
              const value = Array.isArray(item[key]) ? item[key].join("\n") : (item[key] ?? "")
              return (
                <label key={key} className={"wp-meta-" + key}>
                  {label}
                  {key === "type" ? (
                    <select
                      name={key}
                      aria-label={label}
                      defaultValue={value || "document"}
                      disabled={busy}
                    >
                      {value && !Object.hasOwn(typeNames, value) && (
                        <option value={value}>{value}</option>
                      )}
                      {Object.entries(typeNames).map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  ) : hint ? (
                    <textarea
                      name={key}
                      aria-label={label}
                      placeholder={hint}
                      rows={key === "abstract" ? 4 : 2}
                      defaultValue={value}
                      disabled={busy}
                    />
                  ) : (
                    <input
                      name={key}
                      aria-label={label}
                      defaultValue={value}
                      required={key === "title"}
                      disabled={busy}
                      autoFocus={key === "title"}
                    />
                  )}
                </label>
              )
            })}
          </div>
          {projects.length > 0 && (
            <fieldset className="wp-projects">
              <legend>关联项目</legend>
              {projects.map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    name="projectIds"
                    value={p.id}
                    defaultChecked={item.projectIds?.includes(p.id)}
                  />
                  {p.title}
                </label>
              ))}
            </fieldset>
          )}
          {error && <p role="alert">{error}。当前输入仍保留。</p>}
          <div className="wp-meta-footer">
            {pending ? (
              <label>
                <input
                  type="checkbox"
                  aria-label="确认题录"
                  checked={confirm}
                  disabled={busy}
                  onChange={(e) => set(e.target.checked)}
                />
                确认题录，移出待核列表
              </label>
            ) : (
              <small>修改题录，保留原件和研究用途。</small>
            )}
            <button className="wp-open" disabled={busy}>
              {busy ? "保存中…" : pending && confirm ? "确认并保存" : "保存题录"}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  )
}
