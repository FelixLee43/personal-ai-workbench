import { useState, type ReactNode } from "react"
import {
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  GitFork,
  LibraryBig,
  Map as MapIcon,
  MessageSquare,
  MessageSquarePlus,
  ListTree,
  Orbit,
  PanelLeftClose,
  PanelsTopLeft,
  Plus,
  Search,
  SquareDashed,
  X,
} from "lucide-react"
import type { ResearchActions, ResearchData, View } from "../api"
import { readNode, useObjectControls, type ObjectControls } from "../ObjectMenu"
import type { Entry, navigation } from "./navigation"
import type { Boards, Group, Tab } from "./layout"
import { current, entryName, graphKinds, graphTitles } from "./layout"
import { track } from "./pointer"

const graphIcons = { cluster: <Orbit />, timeline: <GitFork />, tree: <ListTree /> }

type Open = (view: View) => void
type Sources = {
  data: ResearchData
  quickOpen?: () => void
  hasAssets?: boolean
  hasPapers?: boolean
  actions?: ResearchActions
  nav: ReturnType<typeof navigation>
  boards: Boards
  projectId: string | null
  open: Open
  createBoard(): void
}

function Section({
  title,
  action,
  collapsed = false,
  children,
}: {
  title: string
  action?: ReactNode
  collapsed?: boolean
  children: ReactNode
}) {
  const [expanded, set] = useState(!collapsed)
  return (
    <div className="aw-section">
      <div className="aw-section-title">
        <button aria-expanded={expanded} onClick={() => set(!expanded)}>
          <ChevronRight className={expanded ? "aw-turn" : ""} />
          {title}
        </button>
        {action}
      </div>
      {expanded && children}
    </div>
  )
}

function NodeRow({
  entry,
  controls,
  depth,
  result = false,
  expand = false,
}: {
  entry: Entry
  controls: ObjectControls
  depth: number
  result?: boolean
  expand?: boolean
}) {
  const { node, via } = entry
  const [expanded, set] = useState(!result && expand && node.kind === "project")
  const kids = entry.children.filter((c) => c.node.status !== "proposal")
  const label =
    node.status === "proposal"
      ? result
        ? node.title
        : (node.shortTitle ?? node.title)
      : entryName(node, !result)
  const name = label + (via ? "（经" + (via.shortTitle ?? via.title) + "）" : "")
  const Icon = kids.length ? (expanded ? FolderOpen : Folder) : FileText
  const context = controls.context(node, via?.id)
  const activate = () => controls.read(node.id)
  const toggle = () => set((old) => !old)
  return (
    <>
      <div className="aw-nav-row" style={{ paddingLeft: depth * 13 + 3 }}>
        {kids.length > 0 ? (
          <button
            className="aw-disclose"
            aria-expanded={expanded}
            aria-label={(expanded ? "收起" : "展开") + node.title + " 子项"}
            {...context}
            onClick={(e) => {
              if (e.detail < 2) toggle()
            }}
          >
            <ChevronRight className={expanded ? "aw-turn" : ""} />
          </button>
        ) : (
          <span className="aw-indent" />
        )}
        <button
          className="aw-entry"
          title={name + (kids.length ? " · 双击展开或收起" : "") + " · 右键查看操作"}
          aria-label={"打开" + name}
          aria-expanded={kids.length ? expanded : undefined}
          {...context}
          onKeyDown={(e) => {
            if (kids.length && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
              e.preventDefault()
              set(e.key === "ArrowRight")
            } else context.onKeyDown(e)
          }}
          onClick={(e) => controls.click(e, activate, kids.length ? toggle : activate)}
        >
          <Icon />
          <span className={result ? "aw-result" : undefined}>
            {label}
            {via && <small>参与入口 · {via.shortTitle ?? via.title}</small>}
          </span>
        </button>
      </div>
      {expanded &&
        kids.map((child) => (
          <NodeRow key={child.node.id} entry={child} controls={controls} depth={depth + 1} />
        ))}
    </>
  )
}

export function Sidebar({
  data,
  hasAssets,
  hasPapers,
  actions,
  nav,
  boards,
  projectId,
  open,
  createBoard,
  groups,
  label,
  focusId,
  select,
  width,
  resize,
  hide,
}: Sources & {
  groups: Group[]
  label: (t: Tab) => string
  focusId: string
  select: (g: Group, t: Tab) => void
  width: number
  resize: (value: number) => void
  hide: () => void
}) {
  const [filter, search] = useState("")
  const controls = useObjectControls({ data, actions, open })
  const query = filter.trim().toLocaleLowerCase()
  const matches = (s: string) => s.toLocaleLowerCase().includes(query)
  const project = projectId ? nav.roots[0]?.node : undefined
  const entry = (v: View, name: string, icon: ReactNode) => (
    <button
      className="aw-entry"
      key={JSON.stringify(v)}
      title={name}
      aria-label={"打开" + name}
      onClick={() => open(v)}
    >
      {icon}
      <span>{name}</span>
    </button>
  )
  const roles = data.roles.filter(
    (r) => (!projectId || r.projectId === projectId || r.projectId === null) && matches(r.name),
  )
  const tabs = groups.flatMap((g) => g.tabs.filter((t) => matches(label(t))).map((t) => ({ g, t })))
  const results = query
    ? nav.items.filter(
        ({ node, via }) =>
          matches(entryName(node)) || matches(node.shortTitle ?? "") || matches(via?.title ?? ""),
      )
    : nav.roots
  const guides = results.filter(({ node }) => node.reader?.navigation)
  const research = results.filter(
    ({ node }) => !node.reader?.navigation && node.status !== "proposal",
  )
  const proposals = nav.items.filter(
    ({ node }) =>
      node.status === "proposal" &&
      (!query || matches(entryName(node)) || matches(node.shortTitle ?? "") || matches("提议")),
  )
  const found = new Set(results.map(({ node }) => node.id))
  const panels = boards.list.filter(
    (b) => matches(b.name) || b.nodeIds?.some((id) => found.has(id)),
  )
  const views = graphKinds.filter(
    (kind) => matches(graphTitles[kind]) || (kind === "tree" && matches("项目列表")),
  )
  const showAssets = hasAssets && (matches("科研资产") || matches("资料与方法"))
  const showPapers = hasPapers && (matches("资产") || matches("论文列表") || matches("文献库"))
  return (
    <aside className="aw-side" style={{ width }} aria-label="工作区侧栏">
      {controls.menu}
      <div className="aw-side-caption">
        <strong title={project?.title}>{project?.shortTitle ?? project?.title ?? "总目录"}</strong>
        <button onClick={hide} title="收起侧栏 (Ctrl+B)" aria-label="收起侧栏">
          <PanelLeftClose />
        </button>
      </div>
      <div className="aw-search">
        <Search />
        <input
          aria-label="筛选侧栏"
          value={filter}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") search("")
          }}
          placeholder="查找项目、面板或对话"
        />
        {filter && (
          <button aria-label="清除筛选" onClick={() => search("")}>
            <X />
          </button>
        )}
      </div>
      <div className="aw-side-list">
        {!!tabs.length && (
          <Section
            key={query ? "results" : "open"}
            title="已打开"
            collapsed={!query}
            action={<span className="aw-tab-count">{tabs.length}</span>}
          >
            {tabs.map(({ g, t }, i) => (
              <div key={t.id}>
                {tabs[i - 1]?.g !== g && groups.length > 1 && (
                  <div className="aw-tab-group">分栏 {groups.indexOf(g) + 1}</div>
                )}
                <button
                  key={t.id}
                  className="aw-entry"
                  data-current={focusId === g.id && current(g) === t}
                  aria-label={"定位到" + label(t)}
                  title={label(t)}
                  onClick={() => select(g, t)}
                >
                  <PanelsTopLeft />
                  <span>{label(t)}</span>
                </button>
              </div>
            ))}
          </Section>
        )}
        {!!views.length && (
          <Section title={window.localWorkbench ? "项目视图" : "研究视图"}>
            {views.map((kind) =>
              entry(
                { kind },
                window.localWorkbench && kind === "tree" ? "项目列表" : graphTitles[kind],
                graphIcons[kind],
              ),
            )}
          </Section>
        )}
        {(showAssets || showPapers) && (
          <Section title="资产">
            {showAssets &&
              entry(
                { kind: "assets" },
                window.localWorkbench ? "资料与方法" : "科研资产",
                <LibraryBig />,
              )}
            {showPapers && entry({ kind: "papers" }, "文献库", <FileText />)}
          </Section>
        )}
        {!!guides.length && (
          <Section key={query ? "matched-guides" : "guides"} title="导读与资料" collapsed={!query}>
            {guides.map(({ node }) =>
              entry(
                { kind: "read", nodeId: node.id },
                data.nodes.find((n) => n.id === node.id)?.shortTitle ?? node.title,
                <FileText />,
              ),
            )}
          </Section>
        )}
        {!!research.length && (
          <Section title={window.localWorkbench ? "项目目录" : "研究目录"}>
            {research.map((item) => (
              <NodeRow
                key={(query ? "result:" : "root:") + item.node.id}
                entry={item}
                controls={controls}
                depth={0}
                result={!!query}
                expand={data.schema === 1 || !!projectId}
              />
            ))}
          </Section>
        )}
        {!!proposals.length && (
          <Section key={query ? "matched-proposals" : "proposals"} title="提议" collapsed={!query}>
            {proposals.map(({ node }) => (
              <NodeRow
                key={node.id}
                entry={{ node, children: [] }}
                controls={controls}
                depth={0}
                result={!!query}
              />
            ))}
          </Section>
        )}
        {!!panels.length && (
          <Section
            title="讨论面板"
            action={
              <button aria-label="新建空白面板" title="新建空白面板" onClick={createBoard}>
                <Plus />
              </button>
            }
          >
            {panels.map((p) => entry({ kind: "board", boardId: p.id }, p.name, <SquareDashed />))}
          </Section>
        )}
        {(!!roles.length || !query) && (
          <Section title="对话">
            {!query && (!roles.length || (project && !project.roleId)) && (
              <small>{project ? "本项目未绑定模拟联系人" : "此资料集没有模拟联系人"}</small>
            )}
            {roles.map((r) => entry({ kind: "chat", roleId: r.id }, r.name, <MessageSquare />))}
          </Section>
        )}
        {!tabs.length &&
          !results.length &&
          !proposals.length &&
          !panels.length &&
          !roles.length &&
          !views.length &&
          !showAssets &&
          !showPapers && <p>没有匹配项</p>}
      </div>
      <div
        className="aw-side-size"
        role="separator"
        aria-label="调整侧栏宽度"
        aria-orientation="vertical"
        onDoubleClick={() => resize(210)}
        onPointerDown={(e) => {
          const left = e.currentTarget.parentElement!.getBoundingClientRect().left
          e.preventDefault()
          track(
            e,
            (p) => resize(Math.max(166, Math.min(360, Math.round(p.clientX - left)))),
            () => {},
          )
        }}
      />
    </aside>
  )
}

export function BlankPane({
  quickOpen,
  data,
  actions,
  nav,
  boards,
  projectId,
  open,
  createBoard,
  hasAssets,
  hasPapers,
}: Sources) {
  const roles = data.roles.filter((r) => !projectId || !r.projectId || r.projectId === projectId)
  const questions = nav.items.filter(({ node }) => data.schema === 2 || node.kind === "question")
  return (
    <div className="aw-blank">
      <div className="aw-blank-inner">
        <strong>在此栏打开</strong>
        <div className="aw-choices">
          {quickOpen && (
            <button onClick={quickOpen}>
              <Search />
              查找研究、对话或面板
            </button>
          )}
          {data.roles[0]?.access === "study" && data.roles[0].id === "trial-codex" && (
            <button onClick={() => open({ kind: "chat", roleId: data.roles[0].id })}>
              <MessageSquarePlus />
              新建临时对话
            </button>
          )}
          {graphKinds.map((kind) => (
            <button key={kind} onClick={() => open({ kind })}>
              {graphIcons[kind]}
              {graphTitles[kind]}
            </button>
          ))}
          {hasAssets && (
            <button onClick={() => open({ kind: "assets" })}>
              <LibraryBig />
              科研资产
            </button>
          )}
          {hasPapers && (
            <button onClick={() => open({ kind: "papers" })}>
              <FileText />
              文献库
            </button>
          )}
          <button onClick={createBoard}>
            <Plus />
            新建空白面板
          </button>
        </div>
        {!quickOpen && (
          <>
            <label>
              <FileText />
              <select
                value=""
                aria-label="在此栏打开问题"
                onChange={(e) => readNode({ actions, open }, e.target.value)}
              >
                <option disabled value="">
                  {data.schema === 2 ? "选择项目、问题或提议" : "选择研究问题"}
                </option>
                {questions.map((q) => (
                  <option key={q.node.id} value={q.node.id}>
                    {entryName(q.node)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <MessageSquare />
              <select
                value=""
                aria-label="在此栏打开对话"
                disabled={!roles.length}
                onChange={(e) => open({ kind: "chat", roleId: e.target.value })}
              >
                <option disabled value="">
                  {roles.length ? "选择对话" : "暂无模拟联系人"}
                </option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <MapIcon />
              <select
                value=""
                aria-label="在此栏打开面板"
                onChange={(e) => open({ kind: "board", boardId: e.target.value })}
              >
                <option disabled value="">
                  打开已有面板
                </option>
                {boards.list.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <small>也可以从其他栏拖入标签或材料</small>
      </div>
    </div>
  )
}
