import { build } from "esbuild"
import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { randomUUID } from "node:crypto"
import {
  copyFileSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  realpathSync,
} from "node:fs"
import { rm } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import { basename, dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { desktop, work, snapshot, buildOptions } from "./load.mjs"
import { windowSession } from "./window.mjs"
import { Team, readTeam } from "./team.mjs"
import { pdfResources } from "./pdf/resources.mjs"
const ui = join(work, "ui")
export const executable = join(desktop, "src-tauri/target/debug/examples/research_window.exe")

export async function bundle(sample) {
  const { outputFiles } = await build({
    ...buildOptions(!!sample),
    entryPoints: ["research/app.jsx"],
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    outfile: join(ui, "workbench.js"),
    loader: { ".woff": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
    minify: true,
    define: {
      "process.env.NODE_ENV": '"production"',
      __WORKBENCH_SAMPLE__: JSON.stringify(sample ?? null),
    },
  })
  return new Map([
    ["index.html", readFileSync(join(import.meta.dirname, "index.html"))],
    ...pdfResources(),
    ...outputFiles.map((f) => [basename(f.path), Buffer.from(f.contents)]),
  ])
}

export function ensureWindow(files, host = false) {
  mkdirSync(ui, { recursive: true })
  if (realpathSync.native(ui) !== ui) throw Error("桌面构建目录不能为联接")
  for (const [name, bytes] of files) {
    const file = join(ui, name)
    if (!existsSync(file) || !bytes.equals(readFileSync(file))) writeFileSync(file, bytes)
  }
  // Only compile this example. No changes to the existing desktop binary, dist or host.
  const stamp = createHash("sha256")
  for (const [name, bytes] of files) stamp.update(name).update(bytes)
  const cargo = spawnSync(
    "cargo",
    [
      "rustc",
      "--locked",
      "--offline",
      "--quiet",
      "--manifest-path",
      ...(host
        ? ["src-tauri/workbench-host/Cargo.toml", "--target-dir", "src-tauri/target"]
        : ["src-tauri/Cargo.toml", "--example", "research_window"]),
      "--",
      "--cfg",
      "ui_" + stamp.digest("hex").slice(0, 24),
    ],
    { cwd: desktop, stdio: "inherit", windowsHide: true },
  )
  if (cargo.status !== 0) throw cargo.error ?? Error("构建独立窗口失败")
}

async function run(payload, profile, check, project = false) {
  const dir = project && !check ? join(process.env.LOCALAPPDATA, "ResearchWorkbench") : null
  const team = dir ? new Team(readTeam(dir), undefined, undefined, dir) : null
  const image = join(work, "window-" + randomUUID() + ".exe")
  copyFileSync(executable, image, constants.COPYFILE_EXCL)
  try {
    await windowSession({ payload, profile, check, project, image, team })
  } finally {
    team?.close()
    await rm(image, { force: true }).catch(() => console.warn("临时程序仍被占用", image))
  }
}

async function main() {
  if (process.argv.slice(2).some((s) => s !== "--check" && s !== "--project"))
    throw Error("仅支持 --check 或 --project")
  const project = process.argv.includes("--project")
  const check = process.argv.includes("--check")
  if (project && !check && process.env.LOCALAPPDATA) {
    const installed = join(process.env.LOCALAPPDATA, "Programs", "ResearchWorkbench")
    const app = join(installed, "ResearchWorkbench.exe")
    if (existsSync(app) && existsSync(join(installed, "workbench-install.ini"))) {
      const child = spawn(app, [], {
        detached: true,
        windowsHide: true,
        stdio: "ignore",
        cwd: installed,
      })
      await new Promise((ready, fail) => {
        child.once("spawn", ready)
        child.once("error", fail)
      })
      child.unref()
      return
    }
  }
  const files = await bundle()
  ensureWindow(files)
  const { payload, counts } = await snapshot()
  console.log(
    "已核对现行研究资料",
    counts.pages,
    "页，",
    counts.items,
    "项资产，",
    counts.packages,
    "个工作包。",
  )
  if (!check) {
    const profile = join(work, project ? "project-window" : "window")
    mkdirSync(profile, { recursive: true })
    if (realpathSync.native(profile) !== profile) throw Error("试用目录不可用")
    await run(payload, profile, null, project)
    return
  }
  const dir = mkdtempSync(join(work, "verify-"))
  try {
    for (const step of ["seed", "restore"]) {
      await run(payload, dir, step, project)
      await delay(950)
    }
  } finally {
    if (
      realpathSync.native(dir) === dir &&
      dirname(dir) === work &&
      /^verify-[a-zA-Z0-9]+$/.test(basename(dir))
    ) {
      await delay(1100)
      await rm(dir, { recursive: true, maxRetries: 5, retryDelay: 350 }).catch(() =>
        console.warn("临时检查目录仍被占用", dir),
      )
    }
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
