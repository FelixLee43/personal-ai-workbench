import { build } from "esbuild"
import { spawnSync } from "node:child_process"
import { join, resolve } from "node:path"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync, copyFileSync, mkdirSync } from "node:fs"
import { work, desktop, buildOptions } from "./load.mjs"
import { bundle, ensureWindow } from "./launch.mjs"
const here = import.meta.dirname,
  stage = join(work, "package")
const file = (n) => join(stage, n)
const local = (n) => join(here, "windows", n)
function run(exe, args) {
  const r = spawnSync(exe, args, { stdio: "inherit", cwd: stage, windowsHide: true })
  if (r.error || r.status !== 0) throw r.error ?? Error(exe + " failed " + r.status)
}
if (process.platform !== "win32" || process.arch !== "x64")
  throw Error("仅打包当前用户的 Windows x64 试点")
const license = join(work, "node-" + process.version + "-LICENSE.txt")
if (
  !existsSync(license) ||
  !readFileSync(license, "utf8").includes("Copyright Node.js contributors")
)
  throw Error("请提供与本机 Node 匹配的原版许可证 " + license)
mkdirSync(stage, { recursive: true })
const files = await bundle()
ensureWindow(files, true)
copyFileSync(
  join(desktop, "src-tauri", "target", "debug", "research_host.dll"),
  file("research.node"),
)
copyFileSync(
  join(desktop, "src-tauri", "workbench-host", "icons", "workbench.ico"),
  file("icon.ico"),
)
copyFileSync(process.execPath, file("WorkbenchHost.exe"))
copyFileSync(license, file("Node-LICENSE.txt"))
for (const [name, output] of [
  ["usage.txt", "使用说明.txt"],
  ["setup.nsi", "installer.nsi"],
])
  writeFileSync(
    file(output),
    "\uFEFF" + readFileSync(local(name), "utf8").replace(/\r?\n/g, "\r\n"),
  )
const result = await build({
  ...buildOptions(),
  platform: "node",
  format: "esm",
  target: "node24",
  entryPoints: ["research/resident.mjs"],
  outfile: file("resident.mjs"),
  external: ["esbuild"],
  metafile: true,
  legalComments: "inline",
  banner: {
    js: 'import { createRequire as makeRequire } from "node:module";const require=makeRequire(import.meta.url);',
  },
})
const worker = result.outputFiles[0].text
if (
  /(pilot-team\.json.+[0-9a-f]{8}-[0-9a-f]{4}|[a-zA-Z]:\/[^\s"]*\/01_research\/研究\/专业研究|asset-reconstruction-review)/.test(
    worker,
  )
)
  throw Error("打包内容包含不应发布的研究数据")
writeFileSync(file("resident.mjs"), worker)
const modules = new Set()
for (const key of Object.keys(result.metafile.inputs)) {
  const path = key.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)
  if (path) modules.add(path[1])
}
const licenses = [files.get("PDF-JS-NOTICES.txt").toString("utf8")]
// Include installed frontend notices too. No workspace data or user identities enter the installer.
const { readdirSync } = await import("node:fs")
const npm = join(desktop, "node_modules")
for (const name of readdirSync(npm)) {
  if (name.startsWith(".")) continue
  if (name.startsWith("@"))
    for (const x of readdirSync(join(npm, name))) modules.add(name + "/" + x)
  else modules.add(name)
}
for (const name of [...modules].sort()) {
  const dir = join(npm, name)
  if (!existsSync(join(dir, "package.json"))) continue
  const licenseName = readdirSync(dir).find((n) => /^(licen[cs]e|copying)(\.md|\.txt)?$/i.test(n))
  if (licenseName) licenses.push(name + "\n" + readFileSync(join(dir, licenseName), "utf8"))
}
writeFileSync(file("ThirdParty.txt"), licenses.join("\n\n"))
const csc = join(process.env.WINDIR, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe")
run(csc, [
  "/nologo",
  "/codepage:65001",
  "/target:winexe",
  "/optimize+",
  "/platform:x64",
  "/r:System.dll",
  "/r:System.Drawing.dll",
  "/r:System.Windows.Forms.dll",
  "/win32icon:icon.ico",
  "/out:ResearchWorkbench.exe",
  local("Tray.cs"),
])
if (process.argv.includes("--stage-only")) process.exit(0)
run(process.env.MAKENSIS ?? join(process.env.LOCALAPPDATA, "tauri", "NSIS", "makensis.exe"), [
  "/V2",
  "installer.nsi",
])
const setup = file("ResearchWorkbench-Setup.exe")
console.log("Built", setup, createHash("sha256").update(readFileSync(setup)).digest("hex"))
