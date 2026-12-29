import { useEffect, useLayoutEffect, useState, useRef } from "react"
import {
  Settings2,
  Search,
  X,
  ChartNoAxesColumn,
  SlidersHorizontal,
  Database,
  MessagesSquare,
  RotateCcw,
  PanelTopOpen,
  LayoutGrid,
} from "lucide-react"
import { LocalControls } from "./LocalControls"
import { labels } from "./ModelPicker"
import "./workbench-bar.css"

const tabs = [
  ["general", "常规", SlidersHorizontal],
  ["chat", "对话", MessagesSquare],
  ["statistics", "统计", ChartNoAxesColumn],
  ["data", "资料与版本", Database],
]
const choices = [
  ["restore", "恢复上次窗口和布局"],
  ["empty", "空白窗口"],
  ["cluster", "科研星团"],
  ["tree", "研究列表"],
  ["papers", "文献库"],
  ["temporary", "临时对话"],
  ["four", "四栏布局"],
]
function Settings({ data, study, close, restore, back }) {
  const desk = window.researchDesk
  const box = useRef(null)
  const [tab, setTab] = useState(desk ? "general" : "statistics")
  const [prefs, set] = useState(desk?.preferences)
  const [models, load] = useState(null)
  const [result, note] = useState("")
  const [pending, busy] = useState(false)
  const [saved, mark] = useState(desk?.preferences)
  const [, refresh] = useState(0)
  useLayoutEffect(() => {
    const d = box.current
    d.showModal()
    return () => d.close()
  }, [])
  useEffect(() => {
    const draw = () => refresh((n) => n + 1)
    window.addEventListener("wb:metadata", draw)
    window.addEventListener("wb:library-added", draw)
    return () => {
      window.removeEventListener("wb:metadata", draw)
      window.removeEventListener("wb:library-added", draw)
    }
  }, [])
  useEffect(() => {
    if (tab !== "chat" || models || !desk) return
    let active = true
    desk
      .request({ kind: "chat_models" })
      .then((v) => {
        if (active) load(v)
      })
      .catch((e) => {
        if (active) note(e.message)
      })
    return () => {
      active = false
    }
  }, [tab, models, desk])
  const stats = data.counts
  const rows = study.data.nodes.filter((n) => !n.reader?.navigation)
  const library = data.papers?.library
  const metrics = [
    ["研究正文", rows.filter((n) => n.status !== "proposal").length],
    ["提议", rows.filter((n) => n.status === "proposal").length],
    ["导航与资料", stats.pages - rows.length],
    ["发展事件", stats.events],
    ["承接关系", stats.edges],
    ["科研资产", stats.items],
    ["工作包", stats.packages],
    ["全部文献", library?.items.length],
    ["其中待核", library?.items.filter((i) => i.status === "pending").length],
    ["PDF 原件", library && new Set(library.files.map((f) => f.sha256)).size],
    ["文献合集", library?.collections.length],
    ["已登记成员", study.data.roles.filter((r) => r.access === "team").length],
  ]
  const model = models?.choices.find((x) => x.model === (prefs?.model || models.model))
  const dirty = JSON.stringify(saved) !== JSON.stringify(prefs)
  function edit(changes) {
    note("")
    set((v) => ({ ...v, ...changes }))
  }
  async function save() {
    busy(true)
    try {
      const v = await desk.request({ kind: "preferences_save", value: prefs })
      desk.preferences = v
      window.dispatchEvent(new CustomEvent("wb:preferences", { detail: v }))
      set(v)
      mark(v)
      note("已保存")
    } catch (e) {
      note(e.message)
    } finally {
      busy(false)
    }
  }
  async function check() {
    busy(true)
    try {
      const out = await desk.request({ kind: "check_edition" })
      note(out.changed ? "已开始同步" : "当前资料已是最新版")
    } catch (e) {
      note(e.message)
    } finally {
      busy(false)
    }
  }
  return (
    <dialog
      ref={box}
      className="wb-settings"
      aria-label="工作台设置"
      onClose={close}
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === box.current) close()
      }}
    >
      <div className="wb-frame">
        <header>
          <strong>设置</strong>
          <button aria-label="关闭设置" onClick={close}>
            <X size={18} />
          </button>
        </header>
        <nav>
          {tabs
            .filter(([id]) => desk || !["chat", "general"].includes(id))
            .map(([key, title, Icon]) => (
              <button
                key={key}
                aria-pressed={key === tab}
                onClick={() => {
                  setTab(key)
                  note("")
                }}
              >
                <Icon size={16} />
                {title}
              </button>
            ))}
        </nav>
        <section>
          {tab === "general" && (
            <>
              <h2>启动与窗口</h2>
              <label>
                启动时打开
                <select value={prefs.startup} onChange={(e) => edit({ startup: e.target.value })}>
                  {choices.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <p>下次打开工作台时生效。手动新建的窗口始终为空白。</p>
              <h2>当前窗口</h2>
              <button
                className="wb-row-action"
                onClick={() => {
                  close()
                  restore()
                }}
              >
                <LayoutGrid size={15} />
                恢复四栏布局
              </button>
              {back && (
                <button
                  className="wb-row-action"
                  onClick={() => {
                    close()
                    back()
                  }}
                >
                  <RotateCcw size={15} />
                  返回原布局
                </button>
              )}
              <p>
                Ctrl + P 快速打开　Ctrl + B 切换侧栏
                <br />
                Ctrl + N 新建空白页　Ctrl + Shift + N 新建窗口
              </p>
            </>
          )}
          {tab === "chat" && (
            <>
              <h2>对话默认值</h2>
              <label>
                默认模型
                <select
                  aria-label="默认模型"
                  disabled={!models}
                  value={prefs.model || ""}
                  onChange={(e) => {
                    const m = models.choices.find((i) => i.model === e.target.value)
                    edit({ model: m?.model || null, effort: m?.effort || null })
                  }}
                >
                  <option value="">{models ? "沿用 Codex 与对话设置" : "正在读取可用模型…"}</option>
                  {models?.choices.map((m) => (
                    <option key={m.model} value={m.model}>
                      {m.name}
                    </option>
                  ))}
                  {models && prefs.model && !model && (
                    <option value={prefs.model} disabled>
                      原模型已不可用
                    </option>
                  )}
                </select>
              </label>
              <label>
                默认思考强度
                <select
                  aria-label="默认思考强度"
                  disabled={!model?.efforts.length}
                  value={prefs.effort || ""}
                  onChange={(e) => edit({ model: model.model, effort: e.target.value })}
                >
                  {!prefs.effort && (
                    <option value="" disabled>
                      沿用对话设置
                    </option>
                  )}
                  {model?.efforts.map((e) => (
                    <option key={e} value={e}>
                      {labels[e] || e}
                    </option>
                  ))}
                </select>
              </label>
              <p>
                发送时优先使用输入栏的选择。默认值适用于工作台发起的新轮次，进行中的补充沿用当前轮次。
              </p>
              <button className="wb-row-action" onClick={() => edit({ model: null, effort: null })}>
                <RotateCcw size={15} />
                沿用 Codex 与对话设置
              </button>
            </>
          )}
          {tab === "statistics" && (
            <>
              <h2>工作区统计</h2>
              <dl>
                {metrics
                  .filter(([, v]) => v != null)
                  .map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v.toLocaleString("zh-CN")}</dd>
                    </div>
                  ))}
              </dl>
            </>
          )}
          {tab === "data" && (
            <>
              <h2>资料与版本</h2>
              <p>
                {window.localWorkbench
                  ? "个人工作台 · 本机"
                  : "科研工作台 " + (desk?.version || "· 本机试读")}
                <br />
                正文 {stats.studyEdition.slice(0, 10)}　资产 {stats.assetEdition.slice(0, 10)}
              </p>
              {desk && (
                <button className="wb-row-action" disabled={pending} onClick={check}>
                  <Database size={16} />
                  立即检查更新
                </button>
              )}
              {desk && <p>保存后自动同步到所有窗口。若文件尚未写完，将保留可读内容。</p>}
              <h2>来源</h2>
              <p>
                {[data.sources.root, data.locations?.assets, data.locations?.library]
                  .filter(Boolean)
                  .join("\n")}
              </p>
              {desk ? (
                <p>面板和团队草稿跨窗共享。关闭所有窗口后清空未发草稿，临时对话随所属窗口结束。</p>
              ) : (
                <p>面板与正文批注保存在当前浏览器。刷新后临时对话及未发送的草稿会清空。</p>
              )}
            </>
          )}
        </section>
        <footer>
          <span role="status">{result || (dirty ? "尚未保存" : "")}</span>
          {desk && (
            <button className="wb-save" onClick={save} disabled={!dirty || pending}>
              保存设置
            </button>
          )}
        </footer>
      </div>
    </dialog>
  )
}
export function installBar(data, study, create) {
  return function Bar({ browse, flush, find, restore, back, closed, reopen }) {
    const desk = window.researchDesk
    const [opened, set] = useState(false)
    const [error, note] = useState(data.pendingSources ? "正文已更新，部分关联待核" : "")
    useEffect(() => {
      const sync = (e) => note(e.detail)
      window.addEventListener("wb:source-status", sync)
      return () => window.removeEventListener("wb:source-status", sync)
    }, [])
    function newWindow() {
      note("")
      desk.request({ kind: "desk_new" }).catch((e) => note(e.message))
    }
    useEffect(() => {
      const handle = (e) => {
        if (!e.ctrlKey || e.altKey || e.isComposing || e.repeat || opened) return
        if (e.key === ",") {
          e.preventDefault()
          set(true)
        }
        if (desk && e.shiftKey && e.key.toLowerCase() === "n") {
          e.preventDefault()
          newWindow()
        }
      }
      window.addEventListener("keydown", handle)
      return () => window.removeEventListener("keydown", handle)
    }, [opened])
    return (
      <>
        <b>
          {create ? "个人工作台" : desk ? "科研工作台" : "科研试读"}
          {desk && <small title="窗口编号"> {desk.slot}</small>}
        </b>
        <button
          className="wb-search"
          aria-label="快速打开"
          title="快速打开 (Ctrl+P)"
          onClick={find}
        >
          <Search size={15} />
          <span>快速打开</span>
          <kbd>Ctrl P</kbd>
        </button>
        <div className="wb-tools">
          {create && <LocalControls {...{ browse, flush, create, data, study }} />}
          {closed && (
            <button title="恢复标签 (Ctrl+Shift+T)" aria-label="恢复标签" onClick={reopen}>
              <RotateCcw size={16} />
            </button>
          )}
          {desk && (
            <button title="新建窗口 (Ctrl+Shift+N)" aria-label="新建窗口" onClick={newWindow}>
              <PanelTopOpen size={16} />
              <span>新建窗口</span>
            </button>
          )}
          <button title="设置 (Ctrl+,)" aria-label="设置" onClick={() => set(true)}>
            <Settings2 size={17} />
          </button>
        </div>
        {error && (
          <button role="alert" onClick={() => note("")}>
            {error} ×
          </button>
        )}
        {opened && <Settings {...{ data, study, restore, back }} close={() => set(false)} />}
      </>
    )
  }
}
