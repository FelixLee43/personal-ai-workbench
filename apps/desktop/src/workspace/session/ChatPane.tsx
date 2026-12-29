import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { GripVertical, Paperclip, X } from "lucide-react"
import type { ChatPaneProps, Clip } from "../api"
import { desktopMessage, limit, preview, sessions } from "./controller"
import { DraftAttachments } from "./Attachments"
import { MarkdownBody } from "../files/markdown"
import { prepareContext } from "../study/sharing"
import { Lookup } from "../study/sharing/Lookup"
import "./session.css"
import { Question, Reply, ActivityLog } from "./Conversation"

export function ChatPane(props: ChatPaneProps) {
  return <Pane key={props.roleId} {...props} />
}

function Pane({
  data,
  reading,
  roleId,
  controller,
  changeRole,
  open,
  place,
  quote,
  beginDrag,
  modelPicker,
  openMarkdown,
}: ChatPaneProps) {
  const state = sessions.get(controller)!
  useSyncExternalStore(state.subscribe, state.snapshot)
  const chat = state.chat(roleId)
  const role = state.writable(roleId)
  const localCodex = !!window.localWorkbench && roleId === "local-codex"
  const trial = role?.access === "temporary" ? state.temporary : undefined
  const live = role?.access === "study" ? state.live : undefined
  const name = data.roles.find((r) => r.id === roleId)?.name ?? roleId
  const [show, setShow] = useState(false)
  const [target, setTarget] = useState("")
  const [selection, select] = useState<Clip>()
  const context = useMemo(
    () =>
      reading && !localCodex && (role?.access === "mock" || (live && reading.live === live))
        ? prepareContext(reading, roleId)
        : undefined,
    [reading, role?.access, roleId, live, localCodex],
  )
  function pick(box: HTMLElement, reply: Clip) {
    const s = window.getSelection()
    select(
      s && box.contains(s.anchorNode) && box.contains(s.focusNode) && s.toString().trim()
        ? { ...reply, text: s.toString(), excerpt: true }
        : undefined,
    )
  }
  const list = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const last = chat.turns.at(-1)
  useLayoutEffect(() => {
    if (list.current && following.current) list.current.scrollTop = list.current.scrollHeight
  }, [last, last?.reply.text, chat.busy])
  const { input, bytes, invalid } = live?.project
    ? desktopMessage(chat, context?.text)
    : preview(chat, context?.text)
  const issue = !role
    ? "接收人只读、未绑定或绑定已变化，请核对后转移草稿。"
    : invalid
      ? "附件缺少内容、来源或版本，请移除后重新引用。"
      : !live?.project && bytes > limit
        ? "超过 32 KiB，请缩小选段或删减文字。"
        : ""
  const choices = data.roles.filter((r) => state.writable(r.id))
  return (
    <div className="abc-session" data-trial={trial ? "true" : undefined}>
      <div className="cs-row cs-top">
        {live?.project ? (
          <strong>{name}</strong>
        ) : (
          <select aria-label="当前对话" value={roleId} onChange={(e) => changeRole(e.target.value)}>
            {!data.roles.some((r) => r.id === roleId) && <option value={roleId}>未绑定</option>}
            {data.roles.map((r, i) => (
              <option key={i} value={r.id}>
                {r.name}
                {r.access === "read-only" ? " · 只读" : ""}
              </option>
            ))}
          </select>
        )}
        <span>
          {live?.project
            ? "只读查阅"
            : live
              ? "真实 Codex · 临时"
              : trial
                ? "真实模型"
                : localCodex
                  ? "Codex · 只读"
                  : "本地模拟"}
        </span>
      </div>
      {live?.approval && (
        <div className="cs-test cs-approval">
          <b>待确认 · 仅本次</b>
          <div>{live.approval.reason}</div>
          <code>{live.approval.cwd}</code>
          <pre>{live.approval.detail}</pre>
          {live.approval.canAccept ? (
            <button onClick={() => void live.decide(live.approval!.ticket, true)}>
              允许本次命令
            </button>
          ) : (
            <small>此请求缺少可完整核对的操作范围，不能直接批准。</small>
          )}
          <button onClick={() => void live.decide(live.approval!.ticket, false)}>拒绝</button>
        </div>
      )}
      {live?.issue && (
        <div role="alert" className="cs-test">
          {live.issue}
          <button disabled={chat.busy} onClick={() => void live.refresh()}>
            {live.canReconnect ? (chat.busy ? "连接中…" : "重新连接") : "核对本轮"}
          </button>
        </div>
      )}
      {trial && (
        <div className="cs-test">
          <div className="cs-row">
            {trial.connected ? (
              <>
                <strong>临时 · {trial.label}</strong>
                <button
                  disabled={!!trial.action || (chat.busy && !trial.issue)}
                  onClick={() => {
                    if (window.confirm("结束本次临时对话并清空临时消息？未发送的草稿会保留。"))
                      void trial.end()
                  }}
                >
                  结束测试
                </button>
              </>
            ) : (
              <button disabled={!!trial.action} onClick={() => void trial.start()}>
                {trial.action === "new" ? "新建中…" : "新建临时对话"}
              </button>
            )}
            {trial.connected && trial.issue && (
              <>
                <button disabled={!!trial.action} onClick={() => void trial.refresh()}>
                  核对状态
                </button>
                <button
                  disabled={!!trial.action}
                  onClick={() => {
                    if (window.confirm("断开本地视图？后台可能仍在处理本轮。未发送的草稿会保留。"))
                      trial.detach()
                  }}
                >
                  断开
                </button>
              </>
            )}
          </div>
          {trial.issue && <div role="alert">{trial.issue}</div>}
        </div>
      )}
      <div
        className="cs-log"
        ref={list}
        onScroll={(e) => {
          const box = e.currentTarget
          following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 55
        }}
      >
        {!last && (
          <div className="cs-empty">
            <strong>{name}</strong>
            <p>
              {live?.project
                ? "可查阅研究、文献和面板，也可以连续追问。关窗后不会出现在项目历史中。"
                : live
                  ? "示例研究候选稿只读测试。点击发送调用真实模型，批注和已开放的板面按需查阅。关闭试读后临时对话结束。"
                  : trial
                    ? "只连接新建的空白对话。发送会调用真实 Codex，包含草稿和附入的文字。关闭标签不会结束测试。"
                    : localCodex
                      ? "点击发送后，Codex 会收到问题、所附文字和最近三轮对话。刷新后会话清空。"
                      : window.localWorkbench
                        ? "当前为本地模拟。要使用真实模型，请在上方对话菜单选择 Codex · 临时对话。"
                        : "拖入材料或写下问题，点击发送后开始模拟回复。关闭窗口后清空对话和草稿。"}
            </p>
          </div>
        )}
        {chat.turns.map(({ input, elements, reply, time, activity, additions }, i) => {
          const accesses = live?.accesses.filter((item) => item.turn === reply.sourceId) ?? []
          const running = (chat.busy || trial?.blocked) && i === chat.turns.length - 1
          const excerpt = context && selection?.sourceId === reply.sourceId ? selection : undefined
          return (
            <div key={reply.sourceId}>
              <Question text={input} elements={elements} />
              {additions?.map((message, index) => (
                <Question key={index} {...message} />
              ))}
              <ActivityLog items={activity} live={!!running} />
              {live && (!live.project || accesses.length > 0) && (
                <details className="cs-access">
                  <summary>本轮查阅 · {accesses.length} 次</summary>
                  {accesses.map((a, j) => (
                    <div key={j}>
                      {a.action === "article" ? "原文 · " : ""}
                      {a.title} · {a.bytes ? a.bytes + " 字节" : "未提供"}
                    </div>
                  ))}
                </details>
              )}
              {live?.project ? (
                <Reply
                  clip={reply}
                  time={time}
                  beginDrag={beginDrag}
                  running={!!running}
                  quote={quote}
                >
                  {reply.text ? (
                    <MarkdownBody text={reply.text} open={openMarkdown} />
                  ) : running ? (
                    "回复中…"
                  ) : null}
                </Reply>
              ) : (
                <>
                  {running ? (
                    <strong>
                      {name} · {trial?.blocked ? "待核对" : "回复中"}
                    </strong>
                  ) : (
                    <button
                      type="button"
                      className="cs-grip"
                      onPointerDown={(e) => {
                        if (e.isPrimary && e.button === 0) beginDrag(e, { ...reply })
                      }}
                      onClick={() => open({ kind: "source", clip: { ...reply } })}
                    >
                      <GripVertical />
                      {name}
                    </button>
                  )}
                  <div
                    className="cs-reply"
                    onMouseUp={
                      context && !running ? (e) => pick(e.currentTarget, reply) : undefined
                    }
                    onKeyUp={context && !running ? (e) => pick(e.currentTarget, reply) : undefined}
                  >
                    {(trial || live || localCodex) && !running ? (
                      <MarkdownBody
                        text={reply.text}
                        open={
                          live && window.researchDesk
                            ? (link) => {
                                const revealId = window.researchDesk?.lookup?.(link)
                                if (revealId) open({ kind: "papers", revealId })
                              }
                            : live
                              ? undefined
                              : openMarkdown
                        }
                      />
                    ) : (
                      reply.text
                    )}
                  </div>
                  {!running && (
                    <div className="cs-row">
                      {excerpt && (
                        <button
                          className="cs-grip"
                          title="拖动至面板或对话草稿"
                          onPointerDown={(e) => {
                            if (!e.isPrimary || e.button !== 0) return
                            e.preventDefault()
                            beginDrag(e, excerpt)
                          }}
                          onClick={() => place(excerpt)}
                        >
                          <GripVertical /> 放入选段
                        </button>
                      )}
                      {reply.questionId && (
                        <button
                          type="button"
                          onClick={() => open({ kind: "read", nodeId: reply.questionId! })}
                        >
                          读原问题
                        </button>
                      )}
                      <button type="button" onClick={() => place({ ...reply })}>
                        放到面板
                      </button>
                      <button type="button" onClick={() => quote({ ...(excerpt ?? reply) })}>
                        {excerpt ? "引用选段" : "引用回复"}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )
        })}
      </div>
      <div className="cs-compose">
        {context && !live?.project && <Lookup context={context} live={!!live} />}
        {live?.project ? (
          <DraftAttachments chat={chat} changed={() => state.changed()} />
        ) : (
          <div className="cs-row">
            {chat.clips.map((clip, i) => (
              <div key={i} className="cs-chip">
                <button type="button" title={clip.source} onClick={() => setShow(true)}>
                  <span>
                    {clip.kind === "node" &&
                      !clip.excerpt &&
                      clip.version === data.version &&
                      data.nodes.some((n) => n.id === clip.sourceId && n.status === "proposal") &&
                      "提议 · "}
                    {clip.title}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={"移除附件 " + clip.title}
                  onClick={() => {
                    chat.clips.splice(i, 1)
                    state.changed()
                  }}
                >
                  <X />
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          rows={3}
          aria-label={"写给" + name}
          disabled={!role || trial?.submitting}
          placeholder={live?.canSteer ? "补充到当前轮次…" : "写给" + name + "，可拖入材料"}
          value={chat.text}
          onChange={(e) => {
            chat.text = e.target.value
            state.changed()
          }}
        />
        {issue && <div role="alert">{issue}</div>}
        {live?.supplementIssue && <div role="alert">{live.supplementIssue}</div>}
        <div className={modelPicker ? "cs-row rw-sendbar" : "cs-row"}>
          <button
            type="button"
            title="发送预览"
            aria-label={modelPicker ? "发送预览" : undefined}
            aria-expanded={show}
            onClick={() => setShow(!show)}
          >
            <Paperclip />
            {modelPicker ? (
              chat.clips.length || null
            ) : (
              <>
                {show ? "收起预览" : live ? "发送预览" : "预览与转移"} · {chat.clips.length}
              </>
            )}
          </button>
          {modelPicker}
          <button
            type="button"
            className="cs-send"
            title={live?.canSteer ? "补充到当前轮次" : "发送"}
            disabled={
              !!issue ||
              (chat.busy && !live?.canSteer) ||
              !input.trim() ||
              !!(trial && !trial.canSend) ||
              !!(live && (!context || live.issue))
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") e.preventDefault()
            }}
            onClick={() => {
              following.current = true
              state.send(roleId, context)
            }}
          >
            {live?.project
              ? "发送"
              : trial?.action === "send"
                ? "提交中"
                : chat.busy
                  ? "回复中"
                  : trial || live || localCodex
                    ? "发送到 Codex"
                    : "发送"}
          </button>
        </div>
        {show && (
          <>
            <strong>
              发给{name} · {bytes}
              {!live?.project && " / " + limit} 字节
            </strong>
            <pre>{input || "草稿为空"}</pre>
            {!live && (
              <div className="cs-row">
                <select
                  aria-label="转移目标"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  <option value="">选择接收人</option>
                  {choices
                    .filter((r) => r.id !== roleId)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  disabled={!target || !input}
                  onClick={() => {
                    if (state.move(roleId, target)) open({ kind: "chat", roleId: target })
                  }}
                >
                  转移整份草稿
                </button>
              </div>
            )}
            {!live && <small>追加到目标草稿，保留已有内容。</small>}
          </>
        )}
        {live ? (
          !live.project && (
            <small>查阅范围为示例研究正文与已开放面板。关闭面板不撤回已读取的内容。</small>
          )
        ) : (
          <label className="cs-row">
            默认接收人
            <select
              value={state.preference}
              onChange={(e) => {
                state.preference = e.target.value
                state.changed()
              }}
            >
              <option value="auto">按材料来源</option>
              <option value="last">最近聚焦的对话</option>
              {choices
                .filter((r) => r.access === "mock")
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
    </div>
  )
}
