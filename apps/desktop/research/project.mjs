// A fresh chat connection writes only its own project thread.
// The webview has no project selection, filesystem commands or generic RPC bridge.
import { record } from "./activity.mjs"
import { steer } from "./model-options.mjs"
import { spawn, spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { createInterface } from "node:readline"
import { delimiter, isAbsolute, join, resolve } from "node:path"
import { home, checkRoot } from "./load.mjs"
import { colleagues, answerTool } from "./research-tools.mjs"
import { readFileSync, statSync } from "node:fs"

// Explorer does not inherit the App Server's private PATH. Resolve the CLI
// explicitly, without changing the user's PATH or pinning a Store version.
function installedCodex() {
  if (process.platform !== "win32" || !process.env.SystemRoot) return
  const ps = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
  const r = spawnSync(
    ps,
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); (Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation",
    ],
    { encoding: "utf8", windowsHide: true, timeout: 10000, stdio: ["ignore", "pipe", "ignore"] },
  )
  const root = r.stdout?.trim()
  if (r.status === 0 && root && isAbsolute(root)) return join(root, "app", "resources", "codex.exe")
}

export function codexExecutable(env = process.env, installed = installedCodex) {
  function valid(p) {
    if (!p || !isAbsolute(p)) return false
    try {
      return statSync(p).isFile()
    } catch {
      return false
    }
  }
  const override = env.WORKBENCH_CODEX_EXE
  if (override) {
    if (!valid(override)) throw Error("WORKBENCH_CODEX_EXE 未指向有效的 Codex CLI 文件")
    return override
  }
  for (const item of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    const dir = item.trim().replace(/^"|"$/g, "")
    if (!isAbsolute(dir)) continue
    const file = join(dir, "codex.exe")
    if (valid(file)) return file
  }
  const file = installed()
  if (valid(file)) return file
  throw Error("找不到 codex.exe。请检查 Codex 安装位置或 WORKBENCH_CODEX_EXE")
}

const projectName = "科研工作台"
export function projectFor(projects) {
  const hits = projects.filter(
    (p) => p.name === projectName && p.roots?.some((r) => resolve(r.path) === home),
  )
  if (hits.length !== 1) throw Error("未唯一匹配「科研工作台」与正式科研根，停止新建")
  return hits[0]
}
export function confirmFresh(t, p, temporary = false) {
  if (
    !t?.id ||
    t.projectId !== p.id ||
    resolve(t.cwd) !== home ||
    t.ephemeral !== temporary ||
    (temporary && !!t.path) ||
    t.parentThreadId ||
    t.forkedFromId ||
    t.turns?.length !== 0
  )
    throw Error("未确认全新对话的项目归属，不发送")
}
export const tool = {
  type: "function",
  name: "study_lookup",
  deferLoading: false,
  description:
    "按需查阅科研工作台。current 获取正文位置，list 找面板和批注，find 按标题或 ID 搜研究，read 取批注或条目，article 按研究 ID 读正文，snapshot 按面板 ID 获取快照，asset 按 A 编号读资产。查文献时 find 的 key 用 paper:关键词，read 用 paper:题录标识 或 paper:文件版本标识@页序 读取指定 PDF 页文本及批注，首页为 1。offset 从 0 开始，按 next 翻页。",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: {
        type: "string",
        enum: ["list", "article", "snapshot", "read", "asset", "current", "find"],
      },
      key: { type: "string" },
      offset: { type: "integer", minimum: 0 },
    },
    required: ["action", "key", "offset"],
  },
}
function reply(success, text) {
  return { success, contentItems: [{ type: "inputText", text }] }
}
export class ResearchProject {
  constructor() {
    this.seq = 0
    this.calls = new Map()
    this.id = ""
    this.lookups = []
    this.state = {
      kind: "test_chat",
      key: "test:" + randomUUID(),
      revision: 0,
      busy: false,
      error: null,
      messages: [],
      study: { accepted: null, pending: null, accesses: [] },
    }
  }
  write(m) {
    if (!this.proc?.stdin?.writable) throw Error("项目连接已关闭")
    this.proc.stdin.write(JSON.stringify(m) + "\n")
  }
  call(method, params) {
    const id = ++this.seq
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => {
        this.calls.delete(id)
        fail(Error(method + " 未确认，未自动重发"))
      }, 30000)
      this.calls.set(id, { ok, fail, timer })
      try {
        this.write({ id, method, params })
      } catch (err) {
        clearTimeout(timer)
        this.calls.delete(id)
        fail(err)
      }
    })
  }
  close(reason = Error("本机连接结束")) {
    for (const q of this.calls.values()) {
      clearTimeout(q.timer)
      q.fail(reason)
    }
    this.calls.clear()
    const p = this.proc
    this.proc = null
    this.project = null
    if (p) {
      p.stdin.end()
      setTimeout(() => {
        if (p.exitCode === null) p.kill()
      }, 1000).unref()
    }
  }
  fail(reason) {
    this.state.busy = false
    const message = String(reason?.message ?? reason).slice(0, 350)
    this.state.canReconnect = !this.id && !this.requestedThread
    this.state.error = this.state.canReconnect ? "未发送。" + message : message
    this.state.study.pending = null
    this.lookups.length = 0
    this.state.approval = null
    this.approvals?.clear()
    this.close(reason instanceof Error ? reason : Error(message))
  }
  async connect() {
    if (this.project && this.proc && !this.id) return this.project
    if (this.proc || this.id) throw Error("不会接管既有会话")
    const exe = codexExecutable()
    const env = { ...process.env }
    // This stdio child is an independent client, not the packaged application's
    // registered core. Keep Codex's own configuration, sandbox and approval policy.
    for (const key of [
      "CODEX_WINDOWS_REGISTERED_CORE",
      "CODEX_THREAD_ID",
      "CODEX_SESSION_ID",
      "CODEX_TOOL_CALL_ID",
      "CODEX_MCP_PARENT_PID",
      "CODEX_MCP_PARENT_BINDING",
      "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
      "CODEX_APP_TOOLS_PIPE_PATH",
    ])
      delete env[key]
    const p = (this.proc = spawn(exe, ["app-server", "--stdio"], {
      cwd: home,
      env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    }))
    p.on("error", (e) => {
      if (p === this.proc) this.fail(Error("启动 Codex 失败（" + e.code + "） " + exe))
    })
    p.stdin.on("error", (e) => {
      if (p === this.proc) this.fail(e)
    })
    p.on("exit", (code, signal) => {
      if (p === this.proc) this.fail("本机 Codex 已停止（" + (code ?? signal) + "）")
    })
    createInterface({ input: p.stdout }).on("line", (line) => {
      if (p !== this.proc) return
      try {
        this.receive(JSON.parse(line))
      } catch (e) {
        this.fail(e)
      }
    })
    await this.call("initialize", {
      clientInfo: { name: "personal_workbench", version: "0.9.0" },
      capabilities: { experimentalApi: true },
    })
    this.write({ method: "initialized", params: {} })
    const projects = []
    let cursor
    do {
      const page = await this.call("project/list", { limit: 100, cursor })
      projects.push(...page.data)
      cursor = page.nextCursor
    } while (cursor)
    this.project = projectFor(projects)
    return this.project
  }
  async start() {
    const project = await this.connect()
    this.requestedThread = true
    const { thread, sandbox, approvalPolicy } = await this.call("thread/start", {
      cwd: home,
      projectId: project.id,
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "never",
      dynamicTools: this.toolHandler ? [tool, ...colleagues] : [tool],
      runtimeWorkspaceRoots: [home],
      developerInstructions:
        "这是临时对话，用于查阅和讨论。按需用 study_lookup 读取研究、文献、批注或面板。只读查阅，不修改资料、不派工。",
    })
    confirmFresh(thread, project, true)
    if (sandbox?.type !== "readOnly" || approvalPolicy !== "never")
      throw Error("未确认临时对话为只读，本次未发送")
    this.id = thread.id
    this.state.threadId = this.id
    this.state.projectId = project.id
  }
  receive(m) {
    if (m.id != null && !m.method) {
      const q = this.calls.get(m.id)
      if (!q) return
      this.calls.delete(m.id)
      clearTimeout(q.timer)
      if (m.error) q.fail(Error(m.error.message))
      else q.ok(m.result)
      return
    }
    const p = m.params ?? {},
      s = this.state
    if (m.id != null) {
      if (
        m.method === "item/tool/call" &&
        p.threadId === this.id &&
        p.turnId === this.turn &&
        this.state.busy &&
        this.toolHandler &&
        colleagues.some((t) => t.name === p.tool)
      ) {
        const connection = this.proc
        void answerTool(this.toolHandler, m, (out) => {
          if (connection && this.proc === connection) this.write(out)
        })
        return
      }
      if (
        this.id &&
        p.threadId === this.id &&
        p.turnId === this.turn &&
        s.busy &&
        ["item/commandExecution/requestApproval", "item/fileChange/requestApproval"].includes(
          m.method,
        )
      ) {
        const command = m.method.includes("commandExecution")
        const canAccept =
          command &&
          !!p.command &&
          !p.additionalPermissions &&
          !p.networkApprovalContext &&
          (!p.availableDecisions || p.availableDecisions.includes("accept"))
        this.approvals ??= new Map()
        const ticket = randomUUID()
        this.approvals.set(ticket, {
          id: m.id,
          view: {
            ticket,
            canAccept,
            detail: command
              ? p.command || "未提供命令"
              : p.grantRoot || "未展示文件改动，需在 Codex 中核对",
            reason: p.reason,
            cwd: p.cwd,
          },
        })
        s.approval = this.approvals.values().next().value.view
        return
      }
      if (
        !this.id ||
        m.method !== "item/tool/call" ||
        p.threadId !== this.id ||
        p.turnId !== this.turn ||
        p.tool !== "study_lookup"
      ) {
        this.write({ id: m.id, error: { code: -32601, message: "此窗口不接受该操作" } })
        return
      }
      const { action, key, offset } = p.arguments ?? {}
      if (
        !tool.inputSchema.properties.action.enum.includes(action) ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        typeof key !== "string" ||
        !s.busy
      ) {
        this.write({ id: m.id, result: reply(false, "未找到此项或参数不符") })
        return
      }
      const call = { ticket: randomUUID(), action, key, offset }
      this.lookups.push({ id: m.id, call })
      s.study.pending ??= call
      return
    }
    if (!this.id || p.threadId !== this.id || !s.busy || !this.turn) return
    const last = s.messages.at(-1)
    if (m.method === "turn/completed" && p.turn?.id === this.turn) {
      this.approvals?.clear()
      s.approval = null
      this.turn = null
      s.busy = false
      s.study.pending = null
      this.lookups.length = 0
      if (p.turn.status !== "completed" || !last.text.trim())
        this.fail(p.turn?.error?.message ?? "本轮未取得完整回复")
      return
    }
    if (p.turnId !== this.turn) return
    record((last.activity ??= []), m.method, p)
    if (
      m.method === "item/completed" &&
      p.item?.type === "agentMessage" &&
      p.item.phase === "commentary"
    )
      last.text = this.completedText ?? ""
    if (m.method === "item/agentMessage/delta") {
      if (this.currentItem !== p.itemId) {
        this.currentItem = p.itemId
        last.text = this.completedText ? this.completedText + "\n\n" : ""
      }
      last.text += p.delta
    }
    if (
      m.method === "item/completed" &&
      p.item?.type === "agentMessage" &&
      p.item.phase !== "commentary"
    )
      last.text = this.completedText = [this.completedText, p.item.text]
        .filter(Boolean)
        .join("\n\n")
  }
  async dispatch(a, requestId) {
    const s = this.state
    if (a.kind === "study_open") return s
    if (a.key !== s.key) throw Error("此窗口无法访问其他会话")
    if (a.kind === "steer") {
      if (!s.busy || this.turn !== a.expectedTurnId || this.steering || s.revision !== a.revision)
        throw Error("原轮次已变化，补充未发送")
      const question = s.messages.at(-2)
      this.steering = true
      try {
        const turnId = await steer(
          this,
          this.id,
          this.turn,
          a.text,
          requestId,
          a.elements,
          a.images,
        )
        ;(question.additions ??= []).push({ text: a.text, elements: a.elements })
        return { turnId }
      } finally {
        this.steering = false
      }
    }
    if (a.kind === "decision") {
      const record = this.approvals?.get(a.ticket)
      if (
        !record ||
        !s.busy ||
        s.approval?.ticket !== a.ticket ||
        typeof a.accept !== "boolean" ||
        (a.accept && !record.view.canAccept)
      )
        throw Error("审批请求失效或不可直接批准")
      this.write({ id: record.id, result: { decision: a.accept ? "accept" : "decline" } })
      this.approvals.delete(a.ticket)
      s.approval = this.approvals.values().next().value?.view ?? null
      return s
    }
    if (a.kind === "read") {
      if (a.reconnect === true && s.canReconnect && !this.requestedThread && !this.id && !s.busy) {
        s.busy = true
        try {
          await this.connect()
          s.canReconnect = false
          s.error = null
        } catch (e) {
          this.fail(e)
        } finally {
          s.busy = false
        }
      }
      return s
    }
    if (a.kind === "study_result") {
      const pending = s.study.pending
      if (!s.busy || !pending || a.ticket !== pending.ticket) throw Error("查阅已失效")
      const ok = typeof a.payload === "string" && Buffer.byteLength(a.payload) <= 48000
      const { id } = this.lookups.shift()
      s.study.pending = this.lookups[0]?.call ?? null
      this.write({ id, result: reply(ok, ok ? a.payload : "未找到此项或参数不符") })
      if (ok)
        s.study.accesses.push({
          turn: s.study.accepted,
          action: pending.action,
          title: String(a.title).slice(0, 100),
          bytes: Buffer.byteLength(a.payload),
        })
      return s
    }
    if (
      a.kind !== "send" ||
      s.busy ||
      s.error ||
      a.revision !== s.revision ||
      !requestId ||
      typeof a.text !== "string" ||
      !a.text.trim()
    )
      throw Error("发送状态或内容不符")
    checkRoot(JSON.parse(readFileSync(resolve(home, "写入状态.json"), "utf8")))
    s.busy = true
    try {
      if (!this.id) await this.start()
      const text = a.text
      const { turn } = await this.call("turn/start", {
        threadId: this.id,
        model: a.settings?.model,
        effort: a.settings?.effort,
        input: [
          { type: "text", text, text_elements: a.elements ?? [] },
          ...(a.images ?? []).map((url) => ({ type: "image", url })),
        ],
      })
      if (!turn?.id) throw Error("未取得轮次标识")
      this.turn = turn.id
      this.currentItem = null
      this.completedText = ""
      s.revision++
      s.messages.push(
        { role: "user", id: requestId, text: a.text, elements: a.elements },
        { role: "assistant", id: turn.id, text: "", time: Date.now(), activity: [] },
      )
      s.study.accepted = requestId
      // No artificial deadline on an active research turn. Process exit and
      // individual RPC timeouts are handled separately; never replay a send.
      return s
    } catch (e) {
      this.fail(e)
      if (s.canReconnect) return s
      throw e
    }
  }
}
