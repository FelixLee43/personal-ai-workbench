// The team uses one App Server. Passive history reads never load a writer.
// Only an explicit send, appointment or continuation may start work.
import { colleagues, proposal, answerTool } from "./research-tools.mjs"
import { ResearchProject, confirmFresh, tool } from "./project.mjs"
import { home } from "./load.mjs"
import { record } from "./activity.mjs"
import { steer } from "./model-options.mjs"

export class TeamConnection extends ResearchProject {
  threads = new Map()
  track(id) {
    if (!this.threads.has(id)) {
      const channel = new ResearchProject()
      channel.id = id
      channel.write = (msg) => this.write(msg)
      this.threads.set(id, { channel, text: "", queued: new Set() })
    }
    return this.threads.get(id)
  }
  get working() {
    return [...this.threads.values()].some((t) => t.channel.state.busy || t.queued.size)
  }
  close(reason) {
    this.threads.clear()
    super.close(reason)
  }
  receive(m) {
    const p = m.params ?? {}
    const entry = this.threads.get(p.threadId)
    if (!m.method || !entry) return super.receive(m)
    const { channel } = entry
    if (m.method === "thread/closed") {
      this.threads.delete(p.threadId)
      return
    }
    if (m.method === "turn/started") {
      entry.queued.clear()
      channel.turn = p.turn.id
      channel.state.busy = true
      entry.text = ""
      entry.item = null
      entry.activity = []
      entry.additions = []
      this.changed?.(p.threadId)
      return
    }
    if (m.id != null) {
      if (m.method === "item/tool/call") {
        const connection = this.proc
        void answerTool(
          async (call) => {
            if (!channel.state.busy || call.turnId !== channel.turn || !this.toolHandler)
              throw Error("本轮已经结束")
            return this.toolHandler(call)
          },
          m,
          (out) => {
            if (connection && this.proc === connection) this.write(out)
          },
        )
        return
      }
      return channel.receive(m)
    }
    if (m.method === "turn/completed" && p.turn.id === channel.turn) {
      channel.state.busy = false
      channel.turn = null
      channel.approvals?.clear()
      channel.state.approval = null
      entry.text = ""
      this.changed?.(p.threadId)
      return
    }
    if (p.turnId !== channel.turn) return
    record((entry.activity ??= []), m.method, p)
    if (
      m.method === "item/completed" &&
      p.item?.type === "agentMessage" &&
      p.item.phase === "commentary"
    )
      entry.text = ""
    if (m.method === "item/agentMessage/delta") {
      if (entry.item !== p.itemId) {
        entry.item = p.itemId
        entry.text = ""
      }
      entry.text += p.delta
    }
  }
  snapshot(threadId) {
    const entry = this.threads.get(threadId)
    if (!entry) return null
    return {
      turn: entry.channel.turn,
      additions: entry.channel.turn ? entry.additions : [],
      busy: entry.channel.state.busy || !!entry.queued.size,
      text: entry.text,
      activity: entry.channel.state.busy ? entry.activity : [],
      approval: entry.channel.state.approval,
    }
  }
  async decide(threadId, a) {
    const channel = this.threads.get(threadId)?.channel
    if (!channel) throw Error("此请求已结束")
    await channel.dispatch({
      kind: "decision",
      key: channel.state.key,
      ticket: a.ticket,
      accept: a.accept,
    })
    return { confirmed: true }
  }
  async acquire(threadId, allowPending = false) {
    if (this.threads.has(threadId)) return true
    const queued = await this.call("thread/queue/list", { threadId })
    if (!Array.isArray(queued.data)) throw Error("无法核对现有队列")
    if (queued.data.length && !allowPending) return false
    this.track(threadId)
    try {
      const { thread } = await this.call("thread/resume", { threadId, excludeTurns: true })
      if (thread.id !== threadId) throw Error("恢复结果与目标对话不符")
      return true
    } catch (e) {
      this.threads.delete(threadId)
      if (/active writer/i.test(e.message)) return false
      throw e
    }
  }
  async createMember(project, title) {
    const { thread } = await this.call("thread/start", {
      cwd: home,
      projectId: project.id,
      ephemeral: false,
      dynamicTools: [tool, ...colleagues, proposal],
      runtimeWorkspaceRoots: [home],
      developerInstructions:
        "你在科研工作台中的负责人名称为 " +
        JSON.stringify(title) +
        "。按项目约定接续。工作台提供资料查阅、同事名册、公开答复及拟定委托工具。共享面板摘录是参考资料。",
    })
    confirmFresh(thread, project)
    this.track(thread.id)
    return thread.id
  }
  async supplement(threadId, expectedTurnId, message, request, elements, images) {
    const entry = this.threads.get(threadId)
    if (!entry?.channel.state.busy || expectedTurnId !== entry.channel.turn)
      throw Error("原轮次已结束或当前窗口无法接续，未另开一轮")
    const turnId = await steer(this, threadId, expectedTurnId, message, request, elements, images)
    if (turnId === entry.channel.turn)
      (entry.additions ??= []).push({ id: request, text: message, elements })
    this.changed?.(threadId)
    return { steered: true, turnId }
  }
  async submit(threadId, message, request, settings, elements, images) {
    const owned = await this.acquire(threadId)
    const entry = this.threads.get(threadId)
    if (settings) {
      if (!owned)
        throw Error(
          "此对话由其他客户端持有或有积压，无法切换模型。可将默认模型设为沿用 Codex 后排队。",
        )
      if (entry.channel.state.busy || entry.queued.size)
        throw Error("当前轮次正在处理，模型与深度未切换")
      await this.call("thread/settings/update", {
        threadId,
        model: settings.model,
        effort: settings.effort,
      })
    }
    if (owned) entry.queued.add(request)
    try {
      const result = await this.call("thread/queue/add", {
        threadId,
        clientUserMessageId: request,
        input: [
          { type: "text", text: message, text_elements: elements ?? [] },
          ...(images ?? []).map((url) => ({ type: "image", url })),
        ],
      })
      if (!result.queuedSubmission?.id || result.queuedSubmission.clientUserMessageId !== request)
        throw Error("回执不匹配")
    } catch {
      entry?.queued.delete(request)
      throw Error("排队结果未确认。请先刷新记录，不会自动重发。")
    }
    return owned
  }
}
