import { randomUUID } from "node:crypto"
import { mkdirSync, existsSync, writeFileSync, readdirSync, readFileSync, lstatSync } from "node:fs"
import { join } from "node:path"
import { Library, libraryIndex } from "./library.mjs"
import { referenceTool } from "./reference-tools.mjs"
import { codexChat } from "./local-codex.mjs"

const forms = ["项目", "研究项目", "课题", "方向", "研究问题", "计划", "学习", "生活"]
function field(value, max, required = false) {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (required && !value.trim()) ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]|<!--|-->/.test(value)
  )
    throw Error("请核对项目字段长度和特殊字符")
  return value.trim()
}
function projectDocument(a, id, parents) {
  const title = field(a.title, 100, true)
  const owner = field(a.owner ?? "", 60)
  const summary = field(a.summary ?? "", 4000)
  const parent = a.parent || null
  if (
    /[\r\n]/.test(title + owner) ||
    !forms.includes(a.form) ||
    (parent && !parents.includes(parent))
  )
    throw Error("项目类型或上级无效")
  const declaration = { id, form: a.form, parent, ...(owner ? { owner } : {}) }
  // Encode literal Markdown punctuation in the title. The description can use Markdown.
  const heading = title.replace(/[\\\x60*_[\]<>#]/g, "\\$&")
  return (
    "# " +
    heading +
    "\n\n" +
    (summary || "暂无项目说明。") +
    "\n\n<!-- study " +
    JSON.stringify(declaration) +
    " -->\n"
  )
}
export async function localService(root, lib) {
  const projects = join(root, "项目"),
    libraryRoot = join(root, "资产", "文献库")
  const directory = join(libraryRoot, "目录"),
    master = join(directory, "library.json")
  for (const dir of [root, projects, join(root, "资产"), libraryRoot, directory]) {
    mkdirSync(dir, { recursive: true })
    if (!lstatSync(dir).isDirectory()) throw Error("资料目录不能是链接")
  }
  if (!existsSync(master))
    writeFileSync(master, JSON.stringify({ schema: 1, items: [], files: [], collections: [] }), {
      flag: "wx",
    })
  const library = new Library(
    libraryIndex(libraryRoot, { articles: {}, pdfs: {}, topics: {} }),
    libraryRoot,
  )
  const codex = codexChat(join(root, "对话"))
  async function read(extra) {
    const input = lib.intake(join(import.meta.dirname, "sample"))
    const localIds = []
    for (const file of readdirSync(projects, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (!file.isFile() || !/^p-[a-f0-9]{32}\.md$/.test(file.name)) continue
      const text = readFileSync(join(projects, file.name), "utf8")
      const path = "项目/" + file.name
      const id = file.name.slice(0, -3)
      if (lib.parsePage({ text, path }).value?.study?.id !== id)
        throw Error("项目文件标识不一致 " + file.name)
      localIds.push(id)
      input.sources.documents.push({ path, text })
    }
    if (extra) {
      const text = projectDocument(extra, extra.id, localIds)
      input.sources.documents.push({ path: "项目/" + extra.id + ".md", text })
      localIds.push(extra.id)
    }
    const { payload } = await lib.prepare(lib, input)
    if (extra) {
      const { text } = input.sources.documents.at(-1)
      writeFileSync(join(projects, extra.id + ".md"), text, { flag: "wx", flush: true })
    }
    return {
      ...payload,
      locations: {
        assets: "项目 · .local/personal/项目",
        library: "文献 · .local/personal/资产/文献库",
      },
      localIds,
      forms,
      papers: { ...library.index, library: library.initial() },
    }
  }
  let writing = false
  return async function handle(a, signal) {
    if (!a || typeof a.kind !== "string") throw Error("请求无效")
    if (a.kind === "local_open") return read()
    if (a.kind === "project_create") {
      if (writing) throw Error("另一项目正在保存，请稍后重试")
      writing = true
      try {
        const id = "p-" + randomUUID().replaceAll("-", "")
        return { id, data: await read({ ...a, id }) }
      } finally {
        writing = false
      }
    }
    if (a.kind === "codex_send") return codex(a.input, signal)
    if (a.kind === "desk_reference") return referenceTool(a)
    if (a.kind === "library_pdf") return library.pdf(a.key, (bytes) => ({ bytes }))
    if (a.kind === "library_import_begin") {
      if (a.size > 256 * 1024 * 1024) throw Error("当前单个 PDF 最大 256 MiB")
      if (library.upload && Date.now() - library.upload.started < 120000)
        throw Error("正在导入另一份原文，请稍后重试")
      const response = library.importPart(a)
      library.upload.started = Date.now()
      const ticket = library.upload.ticket
      setTimeout(() => {
        if (library.upload?.ticket === ticket) library.upload = null
      }, 120000).unref()
      return response
    }
    if (a.kind.startsWith("library_")) return library.handle(a)
    throw Error("未支持的请求")
  }
}

// Only the loopback UI may use the local service. No generic file or shell endpoints.
export async function respond(req, res, handle) {
  const origin = "http://" + req.headers.host
  if (
    req.method !== "POST" ||
    req.headers.origin !== origin ||
    req.headers["content-type"] !== "application/json" ||
    req.headers["x-workbench"] !== "local"
  ) {
    res.writeHead(403).end()
    return
  }
  const abort = new AbortController()
  res.on("close", () => abort.abort())
  function send(data, status) {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    })
    res.end(JSON.stringify(data))
  }
  try {
    const parts = []
    let size = 0
    for await (const chunk of req) {
      if ((size += chunk.length) > 3 * 1024 * 1024) throw Error("请求过大")
      parts.push(chunk)
    }
    const action = JSON.parse(Buffer.concat(parts).toString("utf8"))
    const value = await handle(action, abort.signal)
    if (action.kind === "library_pdf") {
      res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Length": value.bytes.length,
        "Cache-Control": "no-store",
        "X-Content-SHA256": value.sha256,
        "X-Content-Type-Options": "nosniff",
      })
      res.end(value.bytes)
      return
    }
    send({ value }, 200)
  } catch (error) {
    if (!res.destroyed)
      send(
        { error: error.code ? "本地操作失败 " + error.code : String(error.message).slice(0, 260) },
        400,
      )
  }
}
