import type { endTest, testChat, TestSession } from "../../codex"
import type { Role } from "../api"
import type { Conversation } from "./controller"

export type TestPort = { testChat: typeof testChat; endTest: typeof endTest }

// A window-local capability. The role in a saved tab only identifies the empty
// slot. Its test key is obtained here from New, never from a document or a link.
export class TemporaryChat {
  readonly role: Role = {
    id: "@temporary",
    projectId: null,
    name: "Codex 临时测试",
    access: "temporary",
  }
  private port: TestPort
  private current?: TestSession
  private pending?: { id: string; input: string; acknowledge: () => void }
  private timer?: ReturnType<typeof setTimeout>
  private notify = () => {}
  private chat!: Conversation
  action: "new" | "read" | "send" | "end" | null = null
  issue = ""
  constructor(port: TestPort) {
    this.port = port
  }
  bind(chat: Conversation, notify: () => void) {
    this.chat = chat
    this.notify = notify
  }
  get connected() {
    return !!this.current
  }
  get label() {
    return this.current?.key.slice(-6)
  }
  get canSend() {
    return !!this.current && !this.current.busy && !this.action && !this.issue && !this.pending
  }
  get blocked() {
    return !!this.current?.error || !!this.issue
  }
  get submitting() {
    return this.action === "send" || this.action === "end"
  }

  async start() {
    if (this.action || this.current) return
    this.action = "new"
    this.issue = ""
    this.notify()
    try {
      const v = await this.port.testChat({ kind: "new" })
      if (!/^test:.+/.test(v.key) || v.revision !== 0 || v.messages.length || v.busy || v.error)
        throw Error("未确认空白临时会话")
      this.current = v
    } catch (err) {
      this.issue = String(err)
    } finally {
      this.action = null
      this.notify()
    }
  }

  private sync(v: TestSession) {
    const old = this.current
    if (
      !old ||
      v.key !== old.key ||
      !Number.isSafeInteger(v.revision) ||
      v.revision < old.revision ||
      v.messages.length % 2 !== 0 ||
      v.messages.length < old.messages.length ||
      v.revision !== v.messages.length - (v.busy ? 1 : 0)
    )
      throw Error("临时对话版本或身份不符")
    const turns: Conversation["turns"] = []
    for (let i = 0; i < v.messages.length; i += 2) {
      const a = v.messages[i],
        b = v.messages[i + 1]
      if (
        a.role !== "user" ||
        b.role !== "assistant" ||
        b.id !== "reply-" + a.id ||
        typeof a.text !== "string" ||
        typeof b.text !== "string"
      )
        throw Error("测试对话的消息不完整")
      turns.push({
        input: a.text,
        reply: {
          kind: "message",
          sourceId: b.id,
          projectId: null,
          roleId: this.role.id,
          title: "Codex 临时答复",
          text: b.text,
          source: "临时测试 ／ 第 " + (i / 2 + 1) + " 轮",
          version: b.id,
        },
      })
    }
    const pending = this.pending
    if (pending) {
      const ack = v.messages.find((m) => m.id === pending.id && m.role === "user")
      if (ack && ack.text !== pending.input) throw Error("回执正文不符")
      if (ack) pending.acknowledge()
      else if (this.action === "send") throw Error("未确认本次提交")
      else if (v.revision === old.revision) throw Error("后台暂未确认发送，草稿已保留")
      // A newer, different turn was confirmed: this draft was not accepted.
      this.pending = undefined
    }
    this.current = v
    this.chat.turns = turns
    this.chat.busy = v.busy
    this.issue = v.error ?? ""
    // Only read the host's buffer during a live turn, regardless of tab count.
    if (v.busy) this.timer = setTimeout(() => void this.refresh(), 160)
  }
  async send(input: string, acknowledge: () => void) {
    if (!this.canSend || !this.current) return
    const { key, revision } = this.current
    const id = crypto.randomUUID()
    this.pending = { id, input, acknowledge }
    this.action = "send"
    this.notify()
    try {
      this.sync(await this.port.testChat({ kind: "send", key, revision, text: input }, id))
    } catch (err) {
      this.issue = "发送未确认，未自动重发。" + String(err)
    } finally {
      this.action = null
      this.notify()
    }
  }
  async refresh() {
    if (this.action || !this.current) return
    clearTimeout(this.timer)
    this.action = "read"
    try {
      this.sync(await this.port.testChat({ kind: "read", key: this.current.key }))
    } catch (err) {
      this.issue = "读取未确认，已暂停。" + String(err)
    } finally {
      this.action = null
      this.notify()
    }
  }
  async end() {
    if (this.action || !this.current || (this.current.busy && !this.issue)) return
    this.action = "end"
    clearTimeout(this.timer)
    this.notify()
    try {
      await this.port.endTest(this.current)
      this.reset()
    } catch (err) {
      this.issue = "结束未确认。" + String(err)
    } finally {
      this.action = null
      this.notify()
    }
  }
  // Explicit local detach after a lost host never sends, resumes or ends a thread.
  detach() {
    if (this.action || !this.issue) return
    this.reset()
    this.notify()
  }
  private reset() {
    clearTimeout(this.timer)
    this.current = undefined
    this.pending = undefined
    this.issue = ""
    this.chat.turns = []
    this.chat.busy = false
  }
}
