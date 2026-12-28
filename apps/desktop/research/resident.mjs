// Tauri, tray, JS services and IPC share one process. Temporary test and
// installed profiles are disjoint; all windows see the same team.
import { createRequire } from "node:module"
import { createHash, randomUUID } from "node:crypto"
import { join, resolve } from "node:path"
import { mkdirSync, readFileSync, realpathSync, writeFileSync, renameSync } from "node:fs"
import { monitorSources } from "./live-sources.mjs"
import { snapshot, libraryRoot, home as researchHome, assetRoot } from "./load.mjs"
import { Library } from "./library.mjs"
import { windowServices } from "./window.mjs"
import { Team, readTeam } from "./team.mjs"
import * as readers from "./readers.mjs"
const native = createRequire(import.meta.url)("./research.node")
const base = resolve(process.argv[2])
const home = resolve(process.env.LOCALAPPDATA, "ResearchWorkbench")
const probe = process.argv.includes("--probe")
const libraryStorage = probe ? join(base, "library") : libraryRoot
if (!probe && base !== home) throw Error("配置路径不正确")
if (probe && !base.startsWith(join(home, "checks") + "\\")) throw Error("检查路径不正确")
import { referenceTool } from "./reference-tools.mjs"
import { preferences, version, requireEdition } from "./preferences.mjs"
import { windowHub, save } from "./window-hub.mjs"
const windows = new Map()
const hub = windowHub(base, windows, (win, msg) => native.deliver(win.label, JSON.stringify(msg)))
const settings = preferences(base, (value) => {
  for (const w of windows.values())
    if (w.ready) native.deliver(w.label, JSON.stringify({ event: "preferences", value }))
})
const team = new Team(readTeam(base), undefined, undefined, base)
function priorEdition() {
  try {
    const saved = JSON.parse(readFileSync(join(base, "status.json"), "utf8"))
    return [saved.edition, saved.previousEdition].find(
      (s) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s),
    )
  } catch {
    return undefined
  }
}
const previousEdition = priorEdition()
let opening = false,
  requested = false,
  exiting = false,
  error = "",
  activation = 0,
  lastEdition = ""

const placementsFile = join(base, "windows.json")
let placements = {}
try {
  placements = JSON.parse(readFileSync(placementsFile, "utf8"))
} catch {}
let monitor,
  generation = 0,
  updating
function announce(message) {
  for (const win of windows.values())
    if (win.ready) native.deliver(win.label, JSON.stringify(message))
}
function watchProblem(err) {
  const note = String(err?.message ?? err)
    .split("\n")[0]
    .slice(0, 150)
  announce({ event: "source-status", note })
}
async function reconcile() {
  if (updating) return updating
  if (!windows.size) return { changed: false }
  updating = (async () => {
    const { payload } = await snapshot(readers, libraryStorage, true)
    if (!windows.size) return { changed: false }
    for (const w of windows.values())
      if (payload.source.datasetId !== w.dataset) throw Error("研究库标识已变化")
    if (payload.editionId === lastEdition) {
      announce({
        event: "source-status",
        note: payload.pendingSources ? "正文已更新，部分关联待核" : "",
      })
      return { changed: false }
    }
    // Validate every view before committing any side of a release.
    const updates = [...windows.values()].map((w) => {
      const data = structuredClone(payload)
      const next = new Library(data.papers, libraryRoot, libraryStorage, w.library.notify)
      next.initial()
      return { w, data, next }
    })
    generation++
    for (const { w, data, next } of updates) {
      const upload = w.library.upload
      Object.assign(w.library, next, { upload })
      Object.assign(w.payload, data)
      w.edition = data.editionId
    }
    lastEdition = payload.editionId
    status()
    announce({ event: "sources", generation })
    return { changed: true }
  })().finally(() => {
    updating = null
  })
  return updating
}
function startWatching() {
  if (!probe && !monitor)
    monitor = monitorSources(
      { home: researchHome, assets: assetRoot, library: libraryRoot },
      reconcile,
      watchProblem,
    )
}
let previousSize = 0,
  closingSince = 0
async function launch(fresh) {
  if (windows.size || opening || fresh) return open(fresh ? "new" : "activate")
  const n =
    settings.get().startup === "restore"
      ? Math.max(1, Math.min(12, Number(placements.count) || 1))
      : 1
  for (let i = 0; i < n && !exiting; i++) {
    await open("restore")
    if (error) break
  }
}
let focused
const byLabel = new Map()
const notifyAll = (event) => {
  for (const w of windows.values())
    if (w.ready) native.deliver(w.label, JSON.stringify({ event: "sync", ...event }))
}
team.notify = notifyAll
function status() {
  const out = join(base, "status.json")
  const obj = {
    version,
    pid: process.pid,
    tray: process.pid,
    ready: !exiting,
    opening,
    activation,
    exiting,
    error,
    edition: lastEdition,
    previousEdition,
    members: team.list().length,
    windows: [...windows].map(([slot, w]) => ({
      slot,
      pid: process.pid,
      label: w.label,
      ready: w.ready,
    })),
  }
  writeFileSync(out + ".new", JSON.stringify(obj))
  renameSync(out + ".new", out)
}

function fail(e) {
  error = String(e?.message ?? e)
    .replace(/[\r\n]/g, " ")
    .slice(0, 250)
  if (!probe) native.notice(error)
  status()
}
function activate() {
  activation++
  const w = byLabel.get(focused) ?? [...windows.values()].at(-1)
  if (w && !probe) native.focusWindow(w.label)
  status()
}
async function open(intent) {
  if (exiting) return
  if (intent === "activate" && (opening || windows.size)) {
    activate()
    return
  }
  if (opening) {
    requested = true
    return
  }
  opening = true
  error = ""
  status()
  let win
  try {
    const active = windows.values().next().value
    const payload = active
      ? structuredClone(active.payload)
      : (await snapshot(readers, libraryStorage, true)).payload
    requireEdition(windows, payload.editionId)
    lastEdition = payload.editionId
    let slot = 1
    while (windows.has(slot)) slot++
    const profile = join(base, "profiles", "w" + slot)
    mkdirSync(profile, { recursive: true })
    if (realpathSync.native(profile) !== profile) throw Error("窗口配置位置不符")
    const label = "work-" + slot + "-" + randomUUID()
    win = {
      slot,
      label,
      payload,
      ready: false,
      dataset: payload.source.datasetId,
      edition: payload.editionId,
    }
    const library = payload.papers?.library
      ? new Library(payload.papers, libraryRoot, libraryStorage, (msg) => {
          if (msg.event === "metadata" || msg.event === "library-added") {
            // These writes have already been accepted locally. Advance live
            // windows together so they remain one edition for drag and review.
            const digest = createHash("sha256")
              .update(readFileSync(win.library.master))
              .digest("hex")
            lastEdition = createHash("sha256")
              .update(payload.researchRelease + "|" + digest)
              .digest("hex")
            for (const w of windows.values()) {
              w.edition = lastEdition
              w.payload.editionId = lastEdition
              w.library.base.version = digest
            }
            status()
          }
          for (const other of windows.values())
            if (other !== win) {
              other.library?.receive(msg)
              if (other.ready) native.deliver(other.label, JSON.stringify(msg))
            }
        })
      : null
    win.library = library
    const documents = new Map()
    const release = (ticket) => {
      if (!documents.has(ticket)) return
      native.dropDocument(label, ticket)
      clearTimeout(documents.get(ticket))
      documents.delete(ticket)
    }
    win.dispose = () => {
      for (const ticket of documents.keys()) release(ticket)
    }
    const stage = (bytes) => {
      const ticket = randomUUID()
      if (!native.holdDocument(label, ticket, bytes)) throw Error("窗口已关闭")
      documents.set(ticket, setTimeout(() => release(ticket), 120000).unref())
      return { ticket, byteLength: bytes.length }
    }
    win.service = windowServices({
      payload,
      library,
      preferences: settings,
      async desktop(a) {
        if (a.kind === "desk_snapshot") {
          const data = {
            ...win.payload,
            papers: { ...win.payload.papers, library: win.library.initial() },
          }
          return { ...stage(Buffer.from(JSON.stringify(data))), generation }
        }
        if (a.kind === "desk_reference") return referenceTool(a)
        if (a.kind === "desk_new") {
          if (opening || exiting) throw Error("正在准备窗口")
          await open("new")
          if (error) throw Error(error)
          return true
        }
        if (a.kind === "desk_cursor") {
          const at = JSON.parse(native.cursorWindow(label))
          const target = byLabel.get(at.label)
          if (!target || !target.ready || target === win || win.edition !== target.edition)
            return null
          return { slot: target.slot, x: at.x, y: at.y }
        }
        return hub.request(win, a)
      },
      release,
      stage,
      renderPage: native.renderPage,
      check: null,
      team,
      onError: fail,
      deliver: (frame) => native.deliver(label, frame),
      onReview: reconcile,
    })
    windows.set(slot, win)
    byLabel.set(label, win)
    native.openWindow(
      label,
      profile,
      probe,
      Buffer.from(
        JSON.stringify({
          data: library
            ? { ...payload, papers: { ...payload.papers, library: library.initial() } }
            : payload,
          project: true,
          resident: true,
          slot,
          previousEdition,
          version,
          generation,
          preferences: settings.get(),
          startup: intent === "new" ? "empty" : settings.get().startup,
          blank: intent === "new",
        }),
      ),
      JSON.stringify({ ...placements[slot], slot }),
    )
    startWatching()
    closingSince = 0
    previousSize = windows.size
    placements.count = previousSize
    save(placementsFile, placements)
  } catch (e) {
    if (win) {
      win.service?.close()
      windows.delete(win.slot)
      byLabel.delete(win.label)
    }
    fail(e)
  } finally {
    opening = false
    status()
    if (requested && !exiting) {
      requested = false
      void open("new")
    }
  }
}
function onCommand(raw) {
  const { event, window: label, id, body, code } = JSON.parse(raw)
  const win = byLabel.get(label)
  if (event === "started") {
    status()
    if (process.argv[4] !== "background") void launch(process.argv[4] === "new")
  }
  if (event === "open" || event === "new") void launch(event === "new")
  if (event === "focus" && win) focused = label
  if (event === "ready" && win) {
    win.ready = true
    if (generation) native.deliver(win.label, JSON.stringify({ event: "sources", generation }))
    status()
  }
  if (event === "request" && win)
    void win.service
      .request(body)
      .then((reply) => {
        native.respond(label, id, reply)
        if (["team_create", "team_appoint"].includes(JSON.parse(body).action?.kind)) status()
      })
      .catch(fail)
  if (event === "placement" && win) {
    placements[win.slot] = body
    try {
      save(placementsFile, placements)
    } catch (e) {
      fail(e)
    }
  }
  if (event === "closed" && win) {
    if (Date.now() - closingSince > 60000) previousSize = windows.size
    closingSince = Date.now()
    placements.count = previousSize
    try {
      save(placementsFile, placements)
    } catch (e) {
      fail(e)
    }
    win.dispose?.()
    win.service.close()
    windows.delete(win.slot)
    hub.close(win)
    byLabel.delete(label)
    if (!windows.size) {
      team.idle()
      monitor?.close()
      monitor = undefined
    }
    status()
  }
  if (event === "exit") {
    if (windows.size || opening || team.working) {
      if (!probe) native.notice("仍有打开的窗口或进行中的任务，请处理后再退出。")
      return
    }
    exiting = true
    status()
    team.close()
    native.quitHost()
  }
  if (event === "stopped") process.exit(code)
}
native.startHost(
  process.argv[3],
  join(import.meta.dirname, "ResearchWorkbench.exe"),
  probe,
  onCommand,
)
