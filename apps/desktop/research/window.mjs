import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { dirname } from "node:path"
import { createInterface } from "node:readline"
import { ResearchProject } from "./project.mjs"
import { readEvidence } from "./evidence.mjs"
import { paperPage } from "./papers.mjs"
import { modelOptions, checkedSettings } from "./model-options.mjs"

export async function windowSession({
  payload,
  profile,
  check,
  project,
  image,
  team,
  onStart,
  onReady,
  onReview,
  probe = false,
}) {
  const argv = [
    profile,
    ...(check ? ["--check"] : []),
    ...(project ? ["--project"] : []),
    ...(probe ? ["--probe"] : []),
  ]
  const child = spawn(image, argv, {
    cwd: dirname(image),
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true,
    env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile },
  })
  onStart?.(child)
  let message = "",
    broken
  const broker = project
    ? windowServices({
        payload,
        check,
        team,
        onReview,
        onError: (e) => {
          broken = e
        },
        deliver: (body) => {
          if (!child.stdin.writable) return false
          child.stdin.write("LOOKUP " + body + "\n")
          return true
        },
      })
    : null
  if (broker) {
    createInterface({ input: child.stdout }).on("line", async (line) => {
      if (line === "WINDOW_READY") {
        onReady?.()
        return
      }
      if (!line.startsWith("PROJECT ")) {
        if (check && line.startsWith("RESEARCH_CHECK ")) message += line + "\n"
        return
      }
      const response = await broker.request(line.slice(8))
      if (child.stdin.writable) child.stdin.write(response + "\n")
    })
  } else child.stdout.setEncoding("utf8").on("data", (t) => (message += t))
  child.stdin.on("error", (e) => (broken = e))
  const done = new Promise((ok, fail) => {
    child.on("error", fail)
    child.on("close", (code) => (code === 0 ? ok() : fail(Error("窗口退出 " + code))))
  })
  const timer = check ? setTimeout(() => child.kill(), 35000) : null
  try {
    child.stdin.write(JSON.stringify({ data: payload, check, project, resident: !!onReady }) + "\n")
    if (!broker) child.stdin.end()
    await done
    if (broken) throw broken
    if (check) {
      const m = message.match(/^RESEARCH_CHECK (.+)$/m)
      if (!m) throw Error("未收到桌面检查结果")
      const answer = JSON.parse(m[1])
      if (answer.error || answer.stage !== check) throw Error(answer.error || "检查阶段不匹配")
      console.log("PASS native", answer)
    }
  } finally {
    broker?.close()
    if (timer) clearTimeout(timer)
  }
}
export function windowServices({
  payload,
  check,
  team,
  onReview,
  desktop,
  preferences,
  deliver,
  onError,
  renderPage,
  library,
  stage,
  release,
}) {
  let active = true
  let broker = new ResearchProject()
  let models
  const queries = new Map()
  function readWindow({ action, key = "", offset = 0 }) {
    if (
      !active ||
      typeof key !== "string" ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !["list", "current", "find", "article", "asset", "snapshot", "read"].includes(action)
    )
      throw Error("未找到窗口或查询参数不符")
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          queries.delete(id)
          reject(Error("窗口没有返回查阅结果"))
        },
        action === "read" && /^(paper:|文献[:：])/i.test(key) ? 90000 : 15000,
      )
      queries.set(id, (result) => {
        clearTimeout(timer)
        if (typeof result?.payload === "string") resolve(result.payload)
        else reject(Error(result?.title || "窗口已关闭"))
      })
      if (!deliver(JSON.stringify({ id, action, key, offset }))) {
        queries.delete(id)
        clearTimeout(timer)
        reject(Error("来源窗口已关闭"))
      }
    })
  }

  if (team)
    broker.toolHandler = (call) => {
      if (!broker.id || call.threadId !== broker.id) throw Error("找不到对应的科研对话")
      return team.tools(call, readWindow)
    }

  return {
    close() {
      active = false
      team?.detach(readWindow)
      for (const done of queries.values()) done()
      queries.clear()
      broker.close()
    },
    async request(body) {
      let response
      try {
        const { action, id } = JSON.parse(body)
        if (action.kind === "temporary_reset" && team && !check) {
          if (action.key !== broker.state.key || broker.state.busy)
            throw Error("当前轮次还未结束或已切换，请稍后再试")
          const old = broker
          broker = new ResearchProject()
          broker.toolHandler = old.toolHandler
          old.close()
          return JSON.stringify({ value: broker.state })
        }
        if (action.kind === "chat_models") {
          if (check || !team) return JSON.stringify({ value: null })
          await team.project()
          models ??= await modelOptions(team.client)
          return JSON.stringify({ value: models })
        }
        if (
          action.images !== undefined &&
          (!Array.isArray(action.images) ||
            !action.images.every(
              (url) => typeof url === "string" && /^data:image\/jpeg;base64,[\w+/=]+$/.test(url),
            ))
        )
          throw Error("请重新核对图像附件")
        if (action.kind === "preferences_save" && preferences) {
          if (action.value?.model && !models) models = await modelOptions(team.client)
          return JSON.stringify({ value: preferences.set(action.value, models) })
        }
        const preferred = preferences?.get()
        if (
          !action.settings &&
          preferred?.model &&
          !action.expectedTurnId &&
          ["team_send", "team_create", "team_appoint", "send"].includes(action.kind)
        ) {
          if (!models) {
            await team.project()
            models = await modelOptions(team.client)
          }
          const item = models.choices.find((m) => m.model === preferred.model)
          if (item && (!item.efforts.length || item.efforts.includes(preferred.effort)))
            action.settings = checkedSettings(models, preferred)
        }
        if (action.settings) action.settings = checkedSettings(models, action.settings)
        if (check && !["study_open", "desk_reply", "check_reader"].includes(action.kind))
          throw Error("窗口检查不发送消息")
        if (check === "seed" && action.kind === "study_open") {
          const project = await broker.connect()
          console.log("PASS Codex App Server ·", project.name, "· 已核对项目，未创建会话")
        }
        if (desktop && action.kind.startsWith("desk_") && action.kind !== "desk_reply") {
          response = { value: await desktop(action) }
        } else if (action.kind === "desk_reply") {
          queries.get(action.id)?.(action.result)
          queries.delete(action.id)
          response = { value: true }
        } else if (check && action.kind === "check_reader") {
          // Reply to this frame first. The separate lookup arrives asynchronously.
          Promise.all([
            readWindow({ action: "asset", key: "A0016" }),
            readWindow({ action: "list" }),
          ])
            .then(async ([body, list]) => {
              if (JSON.parse(body).asset !== "A0016") throw Error("资产查阅不符")
              const key = JSON.parse(list).find((item) => item.kind === "board").id
              const board = JSON.parse(await readWindow({ action: "snapshot", key }))
              if (!board.cards.some((c) => c.text === "仅限独立复验"))
                throw Error("未共享面板查阅不符")
              console.log("PASS native lookup of unattached A0016 and unshared board")
            })
            .catch((e) => {
              onError(e)
            })
          response = { value: true }
        } else if (action.kind === "library_release") {
          release?.(action.ticket)
          response = { value: true }
        } else if (library && action.kind.startsWith("library_")) {
          response = { value: await library.handle(action, stage) }
        } else if (action.kind === "paper_page")
          response = { value: await paperPage(payload.papers, action.key, action.page, renderPage) }
        else if (action.kind === "evidence_read")
          response = {
            value: readEvidence(JSON.parse(payload.source.linksJson), action.index, action.lines),
          }
        else if (onReview && action.kind === "check_edition")
          response = { value: await onReview(payload.editionId) }
        else if (
          team &&
          [
            "team_read",
            "team_send",
            "team_stream",
            "team_continue",
            "team_decide",
            "team_appoint",
            "team_create",
            "team_review",
          ].includes(action.kind)
        )
          response = { value: await team.handle(action, readWindow) }
        else {
          const value = await broker.dispatch(action, id)
          response = {
            value:
              action.kind === "study_open" && team ? { ...value, members: team.list() } : value,
          }
        }
      } catch (e) {
        response = { error: String(e.message).slice(0, 320) }
      }

      return JSON.stringify(response)
    },
  }
}
