import { imageInputs } from "../shell/desk"
import { invoke } from "@tauri-apps/api/core"
import type { TestSession } from "../../codex"
import type { Conversation, QuestionText, TextElement } from "../session/controller"
import type { ReadingPort } from "./contracts"
import { sectionForEvent, sectionMarkdown } from "./article"
import { prepareContext, type MockContext } from "./sharing"

export const liveRole = "trial-codex"
export type LookupRequest = {
  action: "list" | "read" | "article" | "snapshot" | "asset" | "current" | "find"
  key: string
  offset: number
  ticket: string
}
type Access = { turn: string; action: string; title: string; bytes: number }
type Session = TestSession & {
  canReconnect?: boolean
  approval?: { ticket: string; detail: string; reason?: string; cwd?: string; canAccept: boolean }
  study: { accepted: string | null; pending: LookupRequest | null; accesses: Access[] }
}
type Action =
  | { kind: "study_open" }
  | { kind: "temporary_reset"; key: string }
  | { kind: "decision"; key: string; ticket: string; accept: boolean }
  | { kind: "read"; key: string; reconnect?: boolean }
  | {
      kind: "send"
      key: string
      revision: number
      text: string
      settings?: Conversation["settings"]
      elements?: TextElement[]
      images?: string[]
    }
  | {
      kind: "steer"
      key: string
      revision: number
      text: string
      expectedTurnId: string
      elements?: TextElement[]
      images?: string[]
    }
  | { kind: "study_result"; key: string; ticket: string; title: string; payload: string | null }
type Request = (action: Action, id?: string) => Promise<Session>
const exchange: Request = async (action, id = crypto.randomUUID()) => {
  const result = await invoke<{
    id: string
    reply: Session | { kind: "error"; fault: { message: string } }
  }>("exchange", {
    request: { id, version: 1, command: { kind: "test_chat", action } },
  })
  if (result.id !== id) throw Error("响应编号不匹配")
  const r = result.reply
  if (r.kind === "error") throw Error(r.fault.message)
  if (
    r.kind !== "test_chat" ||
    !r.key.startsWith("test:") ||
    !r.study ||
    (action.kind !== "study_open" && r.key !== action.key)
  )
    throw Error("不是本次试读对话")
  return r
}

// Return the minimum requested projection. Do not dereference URLs, paths or
// links from Markdown. The installed reader fetches current data on demand.
export function lookup(port: ReadingPort | undefined, call: LookupRequest) {
  const denied = { title: "未找到此项", payload: null }
  if (!port || (!port.live?.project && !port.grants.some((g) => g.roleId === liveRole)))
    return denied
  const ctx = prepareContext(port, liveRole)
  const { action, key, offset } = call
  let title = "",
    data: unknown
  if (action === "current" && port.live?.project) {
    const position = port.position
    title = "当前阅读"
    data = position
      ? {
          studyId: position.studyId,
          eventId: position.eventId,
          title: port.book.articles.get(position.studyId)?.page.title,
        }
      : null
  } else if (action === "find" && port.live?.project) {
    title = "检索研究"
    const words = key.trim().toLowerCase().split(/\s+/)
    data = Array.from(port.book.articles, ([id, a]) => ({
      id,
      title: a.page.title,
      path: a.page.path,
    })).filter((x) =>
      words.every((w) => (x.id + " " + x.title + " " + x.path).toLowerCase().includes(w)),
    )
  } else if (action === "list") {
    title = "研究与面板"
    data = ctx.directories
      .filter(
        (d) =>
          !port.live?.project ||
          d.boardId ||
          d.id === "study/" + encodeURIComponent(port.position?.studyId ?? "") ||
          port.state.annotations.some(
            (n) =>
              n.target.kind === "article" &&
              d.id === "study/" + encodeURIComponent(n.target.studyId),
          ),
      )
      .map(({ id, title, boardId }) => {
        const list = ctx.read(id)
        return {
          id,
          title,
          kind: boardId ? "board" : "study",
          count: list?.kind === "directory" ? list.entries.length : 0,
        }
      })
  } else if (action === "read") {
    const item = ctx.read(key)
    if (!item) return denied
    if (item.kind === "directory") {
      title = item.title
      data = {
        id: item.id,
        title,
        entries: item.entries.map(({ id, title, kind }) => ({ id, kind, title })),
      }
    } else if (item.kind === "annotation") {
      const { target, body, quote } = item.annotation
      title =
        target.kind === "article"
          ? "批注 · " + (target.heading.at(-1) ?? target.studyId)
          : "卡片批注"
      data = {
        kind: item.kind,
        quote,
        body,
        ...(target.kind === "article"
          ? { studyId: target.studyId, heading: target.heading, eventId: target.eventId }
          : {}),
      }
    } else {
      title = item.kind === "note" ? "便签" : item.clip.title
      data = { kind: item.kind, title, text: item.clip.text }
    }
  } else if (action === "snapshot") {
    const id = ctx.directories.find((d) => d.id === key || d.boardId === key)?.boardId
    if (!id) return denied
    const board = ctx.snapshot(id)
    if (!board) return denied
    title = "板面 · " + board.name
    data = {
      name: board.name,
      cards: board.cards.map(({ clip, memo, x, y, w, h, annotations }) => ({
        title: clip.title,
        kind: memo ? "note" : clip.kind,
        text: clip.text,
        x,
        y,
        w,
        h,
        annotations: annotations.map(({ body, quote }) => ({ body, quote })),
      })),
    }
  } else if (action === "article") {
    const origin = key.replace(/^study\//, "")
    const studyId = origin.split("#")[0]
    if (!ctx.directories.some((d) => d.id === "study/" + encodeURIComponent(studyId))) return denied
    const article = port.book.articles.get(studyId)
    if (!article) return denied
    const section = origin.includes("#") ? sectionForEvent(article, origin) : undefined
    if (origin.includes("#") && !section) return denied
    title = section?.title ?? article.page.title
    const meta = article.page.study?.at
    const text = section
      ? sectionMarkdown(article, section)
      : article.text
          .split(/\r?\n/)
          .filter((_, i) => !meta || i + 1 < meta.line || i + 1 > meta.endLine)
          .join("\n")
    data = { title, studyId, text }
  } else return denied
  // Chunk only the requested result. Offsets count Unicode code points.
  const chars = Array.from(JSON.stringify(data))
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= chars.length) return denied
  let size = 6000
  let payload: string
  do {
    payload =
      offset === 0 && chars.length <= size
        ? chars.join("")
        : JSON.stringify({
            offset,
            next: offset + size < chars.length ? offset + size : null,
            fragment: chars.slice(offset, offset + size).join(""),
          })
    if (new TextEncoder().encode(payload).length <= 48000) break
    size = Math.floor(size / 2)
  } while (size > 50)
  return { title: Array.from(title.replace(/\s+/g, " ")).slice(0, 72).join("") || "查阅", payload }
}

export class LiveStudy {
  supplementIssue = ""
  private steering = false
  get canSteer() {
    return (
      this.project &&
      this.session.busy &&
      !!this.session.messages.at(-1)?.id &&
      !this.pending &&
      !this.steering &&
      !this.issue
    )
  }
  get canReconnect() {
    return this.project && this.session.canReconnect === true
  }
  get approval() {
    return this.session.approval
  }
  async startOver() {
    if (!this.project || this.steering || this.polling || this.chat.busy) return
    this.chat.busy = true
    this.changed()
    try {
      const next = await this.request({ kind: "temporary_reset", key: this.key })
      if (!next.key || next.key === this.key || next.busy || next.messages.length)
        throw Error("未确认临时对话已重置")
      this.pending = undefined
      this.supplementIssue = ""
      this.session = next
      this.apply(next)
    } catch (e) {
      this.failed(e)
    }
  }
  async decide(ticket: string, accept: boolean) {
    if (!this.project || ticket !== this.approval?.ticket) return
    try {
      this.apply(await this.request({ kind: "decision", key: this.key, ticket, accept }))
    } catch (e) {
      this.issue = String(e)
      this.changed()
    }
  }
  get project() {
    return !!this.readAsset
  }
  issue = ""
  accesses: Access[] = []
  private port?: ReadingPort
  private chat!: Conversation
  private changed = () => {}
  private pending?: { id: string; accepted: () => void }
  private polling = false
  constructor(
    private session: Session,
    private request: Request = exchange,
    private readAsset?: (id: string, offset: number) => { title: string; payload: string | null },
    private readPaper?: (call: LookupRequest) => Promise<{ title: string; payload: string | null }>,
  ) {}
  static async open() {
    return new LiveStudy(await exchange({ kind: "study_open" }))
  }
  get key() {
    return this.session.key
  }
  observe(port?: ReadingPort) {
    this.port = port
  }
  bind(chat: Conversation, changed: () => void) {
    this.chat = chat
    this.changed = changed
    this.apply(this.session)
    if (this.session.busy) void this.follow()
  }
  private apply(session: Session) {
    if (session.key !== this.session.key || session.revision < this.session.revision)
      throw Error("试读对话版本不符")
    this.session = session
    const { messages, study } = session
    this.accesses = study.accesses
    this.chat.turns = []
    for (let i = 0; i < messages.length; i += 2) {
      const q = messages[i],
        a = messages[i + 1]
      if (q?.role !== "user" || a?.role !== "assistant") throw Error("试读消息不完整")
      this.chat.turns.push({
        input: q.text,
        elements: (q as QuestionText).elements,
        additions: (q as { additions?: QuestionText[] }).additions,
        activity: (a as { activity?: import("../session/Conversation").Activity[] }).activity,
        time: (a as { time?: number }).time,
        reply: {
          sourceId: q.id,
          kind: "message",
          projectId: null,
          roleId: liveRole,
          title: this.project ? "Codex 回复" : "Codex 测试回复",
          source: (this.project ? "临时对话" : "独立试读") + " · 第 " + (i / 2 + 1) + " 轮",
          version: this.key,
          text: a.text,
        },
      })
    }
    this.issue = session.error ?? ""
    this.chat.busy = session.busy
    if (this.pending && study.accepted === this.pending.id) {
      const { accepted } = this.pending
      this.pending = undefined
      accepted()
    }
    this.changed()
  }
  private failed(reason: unknown) {
    this.issue = String(reason) + "。未自动重发。"
    this.chat.busy = false
    this.changed()
  }
  async send(
    text: string,
    context: MockContext,
    accepted: () => void,
    elements?: TextElement[],
    clips: import("../api").Clip[] = [],
  ) {
    if (this.steering || this.issue || this.pending || !this.port) return
    const fresh = prepareContext(this.port, liveRole)
    if (context.roleId !== liveRole || !context.current() || fresh.text !== context.text) return
    const id = crypto.randomUUID()
    this.supplementIssue = ""
    if (this.chat.busy) {
      if (!this.canSteer) return
      const expectedTurnId = this.session.messages.at(-1)!.id
      this.steering = true
      this.changed()
      try {
        await this.request(
          {
            kind: "steer",
            key: this.key,
            revision: this.session.revision,
            expectedTurnId,
            text,
            elements,
            images: await imageInputs(clips),
          },
          id,
        )
        accepted()
      } catch (e) {
        this.supplementIssue = String(e) + "。已保留草稿，未另开一轮。"
      } finally {
        this.steering = false
        this.changed()
      }
      return
    }
    if (this.polling) return
    this.pending = { id, accepted }
    this.chat.busy = true
    this.changed()
    try {
      this.apply(
        await this.request(
          {
            kind: "send",
            key: this.key,
            revision: this.session.revision,
            settings: this.chat.settings,
            elements,
            images: await imageInputs(clips),
            text,
          },
          id,
        ),
      )
      await this.follow()
    } catch (e) {
      this.failed(e)
    }
  }
  async refresh() {
    if (this.polling || this.chat.busy) return
    if (this.canReconnect) {
      this.chat.busy = true
      this.changed()
    }
    try {
      const s = await this.request({
        kind: "read",
        key: this.key,
        ...(this.canReconnect ? { reconnect: true } : {}),
      })
      this.apply(s)
      if (!s.busy) this.pending = undefined
      await this.follow()
    } catch (e) {
      this.failed(e)
    }
  }
  lookup(call: LookupRequest) {
    if (call.action === "asset" && this.readAsset) return this.readAsset(call.key, call.offset)
    return lookup(this.port, call)
  }
  async query(call: LookupRequest) {
    if (
      this.readPaper &&
      (call.action === "read" || call.action === "find") &&
      /^(?:文献[：:]|paper:)/i.test(call.key)
    ) {
      try {
        return await this.readPaper(call)
      } catch (e) {
        return { title: e instanceof Error ? e.message : "文献读取失败", payload: null }
      }
    }
    return this.lookup(call)
  }
  private async follow() {
    if (this.polling) return
    this.polling = true
    try {
      while (this.session.busy) {
        const call = this.session.study.pending
        if (call && this.port) {
          const result = await this.query(call)
          this.apply(
            await this.request({
              kind: "study_result",
              key: this.key,
              ticket: call.ticket,
              ...result,
            }),
          )
        } else {
          await new Promise((resolve) => setTimeout(resolve, 220))
          this.apply(await this.request({ kind: "read", key: this.key }))
        }
      }
    } catch (e) {
      this.failed(e)
    } finally {
      this.polling = false
    }
  }
}
