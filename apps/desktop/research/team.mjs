// Only registered identities can receive messages. Registration requires an explicit user action.
import { readFileSync, existsSync, writeFileSync, renameSync } from "node:fs"
import { join, resolve } from "node:path"
import { home, checkRoot } from "./load.mjs"
import { TeamConnection } from "./team-connection.mjs"
import { randomUUID } from "node:crypto"
import { activities } from "./activity.mjs"

export function readTeam(dir) {
  const file = join(dir, "pilot-team.json")
  if (!existsSync(file)) return []
  const { version, project, root, members } = JSON.parse(
    readFileSync(file, "utf8").replace(/^\uFEFF/, ""),
  )
  if (
    version !== 1 ||
    project !== "科研工作台" ||
    resolve(root) !== home ||
    !Array.isArray(members) ||
    members.some(
      (m) => !/^[a-z][\w-]{0,47}$/.test(m.id) || !m.title || !/^[0-9a-f-]{36}$/.test(m.threadId),
    ) ||
    new Set(members.map((m) => m.id)).size !== members.length ||
    new Set(members.map((m) => m.threadId)).size !== members.length
  )
    throw Error("试点名册无法核对")
  return members
}
function textOf(item) {
  if (
    item.type === "functionCallOutput" &&
    item.namespace === "codex_app" &&
    item.kind === "delegation" &&
    ["create_thread", "send_message_to_thread"].includes(item.name)
  )
    return item.output?.match(/<input>([\s\S]*?)<\/input>/)?.[1]
}
export function teamHistory(thread, member, projectId) {
  if (
    thread.id !== member.threadId ||
    resolve(thread.cwd) !== home ||
    thread.ephemeral ||
    thread.parentThreadId ||
    (thread.projectId && thread.projectId !== projectId)
  )
    throw Error("对话身份或工作目录变化，已停止")
  // A separate App Server cannot tell whether the desktop writer is idle.
  return thread.turns
    .map((t) => {
      const questions = t.items.flatMap((item) => {
        if (item.type === "userMessage")
          return (item.content ?? [])
            .filter((i) => i.type === "text" && i.text)
            .map((i) => ({ text: i.text, elements: i.text_elements }))
        const text = textOf(item)
        return text ? [{ text }] : []
      })
      const question = questions
        .map((q) => q.text)
        .join("\n")
        .trim()
      const final = t.items
        .filter((i) => i.type === "agentMessage" && i.phase !== "commentary")
        .map((i) => i.text)
        .filter(Boolean)
        .join("\n\n")
      const comment = t.items
        .filter((i) => i.type === "agentMessage" && i.phase === "commentary")
        .at(-1)
      return {
        id: t.id,
        time: (t.completedAt || t.startedAt) * 1000 || undefined,
        activity: activities(t),
        clientIds: t.items
          .filter((i) => i.type === "userMessage" && i.clientId)
          .map((i) => i.clientId),
        question,
        questions,
        answer: final,
        progress: !final ? comment?.text : "",
        state:
          t.status === "completed" && final
            ? "answered"
            : // An independent reader can see interrupted with no completedAt
              // while the owning desktop is still computing this very turn.
              t.status === "failed" || (t.status === "interrupted" && t.completedAt != null)
              ? t.status
              : "unconfirmed",
      }
    })
    .filter((t) => t.answer || t.question)
}
function contains(t, text) {
  return ("\n" + t.question.replaceAll("\r\n", "\n") + "\n").includes("\n" + text + "\n")
}
export class Team {
  constructor(members, client = new TeamConnection(), send, dir) {
    this.members = members
    this.client = client
    this.dir = dir
    this.send =
      send ??
      ((id, text, request, settings, elements, images) =>
        client.submit(id, text, request, settings, elements, images))
    this.options = new Map()
    this.jobs = new Map()
    this.pending = new Map()
    this.recent = new Set()
    this.readers = new Map()
    this.proposals = new Map()
    this.links = []
    this.linkPath = dir && join(dir, "handoffs.json")
    if (this.linkPath && existsSync(this.linkPath)) {
      try {
        const links = JSON.parse(readFileSync(this.linkPath, "utf8"))
        if (
          !Array.isArray(links) ||
          links.some((l) => !l?.request || !l.source || !l.target || !l.turn)
        )
          throw Error()
        this.links = links
      } catch {
        this.linkIssue = "交办索引无法读取，已保留原文件。"
      }
    }
    if (client instanceof TeamConnection) {
      client.changed = (id) => this.changed(id)
      client.toolHandler = (call) => {
        const source = this.members.find((m) => m.threadId === call.threadId)
        if (!source || !client.threads.has(call.threadId)) throw Error("该线程没有在工作台接续")
        return this.tools(call, this.readers.get(source.id), source)
      }
    }
  }
  changed(id, roster = false) {
    const affected = new Set([
      id,
      ...this.links.filter((l) => l.target === id).map((l) => l.source),
    ])
    this.notify?.({
      affected: this.members.filter((m) => affected.has(m.threadId)).map((m) => m.id),
      roster: roster ? this.list() : undefined,
    })
  }
  remember(source, target, turn, request) {
    this.links.push({ source: source.threadId, target: target.threadId, turn, request })
    if (!this.linkPath || this.linkIssue) return
    try {
      const tmp = this.linkPath + ".tmp"
      writeFileSync(tmp, JSON.stringify(this.links))
      renameSync(tmp, this.linkPath)
    } catch {
      this.linkIssue = "交办回执仅在本次运行中可查，请勿重复发送。"
    }
  }
  async receipts(member, page) {
    const targets = new Map()
    const relevant = this.links.filter(
      (l) => l.source === member.threadId && page.some((t) => t.id === l.turn),
    )
    return Promise.all(
      relevant.map(async (link) => {
        const target = this.members.find((m) => m.threadId === link.target)
        const receipt = {
          turn: link.turn,
          request: link.request,
          member: target?.id,
          title: target?.title,
          state: "unknown",
        }
        if (!target) return receipt
        if (!targets.has(target.id)) targets.set(target.id, this.readTurns(target))
        try {
          const turns = await targets.get(target.id)
          const index = turns.findIndex((t) => t.clientIds.includes(link.request))
          if (index < 0)
            return {
              ...receipt,
              state: this.pending.get(target.id)?.some((p) => p.request === link.request)
                ? "queued"
                : "unknown",
            }
          const row = turns[index]
          return { ...receipt, state: row.state, targetTurn: row.id, limit: turns.length - index }
        } catch {
          return receipt
        }
      }),
    )
  }
  detach(reader) {
    for (const [id, active] of this.readers) if (active === reader) this.readers.delete(id)
  }
  async tools(call, reader, source) {
    const { name, args, turnId } = call
    if (name === "study_lookup") {
      if (!reader) throw Error("来源窗口已关闭，请按项目文件接续")
      return reader(args)
    }
    if (name === "colleagues") return { self: source?.id, members: this.list() }
    const target = this.members.find((m) => m.id === args.member)
    if (!target) throw Error("请先按名册确认成员标识")
    if (name === "last_reply") {
      const latest = await this.history(target, 12)
      const last = latest.turns.at(-1)
      const result = latest.turns.findLast((r) => r.state === "answered")
      return {
        member: target.title,
        state: last?.state ?? "empty",
        progress: last?.progress,
        completed: result ? { turnId: result.id, answer: result.answer } : null,
      }
    }
    if (
      name !== "prepare_task" ||
      !source ||
      target === source ||
      !turnId ||
      this.client.snapshot(source.threadId)?.turn !== turnId ||
      typeof args.task !== "string" ||
      !args.task.trim()
    )
      throw Error("请核对发起轮次、接收人和任务")
    const task = args.task.trim()
    const found = Array.from(this.proposals.values()).find(
      (p) => p.turnId === turnId && p.to === target.id && p.text === task,
    )
    if (!found) {
      const ticket = randomUUID()
      this.proposals.set(ticket, {
        ticket,
        turnId,
        source: source.id,
        to: target.id,
        title: target.title,
        text: task,
      })
      this.changed(source.threadId)
    }
    return { status: "待用户确认，尚未派发", member: target.title }
  }
  list() {
    return this.members.map(({ id, title }) => ({ id, title }))
  }
  get working() {
    return this.jobs.size > 0 || !!this.creating || !!this.client.working
  }
  async project() {
    if (this.client instanceof TeamConnection && !this.client.proc && this.client.seq > 0)
      this.connection = null
    if (!this.connection)
      this.connection = this.client.connect().catch((e) => {
        this.client.close()
        this.connection = null
        throw e
      })
    return this.connection
  }
  async readTurns(member) {
    const proj = await this.project()
    let result
    try {
      result = await this.client.call("thread/read", {
        threadId: member.threadId,
        includeTurns: true,
      })
    } catch (e) {
      if (!this.client.proc) this.connection = null
      throw e
    }
    const rows = teamHistory(result.thread, member, proj.id)
    this.options.set(member.id, {
      model: result.thread.model,
      effort: result.thread.reasoningEffort,
    })
    return rows
  }
  async history(member, limit = 12, preparing, locate) {
    const turns = await this.readTurns(member)
    // The native queue may combine supplements in one turn. Match each message
    // separately, ignoring text that was already present before it was sent.
    const outstanding = (this.pending.get(member.id) ?? []).filter((p) => {
      const match = turns.find(
        (t) =>
          t.clientIds.includes(p.request) ||
          (!t.clientIds.length && !p.known.has(t.id) && contains(t, p.text)),
      )
      if (!match) return true
      p.received = true
      return match.state === "unconfirmed"
    })
    if (outstanding.length) this.pending.set(member.id, outstanding)
    else this.pending.delete(member.id)
    if (preparing) return new Set(turns.filter((t) => contains(t, preparing)).map((t) => t.id))
    const count = Number.isSafeInteger(limit) && limit > 0 ? limit : 12
    const at = locate ? turns.findIndex((row) => row.id === locate) : -1
    const page = turns.slice(-Math.max(count, at < 0 ? 0 : turns.length - at))
    const stream = this.client.snapshot?.(member.threadId)
    const deferred =
      !stream && this.client.acquire
        ? await this.client
            .call("thread/queue/list", { threadId: member.threadId })
            .then((r) => r.data?.length ?? 0)
            .catch(() => null)
        : 0
    return {
      stream,
      settings: this.options.get(member.id),
      receipts: await this.receipts(member, page),
      warning: this.linkIssue,
      proposals: Array.from(this.proposals.values()).filter((p) => p.source === member.id),
      deferred,
      turns: page,
      earlier: turns.length - page.length,
      queued: outstanding.length > 0,
      received: outstanding.length > 0 && outstanding.every((p) => p.received),
      waiting: outstanding.length,
    }
  }
  async appoint(source, a, reader) {
    const title = typeof a.title === "string" && a.title.trim()
    const text = typeof a.text === "string" && a.text.trim()
    if (
      !this.dir ||
      !title ||
      !text ||
      /[\r\n\u0000]/.test(title) ||
      text.includes("\0") ||
      a.confirm !== true ||
      (source && !a.turnId) ||
      !a.request ||
      this.recent.has(a.request)
    )
      throw Error("请核对名称和首条任务再确认")
    if (this.creating) throw Error("已有一个任命在处理")
    if (this.members.some((m) => m.title === title)) throw Error("已有同名负责人，请核对名册")
    this.creating = true
    let threadId
    try {
      if (source) {
        const prior = await this.history(source, a.limit)
        if (!prior.turns.some((t) => t.id === a.turnId && t.state === "answered"))
          throw Error("未找到原始建议，请刷新记录")
      }
      checkRoot(JSON.parse(readFileSync(join(home, "写入状态.json"), "utf8")))
      const path = join(this.dir, "pilot-team.json")
      const before = existsSync(path) ? readFileSync(path, "utf8") : null
      if (JSON.stringify(readTeam(this.dir)) !== JSON.stringify(this.members))
        throw Error("名册已变动，请先重新加载")
      this.recent.add(a.request)
      threadId = await this.client.createMember(await this.project(), title)
      const member = { id: "role-" + randomUUID(), title, threadId }
      const next = {
        ...(before === null
          ? { version: 1, project: "科研工作台", root: home }
          : JSON.parse(before.replace(/^\uFEFF/, ""))),
        members: [...this.members, member],
      }
      const tmp = path + "." + randomUUID() + ".tmp"
      writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", { flag: "wx" })
      if ((existsSync(path) ? readFileSync(path, "utf8") : null) !== before)
        throw Error("名册已变动")
      renameSync(tmp, path)
      this.members.push(member)
      if (reader) this.readers.set(member.id, reader)
      const warnings = []
      try {
        await this.client.call("thread/name/set", { threadId, name: title })
      } catch {
        warnings.push("Codex 侧名称待核对")
      }
      try {
        await this.send(threadId, text, a.request, a.settings)
        this.pending.set(member.id, [{ text, known: new Set(), request: a.request }])
        if (source) this.remember(source, member, a.turnId, a.request)
      } catch {
        warnings.push("首条任务的回执未确认，请先核对历史，不要重复新建。")
      }
      this.changed(member.threadId, true)
      return { member: { id: member.id, title }, warning: warnings.join(" · ") }
    } catch (e) {
      if (threadId)
        throw Error("已创建线程 " + threadId + "，名册尚未更新，未发送任务。请核对后再继续。")
      throw e
    } finally {
      this.creating = false
    }
  }
  async handle(a, reader) {
    if (a.kind === "team_create") return this.appoint(null, a, reader)
    const member = this.members.find((m) => m.id === a.member)
    if (!member) throw Error("该对话不在试点名册内")
    if (a.kind === "team_appoint") return this.appoint(member, a, reader)
    if (a.kind === "team_review") {
      const proposal = this.proposals.get(a.ticket)
      if (
        !proposal ||
        proposal.source !== member.id ||
        typeof a.confirm !== "boolean" ||
        proposal.submitting
      )
        throw Error("待交办事项已处理，请刷新")
      if (!a.confirm) {
        this.proposals.delete(a.ticket)
        this.changed(member.threadId)
        return { cancelled: true }
      }
      proposal.submitting = true
      try {
        const receipt = await this.handle(
          {
            kind: "team_send",
            member: proposal.to,
            request: a.ticket,
            text: "来自" + member.title + "的委托\n" + proposal.text,
          },
          reader,
        )
        this.proposals.delete(a.ticket)
        this.remember(
          member,
          this.members.find((m) => m.id === proposal.to),
          proposal.turnId,
          a.ticket,
        )
        this.changed(member.threadId)
        return receipt
      } finally {
        proposal.submitting = false
      }
    }
    if (a.kind === "team_stream") return this.client.snapshot(member.threadId)
    if (a.kind === "team_decide") return this.client.decide(member.threadId, a)
    if (a.kind === "team_continue" && a.confirm === true) {
      await this.history(member)
      checkRoot(JSON.parse(readFileSync(join(home, "写入状态.json"), "utf8")))
      if (reader) this.readers.set(member.id, reader)
      return { owned: await this.client.acquire(member.threadId, true) }
    }
    if (a.kind === "team_read") return this.history(member, a.limit, undefined, a.locate)
    if (
      a.kind !== "team_send" ||
      typeof a.text !== "string" ||
      !a.text.trim() ||
      a.text.includes("\0") ||
      typeof a.request !== "string" ||
      !a.request
    )
      throw Error("未发送，请检查收件人和消息")
    if (this.jobs.has(member.id) || this.recent.has(a.request))
      throw Error("消息已提交，不会重复发送")
    this.jobs.set(member.id, true)
    try {
      const text = a.text.trim().replaceAll("\r\n", "\n")
      if (a.expectedTurnId) {
        this.recent.add(a.request)
        if (this.recent.size > 200) this.recent.delete(this.recent.values().next().value)
        return await this.client.supplement(
          member.threadId,
          a.expectedTurnId,
          a.text,
          a.request,
          a.elements,
          a.images,
        )
      }
      const known = await this.history(member, 0, text)
      if (this.pending.get(member.id)?.some((p) => p.text === text))
        throw Error("相同消息正在等待回执，草稿已保留")
      checkRoot(JSON.parse(readFileSync(join(home, "写入状态.json"), "utf8")))
      this.recent.add(a.request)
      if (this.recent.size > 200) this.recent.delete(this.recent.values().next().value)
      if (
        reader &&
        (!this.client.snapshot?.(member.threadId)?.busy || !this.readers.has(member.id))
      )
        this.readers.set(member.id, reader)
      const owned = await this.send(
        member.threadId,
        a.text,
        a.request,
        a.settings,
        a.elements,
        a.images,
      )
      this.pending.set(member.id, [
        ...(this.pending.get(member.id) ?? []),
        { text, known, request: a.request },
      ])
      this.changed(member.threadId)
      return { queued: true, owned: owned === true }
    } finally {
      this.jobs.delete(member.id)
    }
  }
  idle() {
    if (this.working) return
    this.client.close()
    this.connection = null
  }
  close() {
    this.client.close()
    this.connection = null
  }
}
