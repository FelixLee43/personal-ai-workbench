import { Question, Reply, ActivityLog } from "../src/workspace/session/Conversation"
import { useState, useLayoutEffect, useEffect, useRef, useSyncExternalStore } from "react"
import { ChatPane } from "../src/workspace/session"
import { sessions, desktopMessage } from "../src/workspace/session/controller"
import { DraftAttachments } from "../src/workspace/session/Attachments"
import { imageInputs } from "../src/workspace/shell/desk"
import { MarkdownBody } from "../src/workspace/files/markdown"
import { sharedPanels } from "../src/workspace/study/sharing"
import "./team.css"
import { Evidence } from "./Evidence"
import { modelPicker } from "./ModelPicker"
import { BookOpen } from "lucide-react"

export function teamPanel(members, request, catalog) {
  const ModelPicker = modelPicker(request)
  const jumps = new Map()
  window.addEventListener("wb:reply", ({ detail }) => {
    jumps.set(detail.member, detail)
    window.dispatchEvent(new CustomEvent("wb:team", { detail: { affected: [detail.member] } }))
  })
  return function Conversations(props) {
    const role = members.find((m) => "team:" + m.id === props.roleId)
    const selected = role?.id
    const [history, show] = useState(null)
    const [notice, report] = useState("")
    const [choose, menu] = useState(null)
    const [filter, search] = useState("")
    const [proposal, propose] = useState(null)
    const [stream, updateStream] = useState(null)
    const approval = stream?.approval
    const [proof, inspect] = useState(null)
    const token = useRef(0)
    const log = useRef(null)
    const following = useRef(true)
    const [away, scrolled] = useState(false)
    const lastTop = useRef(0)
    useLayoutEffect(() => {
      const box = log.current
      if (!box) return
      let hidden = false
      const observer = new ResizeObserver(() => {
        if (!box.isConnected || !box.clientHeight) {
          hidden = true
          return
        }
        if (following.current) box.scrollTop = box.scrollHeight
        else if (hidden) box.scrollTop = lastTop.current
        hidden = false
      })
      observer.observe(box)
      return () => observer.disconnect()
    }, [selected])
    const older = useRef(null)
    const depth = useRef(12)
    function jump(receipt) {
      props.open({ kind: "chat", roleId: "team:" + receipt.member })
      window.dispatchEvent(new CustomEvent("wb:reply", { detail: receipt }))
    }
    useLayoutEffect(() => {
      const box = log.current
      if (!box || !history) return
      if (!box.clientHeight) return
      const receipt = jumps.get(selected)
      if (receipt) {
        const target = Array.from(box.querySelectorAll("article[data-turn]")).find(
          (t) => t.dataset.turn === receipt.targetTurn,
        )
        if (!target || !box.clientHeight) return
        jumps.delete(selected)
        following.current = false
        target.scrollIntoView({ block: "start" })
        target.focus({ preventScroll: true })
      } else if (older.current) {
        box.scrollTop += box.scrollHeight - older.current
        older.current = null
      } else if (following.current) box.scrollTop = box.scrollHeight
    }, [history, stream, selected])
    const state = sessions.get(props.controller)
    useSyncExternalStore(state.subscribe, state.snapshot)
    const chat = state.chat(props.roleId)
    const { text: draft, busy } = chat
    const activeTurn = (stream?.busy && stream.turn) || undefined
    const picker = (
      <ModelPicker
        chat={chat}
        changed={() => state.changed()}
        defaults={history?.settings}
        disabled={busy || !!stream?.busy || (!!role && !history)}
      />
    )
    const attached = role && props.reading ? sharedPanels(props.reading, props.roleId).text : ""
    const source = props.reading?.position?.studyId
    const article = source && props.reading.book.articles.get(source)
    function write(text) {
      chat.text = text
      state.changed()
    }
    function setBusy(value) {
      chat.busy = value
      state.changed()
    }
    function directory(message = "") {
      search("")
      menu(message)
    }
    function change(id) {
      if (choose && role) state.attach(id, choose)
      menu(null)
      if (id !== props.roleId) props.open({ kind: "chat", roleId: id })
    }

    async function read(limit = depth.current) {
      if (!role) return
      const seq = ++token.current
      try {
        const locate = jumps.get(selected)?.targetTurn
        const result = await request({
          kind: "team_read",
          locate,
          member: selected,
          limit: Math.max(limit, 12, jumps.get(selected)?.limit ?? 0),
        })
        if (seq !== token.current) return
        depth.current = Math.max(12, result.turns.length)
        show(result)
        updateStream(result.stream)
        if (locate && !result.turns.some((row) => row.id === locate)) {
          jumps.delete(selected)
          report("未找到原轮次，面板摘录仍保留。")
          return
        }
        report(
          result.stream?.busy
            ? result.stream.turn
              ? "发送将补充到当前轮次"
              : "正在等待本轮开始"
            : result.queued
              ? result.waiting > 1
                ? "还有 " + result.waiting + " 条消息等待回复"
                : result.received
                  ? "已收到，等待完整答复"
                  : "消息已排队，等待 Codex 接收"
              : "",
        )
      } catch (e) {
        if (seq === token.current) report(e.message)
      }
    }
    useEffect(() => {
      following.current = true
      depth.current = 12
      if (role) void read()
      function refresh({ detail }) {
        for (const m of detail.roster ?? []) {
          if (!members.some((other) => other.id === m.id)) members.push(m)
          state.registerMember("team:" + m.id, m.title)
        }
        if (role && detail.affected.includes(selected)) void read()
      }
      window.addEventListener("wb:team", refresh)
      return () => {
        window.removeEventListener("wb:team", refresh)
        token.current++
      }
    }, [selected])
    useEffect(() => {
      if (!role || !stream?.busy || busy) return
      let closed = false
      const timer = setTimeout(async () => {
        try {
          const fresh = await request({ kind: "team_stream", member: selected })
          if (closed) return
          if (fresh?.busy) updateStream(fresh)
          else await read()
        } catch (e) {
          if (!closed) report(e.message)
        }
      }, 300)
      return () => {
        closed = true
        clearTimeout(timer)
      }
    }, [stream, busy, selected])
    useEffect(() => {
      if (!role || busy || !history) return
      if (stream?.busy) return
      // A window opened after a restart has no private queue receipt. Keep the
      // currently selected, incomplete turn up to date from local history only.
      if (
        !history.queued &&
        history.turns.at(-1)?.state !== "unconfirmed" &&
        !history.receipts?.some((r) => ["queued", "unconfirmed"].includes(r.state))
      )
        return
      const timer = setTimeout(() => void read(), history.queued ? 3000 : 10000)
      return () => clearTimeout(timer)
    }, [history, busy, selected, stream?.busy])
    async function appoint() {
      if (!proposal || busy || chat.busy) return
      const title = proposal.title.trim()
      const text = proposal.text.trim()
      if (!title || !text) return
      setBusy(true)
      try {
        const result = await request({
          kind: proposal.id ? "team_appoint" : "team_create",
          member: selected,
          turnId: proposal.id,
          limit: history?.turns.length,
          title,
          text,
          confirm: true,
          request: proposal.request,
        })
        if (!members.some((m) => m.id === result.member.id)) members.push(result.member)
        const id = "team:" + result.member.id
        state.registerMember(id, title)
        propose(null)
        if (result.warning) window.alert(result.warning)
        change(id)
      } catch (e) {
        propose({ ...proposal, error: e.message })
      } finally {
        setBusy(false)
      }
    }
    async function decide(action) {
      if (chat.busy) return
      setBusy(true)
      try {
        const result = await request({ ...action, member: selected })
        if (result.owned === false) report("原客户端仍在接收消息，未额外发送。")
        else {
          await read()
        }
      } catch (e) {
        report(e.message)
      } finally {
        setBusy(false)
      }
    }
    async function send() {
      if ((!draft.trim() && !chat.clips.length) || busy || chat.busy || !role) return
      following.current = true
      scrolled(false)
      const sent = new Set(chat.clips)
      setBusy(true)
      try {
        const panels = props.reading && sharedPanels(props.reading, props.roleId)
        const { input, elements, invalid } = desktopMessage(chat, panels?.text)
        if (invalid) throw Error("附件为空或缺少来源，请移除后再发送")
        const ack = await request({
          kind: "team_send",
          images: await imageInputs([...sent]),
          member: selected,
          expectedTurnId: activeTurn,
          settings: activeTurn ? undefined : chat.settings,
          text: input,
          elements,
          request: crypto.randomUUID(),
        })
        if (activeTurn ? !ack.steered || ack.turnId !== activeTurn : !ack.queued)
          throw Error("没有收到对应回执，草稿已保留")
        if (!activeTurn) chat.settings = undefined
        panels?.commit()
        chat.clips = chat.clips.filter((c) => !sent.has(c))
        if (chat.text === draft) chat.text = ""
        state.changed()
        report(activeTurn ? "已补充到当前轮次" : "已排队，等待 Codex 接收")
        await read()
      } catch (e) {
        report(e.message)
      } finally {
        setBusy(false)
      }
    }
    function openText(ref) {
      const target = window.researchDesk?.lookup?.(ref)
      if (target) {
        props.open({ kind: "papers", revealId: target })
        report("")
        return
      }
      const normalize = (s) =>
        s
          .replaceAll("\\", "/")
          .replace(/^file:\/\/\//, "")
          .replace(/^\/(?=[a-z]:)/i, "")
          .toLowerCase()
      let rel
      try {
        rel = normalize(decodeURIComponent(ref))
      } catch {
        report("原文位置需要核对")
        return
      }
      const [path, fragment = ""] = rel.replace(/(\.md):(\d+)(?::\d+)?$/, "$1#l$2").split("#")
      const lines = /^l(\d+)(?:-l?(\d+))?$/.exec(fragment)
      const root = normalize(props.data.reader.root)
      for (const [id, doc] of props.reading.book.articles) {
        if (
          (!path && id === source) ||
          normalize(root + "/" + doc.page.path) === path ||
          normalize("研究/" + doc.page.path) === path
        ) {
          const sections = doc.sections.filter((s) => s.title.toLowerCase() === fragment)
          const line = lines
            ? Number(lines[1])
            : sections.length === 1
              ? sections[0].at.line
              : undefined
          const last = Number(lines?.[2] ?? line)
          if (line && line <= last && last <= doc.text.split("\n").length && props.openArticle) {
            props.openArticle(id, line)
            report("")
          } else {
            props.open({ kind: "read", nodeId: id })
            report(fragment ? "已打开篇目，原行段或标题无法唯一定位" : "")
          }
          return
        }
      }
      const matches = [...catalog.nodes.values()].filter(
        (n) =>
          n.kind === "asset" &&
          (normalize(n.reading.document) === path || n.key.toLowerCase() === path) &&
          (!fragment || n.reading.anchor.toLowerCase() === fragment),
      )
      if (matches.length === 1) {
        props.open({ kind: "assets", revealId: matches[0].key })
        return
      }
      const sameFile = catalog.citations.filter((c) => normalize(c.path) === path)
      const exact = sameFile.filter((c) => (c.anchor ?? "").toLowerCase() === fragment)
      const candidates = exact.length ? exact : lines ? sameFile.filter((c) => !c.anchor) : []
      const row = candidates[0]
      if (
        row &&
        candidates.every(
          (c) =>
            c.sourceSha256 === row.sourceSha256 &&
            c.openMode === row.openMode &&
            c.resolution === row.resolution,
        )
      ) {
        inspect({
          ...row,
          index: catalog.citations.indexOf(row),
          lines: !row.anchor && lines ? fragment.toUpperCase() : undefined,
        })
      } else inspect({ path: ref })
    }
    if (!role && props.roleId !== "trial-codex") return <p>原对话未登记，未切换接收人。</p>
    const choices = props.data.roles.filter(
      (r) =>
        (!choose || r.id !== props.roleId) &&
        r.name.toLowerCase().includes(filter.trim().toLowerCase()),
    )
    return (
      <section className="rw-team">
        {proof && <Evidence request={request} direct={proof} dismiss={() => inspect(null)} />}
        <div className="rw-choice">
          <button
            type="button"
            aria-expanded={choose !== null}
            onClick={() => (choose === null ? directory() : menu(null))}
          >
            对话列表
          </button>
          <strong>{role?.title ?? "临时对话"}</strong>
          {role ? (
            <button disabled={busy} onClick={() => void read()}>
              刷新
            </button>
          ) : (chat.turns.length || state.live?.issue) && state.live?.project ? (
            <button
              type="button"
              disabled={busy}
              title="结束当前临时对话，保留尚未发送的草稿"
              onClick={() => {
                if (
                  !chat.turns.length ||
                  window.confirm("开始新话题后，本次临时对话无法找回。未发送的草稿会保留。")
                )
                  void state.live.startOver()
              }}
            >
              新话题
            </button>
          ) : (
            <small>只读 · 关窗结束</small>
          )}
        </div>
        {choose !== null && (
          <section
            className="rw-directory"
            aria-label={choose ? "选择转交对象" : "选择科研对话"}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.nativeEvent.isComposing) return
              if (e.key === "Escape") menu(null)
              if (e.key === "Enter" && e.target.tagName === "INPUT" && choices.length) {
                e.preventDefault()
                change(choices[0].id)
              }
            }}
          >
            <div>
              <input
                autoFocus
                type="search"
                aria-label="查找联系人"
                value={filter}
                placeholder={choose ? "转入对方草稿…" : "搜索对话或负责人"}
                onChange={(e) => search(e.target.value)}
              />
              <button onClick={() => menu(null)}>取消</button>
            </div>
            {choices.map((r) => (
              <button key={r.id} aria-current={r.id === props.roleId} onClick={() => change(r.id)}>
                <span>{r.name}</span>
                <small>
                  {state.chat(r.id).busy
                    ? "处理中"
                    : state.chat(r.id).text || state.chat(r.id).clips.length
                      ? "草稿"
                      : r.id === props.roleId
                        ? "当前"
                        : ""}
                </small>
              </button>
            ))}
            {!choices.length && <small>没有匹配的对话</small>}
            {!choose && (
              <button
                type="button"
                className="rw-setup"
                disabled={busy}
                onClick={() => {
                  menu(null)
                  propose({ title: "", text: "", request: crypto.randomUUID() })
                }}
              >
                ＋ 新建统筹或负责人
              </button>
            )}
          </section>
        )}
        {!role && (
          <div className="rw-new">
            <ChatPane {...props} openMarkdown={openText} modelPicker={picker} />
          </div>
        )}
        {proposal && (
          <section className="rw-appoint" role="dialog" aria-label="新设负责人">
            <b>新设负责人</b>
            <small>
              {proposal.id && role ? "依据" + role.title + "的回复拟定。" : ""}
              确认后在「科研工作台」新建独立对话并发送下面的任务。
            </small>
            <label>
              负责人名称
              <input
                autoFocus
                value={proposal.title}
                disabled={busy}
                onChange={(e) => propose({ ...proposal, title: e.target.value })}
              />
            </label>
            <label>
              职责与首条任务
              <textarea
                value={proposal.text}
                disabled={busy}
                onChange={(e) => propose({ ...proposal, text: e.target.value })}
              />
            </label>
            {proposal.error && <small role="alert">{proposal.error}</small>}
            <div className="rw-choice">
              <button disabled={busy} onClick={() => propose(null)}>
                取消
              </button>
              <button
                className="rw-send"
                disabled={busy || !proposal.title.trim() || !proposal.text.trim()}
                onClick={appoint}
              >
                确认新建并发送
              </button>
            </div>
          </section>
        )}
        {role && (
          <>
            <section
              ref={log}
              className="rw-log"
              aria-label="团队对话记录"
              onScroll={(e) => {
                const el = e.currentTarget
                if (!el.isConnected || !el.clientHeight) return
                lastTop.current = el.scrollTop
                following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 45
                scrolled(!following.current)
              }}
            >
              {!!history?.earlier && (
                <button
                  className="rw-more"
                  onClick={() => {
                    older.current = log.current.scrollHeight
                    void read(history.turns.length + 12)
                  }}
                >
                  查看更早记录 · {history.earlier}
                </button>
              )}
              {!history && !notice && <p>正在核对本地记录…</p>}
              {history?.turns.map((row) => {
                const running = stream?.busy && stream.turn === row.id
                const text = running ? stream.text || row.answer : row.answer
                const clip = {
                  kind: "message",
                  sourceId: "team:" + row.id,
                  source: role.title,
                  title: role.title + " · 回复",
                  text,
                  version: row.id,
                  projectId: null,
                  roleId: props.roleId,
                }
                return (
                  <article key={row.id} data-turn={row.id} tabIndex={-1}>
                    {(row.questions ?? [{ text: row.question }]).map(
                      (q, i) => q.text && <Question key={i} text={q.text} elements={q.elements} />,
                    )}
                    {running &&
                      stream.additions
                        ?.filter((item) => !row.clientIds?.includes(item.id))
                        .map((item) => (
                          <Question key={item.id} text={item.text} elements={item.elements} />
                        ))}
                    <ActivityLog
                      items={running && stream.activity?.length ? stream.activity : row.activity}
                      live={running}
                    />
                    {text && (
                      <Reply
                        clip={clip}
                        time={row.time}
                        beginDrag={props.beginDrag}
                        running={running}
                        forward={directory}
                        appoint={
                          row.state === "answered"
                            ? (quote) =>
                                propose({
                                  id: row.id,
                                  title: "",
                                  text: "来自" + role.title + "的委托建议\n" + quote,
                                  request: crypto.randomUUID(),
                                })
                            : undefined
                        }
                      >
                        <MarkdownBody text={text} open={openText} question={row.question} />
                      </Reply>
                    )}
                    {row.state !== "answered" && (
                      <small>
                        {running
                          ? !text && "正在回复…"
                          : row.state === "failed"
                            ? "本轮失败"
                            : row.state === "interrupted"
                              ? "本轮中断"
                              : row.progress || "等待完整答复"}
                      </small>
                    )}
                    {history.receipts
                      ?.filter((r) => r.turn === row.id)
                      .map((r) => (
                        <button
                          key={r.request}
                          className="rw-receipt"
                          disabled={!r.targetTurn}
                          onClick={() => jump(r)}
                        >
                          {r.title || "原负责人"} ·{" "}
                          {{
                            answered: "查看答复",
                            unconfirmed: "已接收，查看进展",
                            queued: "已排队",
                            failed: "本轮失败",
                            interrupted: "本轮中断",
                          }[r.state] || "回执待核对"}
                          {r.targetTurn && " ↗"}
                        </button>
                      ))}
                  </article>
                )
              })}
              {stream?.busy && !history?.turns.some((row) => row.id === stream.turn) && (
                <div className="rw-partial" aria-live="polite">
                  {stream.additions?.map((item) => (
                    <Question key={item.id} text={item.text} elements={item.elements} />
                  ))}
                  <ActivityLog items={stream.activity} live />
                  {stream.text ? <MarkdownBody text={stream.text} open={openText} /> : "等待回复…"}
                </div>
              )}
              {history?.warning && <small>{history.warning}</small>}
              {history?.proposals?.map((item) => (
                <section key={item.ticket} className="rw-task">
                  <strong>待交办 · {item.title}</strong>
                  <p>{item.text}</p>
                  <button
                    className="rw-copy"
                    disabled={busy}
                    onClick={() =>
                      void decide({ kind: "team_review", ticket: item.ticket, confirm: true })
                    }
                  >
                    确认交办
                  </button>
                  <button
                    className="rw-copy"
                    disabled={busy}
                    onClick={() =>
                      void decide({ kind: "team_review", ticket: item.ticket, confirm: false })
                    }
                  >
                    取消交办
                  </button>
                </section>
              ))}
              {away && (
                <button
                  type="button"
                  className="rw-latest"
                  onClick={() => {
                    following.current = true
                    scrolled(false)
                    log.current.scrollTop = log.current.scrollHeight
                  }}
                >
                  ↓ 回到最新
                </button>
              )}
            </section>
            <div className="rw-editor">
              {notice && <div role="status">{notice}</div>}
              {!!history?.deferred && !stream && (
                <button
                  className="rw-copy"
                  disabled={busy}
                  onClick={() => void decide({ kind: "team_continue", confirm: true })}
                >
                  在工作台接续待发任务 · {history.deferred} 条
                </button>
              )}
              {approval && (
                <div className="rw-approval">
                  <strong>待确认 · 仅本次</strong>
                  <p>{approval.reason}</p>
                  <code>{approval.cwd}</code>
                  <pre>{approval.detail}</pre>
                  {approval.canAccept && (
                    <button
                      className="rw-copy"
                      disabled={busy}
                      onClick={() =>
                        void decide({ kind: "team_decide", ticket: approval.ticket, accept: true })
                      }
                    >
                      允许本次
                    </button>
                  )}
                  <button
                    className="rw-copy"
                    disabled={busy}
                    onClick={() =>
                      void decide({ kind: "team_decide", ticket: approval.ticket, accept: false })
                    }
                  >
                    拒绝
                  </button>
                </div>
              )}
              <DraftAttachments chat={chat} changed={() => state.changed()} />
              <textarea
                aria-label="团队消息"
                placeholder={activeTurn ? "补充到当前轮次…" : "写给" + role.title}
                value={draft}
                disabled={busy}
                onChange={(e) => write(e.target.value)}
              />
              <div className="rw-choice rw-sendbar">
                <button
                  type="button"
                  aria-label="引用本篇"
                  title="引用本篇"
                  disabled={!article || busy}
                  onClick={() =>
                    state.attach(props.roleId, {
                      kind: "node",
                      title: article.page.title,
                      source: "研究/" + article.page.path,
                      sourceId: source,
                      questionId: source,
                      text: "研究标识 " + source,
                      version: article.version,
                      projectId: null,
                    })
                  }
                >
                  <BookOpen size={16} />
                </button>
                {picker}
                <button
                  className="rw-send"
                  title={activeTurn ? "补充到当前轮次" : "发送"}
                  disabled={
                    (!draft.trim() && !chat.clips.length) || busy || (!!stream?.busy && !activeTurn)
                  }
                  onClick={() => void send()}
                >
                  发送
                </button>
              </div>
              {attached && (
                <details className="rw-attached">
                  <summary>随消息附上面板变化</summary>
                  <pre>{attached}</pre>
                </details>
              )}
            </div>
          </>
        )}
      </section>
    )
  }
}
