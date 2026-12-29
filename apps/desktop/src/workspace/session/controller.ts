import type { ChatController, Clip, ResearchData, Role } from "../api"
import type { MockContext } from "../study/sharing"
import type { TemporaryChat } from "./temporary"
import type { LiveStudy } from "../study/live"

type Turn = {
  input: string
  elements?: TextElement[]
  additions?: QuestionText[]
  reply: Clip
  activity?: import("./Conversation").Activity[]
  time?: number
}
type Draft = { text: string; clips: Clip[] }
export type Conversation = Draft & {
  turns: Turn[]
  busy: boolean
  settings?: { model: string; effort?: string }
}
const empty = (): Draft => ({ text: "", clips: [] })
export const limit = 32 * 1024

export type TextElement = { byteRange: { start: number; end: number }; placeholder: string | null }
export type QuestionText = { text: string; elements?: TextElement[] }
export type Attachment = { type: string; title: string; source: string; text: string }
const types = {
  note: "便笺",
  message: "对话摘录",
  node: "研究正文",
  material: "资料",
  event: "研究记录",
  file: "文件",
}
export function attachment(c: Clip): Attachment {
  const type = c.annotationId
    ? "批注"
    : c.sourceId.startsWith("paper:")
      ? "文献"
      : c.sourceId.startsWith("asset:")
        ? c.excerpt
          ? "资产选段"
          : "科研资产"
        : c.excerpt && (c.kind === "node" || c.kind === "event")
          ? "正文选段"
          : types[c.kind]
  return {
    type,
    title: c.title === type ? "" : c.title.replace(/[\r\n]+/g, " "),
    source: c.source.replace(/[\r\n]+/g, " "),
    text: c.text,
  }
}

// Only construct the Codex input on preview/send. Native text elements keep
// UTF-8 byte ranges in the thread, so the UI needs no separate attachment log.
export function desktopMessage({ text, clips }: Draft, notice = "") {
  const encoder = new TextEncoder()
  let input = text.trim() ? text : ""
  let bytes = encoder.encode(input).length
  const elements: TextElement[] = []
  for (const clip of clips) {
    const a = attachment(clip)
    const block = "【" + a.type + "】" + a.title + "\n" + a.source + "\n" + a.text
    if (input) {
      input += "\n\n"
      bytes += 2
    }
    const start = bytes
    input += block
    bytes += encoder.encode(block).length
    elements.push({ byteRange: { start, end: bytes }, placeholder: "[" + a.type + "]" })
  }
  if (input && notice) {
    input += "\n\n" + notice
    bytes += 2 + encoder.encode(notice).length
  }
  return { input, bytes, elements, invalid: clips.some((c) => !c.text.trim() || !c.source.trim()) }
}

// Only fold spans actually marked by the sender. Ordinary pasted text,
// earlier transcripts and unknown native elements remain readable as written.
export function unpackQuestion({ text, elements }: QuestionText) {
  const plain = { text, attachments: [] as Attachment[] }
  if (!elements?.length) return plain
  const raw = new TextEncoder().encode(text)
  const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
  let offset = 0,
    body = ""
  const attachments: Attachment[] = []
  try {
    for (const element of elements) {
      const { start, end } = element.byteRange
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < offset ||
        end <= start ||
        end > raw.length
      )
        return plain
      const part = decode.decode(raw.subarray(start, end))
      const match = /^【([^】\n]+)】([^\n]*)\n([^\n]+)\n([\s\S]+)$/.exec(part)
      if (!match || element.placeholder !== "[" + match[1] + "]") return plain
      const gap = decode.decode(raw.subarray(offset, start))
      if (offset ? gap !== "\n\n" : gap && !gap.endsWith("\n\n")) return plain
      if (!offset) body = gap.slice(0, -2)
      const [, type, title, source, content] = match
      attachments.push({ type, title, source, text: content })
      offset = end
    }
    const tail = decode.decode(raw.subarray(offset))
    if (tail && !tail.startsWith("\n\n【共享面板摘录】\n")) return plain
    return { text: body + tail, attachments }
  } catch {
    return plain
  }
}

export function preview({ text, clips }: Draft, notice = "") {
  const attachments = clips.map((c) =>
    [
      "【" + c.title + (c.excerpt ? " · 选段" : "") + "】",
      [
        c.projectId && "项目 " + c.projectId,
        c.questionId,
        c.source,
        c.kind !== "file" && c.sourceId,
        c.version,
      ]
        .filter(Boolean)
        .join(" ／ "),
      c.text,
    ].join("\n"),
  )
  const draft = [text, ...attachments].filter(Boolean).join("\n\n")
  const input = draft.trim() && notice ? draft + "\n\n" + notice : draft
  const invalid = clips.some(
    (c) => !c.text.trim() || !c.sourceId.trim() || !c.version.trim() || !c.source.trim(),
  )
  return { input, invalid, bytes: new TextEncoder().encode(input).length }
}

function add(draft: Draft, clip: Clip) {
  if (
    !draft.clips.some(
      (c) =>
        c.sourceId === clip.sourceId &&
        c.version === clip.version &&
        c.projectId === clip.projectId &&
        c.kind === clip.kind &&
        c.text === clip.text &&
        c.title === clip.title &&
        c.source === clip.source &&
        c.excerpt === clip.excerpt &&
        c.questionId === clip.questionId &&
        c.roleId === clip.roleId,
    )
  )
    draft.clips.push({ ...clip })
}

function answer(clips: Clip[]) {
  if (!clips.length)
    return "已收到你的问题。可以把相关记录拖进草稿，我们再一起核对覆盖区间和判断依据。"
  const compare = ["x", "y"].every((id) =>
    clips.some((c) => c.kind === "material" && c.sourceId === id && !c.excerpt),
  )
  return (
    "收到 " +
    clips.length +
    " 份材料。" +
    (compare
      ? "记录甲比记录乙多了区间 ①。可以先比较共同区间 ②、③，再单独标出缺失的一段。"
      : "先核对「" +
        Array.from(clips[0].title).slice(0, 50).join("") +
        "」的出处和适用范围，再讨论是否需要修改判断。")
  )
}

function unique<T>(items: T[]) {
  return items.length === 1 ? items[0] : undefined
}

class Sessions {
  private data: ResearchData
  private bindings: Role[]
  private chats = new Map<string, Conversation>()
  private listeners = new Set<() => void>()
  private revision = 0
  private focused?: string
  preference = "auto"
  readonly temporary?: TemporaryChat
  readonly live?: LiveStudy
  constructor(data: ResearchData, temporary?: TemporaryChat, live?: LiveStudy) {
    this.data = data
    this.bindings = data.roles.map((r) => ({ ...r }))
    this.temporary = temporary
    this.live = live
    if (live) {
      if (
        temporary ||
        data.roles[0]?.access !== "study" ||
        (data.roles.length !== 1 &&
          (!live.project ||
            !data.roles.slice(1).every((r) => r.access === "team" && r.id.startsWith("team:")))) ||
        data.roles[0].id !== "trial-codex"
      )
        throw Error("测试身份不符")
      live.bind(this.chat(data.roles[0].id), () => this.changed())
    }
    temporary?.bind(this.chat(temporary.role.id), () => this.changed())
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.revision
  registerMember(id: string, name: string) {
    if (
      !this.live?.project ||
      !id.startsWith("team:") ||
      !name ||
      this.data.roles.some((r) => r.id === id)
    )
      return
    const role: Role = { id, name, access: "team", projectId: null }
    this.bindings.push({ ...role })
    this.data.roles = [...this.data.roles, role]
    this.changed()
  }
  changed() {
    this.revision++
    this.listeners.forEach((fn) => fn())
  }
  chat(id: string) {
    let chat = this.chats.get(id)
    if (!chat) {
      chat = { ...empty(), turns: [], busy: false }
      this.chats.set(id, chat)
    }
    return chat
  }
  writable(id: string | undefined) {
    if (!id) return null
    const original = unique(this.bindings.filter((r) => r.id === id))
    const role = unique(this.data.roles.filter((r) => r.id === id))
    return original &&
      role &&
      (original.access === "mock" ||
        (original.access === "team" && this.live?.project && id.startsWith("team:")) ||
        (original.access === "study" && this.live !== undefined) ||
        (original.access === "temporary" && id === this.temporary?.role.id)) &&
      role.access === original.access &&
      role.projectId === original.projectId &&
      role.name === original.name
      ? role
      : null
  }
  focus(id: string) {
    this.focused = id
  }
  recipientFor(clip: Clip, explicit?: string) {
    if (explicit !== undefined) return this.writable(explicit)?.id ?? null
    if (this.preference !== "auto") {
      const target = this.writable(this.preference === "last" ? this.focused : this.preference)
      return target?.access === "mock" ? target.id : null
    }
    const nodes = this.data.nodes.filter((n) => n.projectId === clip.projectId)
    const nodeId = clip.questionId ?? (clip.kind === "node" ? clip.sourceId : undefined)
    const node = nodeId ? unique(nodes.filter((n) => n.id === nodeId)) : undefined
    if (
      clip.kind !== "message" &&
      nodeId &&
      (!node || (node.roleId && clip.roleId && node.roleId !== clip.roleId))
    )
      return null
    const project = unique(nodes.filter((n) => n.kind === "project"))
    const role = this.writable(
      clip.roleId ?? node?.roleId ?? (!nodeId ? project?.roleId : undefined),
    )
    return role?.access === "mock" && role.projectId === clip.projectId ? role.id : null
  }
  attach(id: string, clip: Clip) {
    if (!this.writable(id)) return
    add(this.chat(id), clip)
    this.changed()
  }
  move(id: string, target: string) {
    if (id === target || !this.writable(target)) return false
    const from = this.chat(id),
      to = this.chat(target)
    if (!from.text && !from.clips.length) return false
    to.text = [to.text, from.text].filter(Boolean).join("\n")
    from.clips.forEach((c) => add(to, c))
    Object.assign(from, empty())
    this.changed()
    return true
  }
  send(id: string, context?: MockContext) {
    const role = this.writable(id)
    const chat = this.chat(id)
    if (
      !role ||
      (context &&
        ((role.access !== "mock" && role.access !== "study") ||
          context.roleId !== id ||
          !context.current()))
    ) {
      this.changed()
      return
    }
    const message = this.live?.project
      ? desktopMessage(chat, context?.text)
      : { ...preview(chat, context?.text), elements: undefined }
    const { input, bytes, invalid } = message
    // Team tabs own their send path. Never fall through to a simulated reply.
    if (
      role.access === "team" ||
      (chat.busy && !(role.access === "study" && this.live?.canSteer)) ||
      !input.trim() ||
      (!this.live?.project && bytes > limit) ||
      invalid
    )
      return
    if (role.access === "study") {
      if (!context || !this.live) return
      const sent = new Set(chat.clips)
      const text = chat.text
      void this.live.send(
        input,
        context,
        () => {
          if (chat.text === text) chat.text = ""
          chat.clips = chat.clips.filter((c) => !sent.has(c))
          context.commit()
        },
        message.elements,
        [...sent],
      )
      return
    }
    if (role.access === "temporary") {
      const submitted = new Set(chat.clips)
      const text = chat.text
      void this.temporary?.send(input, () => {
        if (chat.text === text) chat.text = ""
        chat.clips = chat.clips.filter((c) => !submitted.has(c))
      })
      return
    }
    const local =
      id === "local-codex" && typeof window !== "undefined" ? window.localWorkbench : undefined
    if (id === "local-codex" && !local) return
    const reply: Clip = {
      kind: "message",
      sourceId: (local ? "codex-" : "mock-") + crypto.randomUUID(),
      projectId: role.projectId,
      roleId: id,
      title: role.name + "的回复",
      text: "",
      source: role.name + (local ? " ／ 第 " : " ／ 模拟第 ") + (chat.turns.length + 1) + " 轮",
      version: this.data.version,
      questionId: chat.clips.find((c) => c.projectId === role.projectId && c.questionId)
        ?.questionId,
    }
    if (local) {
      const previous = chat.turns
        .filter((t) => t.reply.text && !t.reply.text.startsWith("发送失败"))
        .slice(-3)
        .map((t) => "用户：" + t.input + "\n助手：" + t.reply.text)
        .join("\n")
        .slice(-8500)
      const prompt = previous ? "对话记录\n" + previous + "\n\n本次问题\n" + input : input
      chat.turns.push({ input, reply })
      Object.assign(chat, empty(), { busy: true })
      this.changed()
      void local
        .request({ kind: "codex_send", input: prompt })
        .then((value) => {
          reply.text = value.answer
        })
        .catch((error) => {
          reply.text = "发送失败 · " + error.message
        })
        .finally(() => {
          chat.busy = false
          this.changed()
        })
      return
    }
    const chunks = Array.from(answer(chat.clips))
    chat.turns.push({ input, reply })
    Object.assign(chat, empty(), { busy: true })
    // Appending to the in-memory mock log is its synchronous receipt.
    context?.commit()
    this.changed()
    const timer = setInterval(() => {
      reply.text += chunks.splice(0, 2).join("")
      if (!chunks.length) {
        clearInterval(timer)
        chat.busy = false
      }
      this.changed()
    }, 42)
  }
}

// Only the pane has access to submission. The shell gets the three routing methods.
export const sessions = new WeakMap<ChatController, Sessions>()
export function createChatController(
  data: ResearchData,
  temporary?: TemporaryChat,
  live?: LiveStudy,
): ChatController {
  const state = new Sessions(data, temporary, live)
  const controller: ChatController = {
    focus: (id) => state.focus(id),
    recipientFor: (clip, id) => state.recipientFor(clip, id),
    attach: (id, clip) => state.attach(id, clip),
  }
  sessions.set(controller, state)
  return controller
}
