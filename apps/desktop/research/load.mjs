// The installed research application owns the two file formats. Import its
// read-only adapters, never an executable, launch script, or program listed in the catalog.
import { existsSync, readFileSync, realpathSync, lstatSync } from "node:fs"
import { createRequire } from "node:module"
import { join, resolve } from "node:path"
import { createHash } from "node:crypto"
import { libraryIndex } from "./library.mjs"

export const desktop = resolve(import.meta.dirname, "..")
export const work = resolve(desktop, "../../.local/research-desktop")
export const home = resolve(process.env.RESEARCH_HOME || "workspace/01_research")
const workspace = resolve(home, "..")
export const libraryRoot = join(workspace, "02_library")
export const assetRoot = join(workspace, "03_assets")
export const toolsRoot = join(workspace, "04_tools", "科研")
export const experimentRoot = resolve(workspace, "../experiments")
const support = join(toolsRoot, "联验", "工作台")
const hash = (b) => createHash("sha256").update(b).digest("hex")
const canonical = (p) => realpathSync.native(p) === p && !lstatSync(p).isSymbolicLink()
const json = (bytes) => JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""))

function requireState(ok, message) {
  if (!ok) throw Error(message)
}
export function checkRoot(state) {
  requireState(
    [1, 2].includes(state.schema) &&
      state.mode === "active" &&
      resolve(state.root) === home &&
      state.studies === "研究/读取指南.md" &&
      (resolve(home, state.assets || "") === join(assetRoot, "目录", "读取指南.md") ||
        (state.assets === "目录/读取指南.md" &&
          (state.assetsRoot === undefined || resolve(state.assetsRoot) === assetRoot))),
    "科研根未接管、已暂停或指南位置已变，请核对写入状态。",
  )
}
export function checkReceipt(receipt, counts) {
  requireState(
    receipt.schemaVersion === 1 &&
      receipt.research === counts.research &&
      receipt.assets === counts.assets &&
      receipt.studyEdition === counts.studyEdition &&
      receipt.assetEdition === counts.assetEdition,
    "本版阅读凭据与正文或资产版本不同。",
  )
  for (const [number, key] of Object.entries({
    pages: "pages",
    events: "events",
    continues: "edges",
    across: "cross",
    assets: "items",
    nodes: "nodes",
    references: "citations",
    packages: "packages",
  }))
    requireState(receipt.counts[number] === counts[key], "阅读凭据计数不符 " + number)
}
function boundary() {
  requireState(
    [home, assetRoot, toolsRoot, libraryRoot, support].every(canonical),
    "科研根或接入位置不能是链接",
  )
  const read = (f) => readFileSync(join(assetRoot, f))
  const pending = join(assetRoot, "验收/临时运行/视图刷新/提交记录.json")
  requireState(!existsSync(pending), "资料正在写入，等待更新完成。")
  const state = readFileSync(join(home, "写入状态.json"))
  checkRoot(json(state))
  const bytes = read("验收/本版阅读凭据.json"),
    receipt = json(bytes)
  let papers
  for (const path of ["目录/asset-tree.json", "目录/research-links.json", "目录/文献用途.json"]) {
    const content = read(path)
    requireState(receipt.outputs[path] === hash(content), "发布记录不一致 " + path)
    if (path === "目录/文献用途.json") papers = content
  }
  return { state, bytes, receipt, papers }
}

export function buildOptions(preview = false) {
  const adapters = preview ? join(desktop, "research/adapters") : support
  for (const name of ["load.mjs", "enrich.mjs", "reading.jsx", "joint.css"]) {
    requireState(canonical(join(adapters, name)), "工作台适配文件位置已变 " + name)
  }
  return {
    absWorkingDir: desktop,
    bundle: true,
    write: false,
    nodePaths: [join(desktop, "node_modules")],
    alias: { installed: adapters.replaceAll("\\", "/") },
  }
}
export async function modules(preview = false) {
  const { build } = await import("esbuild")
  const { outputFiles } = await build({
    ...buildOptions(preview),
    platform: "node",
    format: "cjs",
    entryPoints: ["research/readers.mjs"],
  })
  const mod = { exports: {} }
  new Function("module", "require", outputFiles[0].text)(mod, createRequire(import.meta.url))
  return mod.exports
}
export async function snapshot(runtime, libraryStorage, live = false) {
  const before = boundary(),
    lib = runtime ?? (await modules())
  const data = lib.intake(home)
  const current = await lib.prepare(lib, data, !live)
  // File edits are visible before their derived links are republished.
  // Retain the producer's stamps, and never certify a stale link as current.
  if (!live || !current.payload.alerts?.length) checkReceipt(before.receipt, current.counts)
  else {
    requireState(
      before.receipt.research === current.counts.research &&
        before.receipt.assets === current.counts.assets &&
        before.receipt.studyEdition === current.counts.studyEdition &&
        before.receipt.assetEdition === current.counts.assetEdition,
      "科研目录与已发布凭据不匹配",
    )
    current.payload.pendingSources = current.payload.alerts.length
  }
  const papers = json(before.papers)
  requireState(
    papers.schema === 1 &&
      papers.studyDataset === before.receipt.research &&
      papers.studyEdition === current.counts.studyEdition,
    "文献用途与研究版本不一致",
  )
  current.payload.papers = libraryIndex(libraryRoot, papers, libraryStorage)
  current.payload.locations = { assets: assetRoot, library: libraryRoot }
  current.payload.researchRelease = hash(current.payload.editionId + "|" + hash(before.bytes))
  current.payload.editionId = hash(
    current.payload.researchRelease + "|" + current.payload.papers.library.version,
  )
  const after = boundary()
  requireState(
    before.state.equals(after.state) && before.bytes.equals(after.bytes),
    "核对期间资料有变化，正在重新读取。",
  )
  requireState(
    current.payload.sources.root === home.replaceAll("\\", "/") + "/研究",
    "正文位置不匹配",
  )
  return current
}
