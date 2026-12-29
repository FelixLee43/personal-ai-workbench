import { createServer } from "node:http"
import { mkdirSync, writeFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { join, extname } from "node:path"
import { desktop, modules } from "./load.mjs"
import { useLocalProxy } from "./local-codex.mjs"
import { localService, respond } from "./local-service.mjs"
import { bundle } from "./launch.mjs"

const lib = await modules(true)
const { payload, counts } = await lib.prepare(lib, lib.intake(join(import.meta.dirname, "sample")))
const buildOnly = process.argv.includes("--build")
const files = await bundle(buildOnly ? payload : { local: true })
console.log(
  "已核对试读资料",
  counts.pages,
  "篇，",
  counts.events,
  "个事件，",
  counts.items,
  "项资产",
)
if (buildOnly) {
  const dir = join(desktop, "dist")
  mkdirSync(dir, { recursive: true })
  for (const [name, bytes] of files) writeFileSync(join(dir, name), bytes)
} else {
  useLocalProxy()
  const root = join(
    desktop,
    "../../.local",
    process.argv.includes("--test") ? "test-" + randomUUID() : "personal",
  )
  const handle = await localService(root, lib)
  const types = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".txt": "text/plain",
  }
  const server = createServer((req, res) => {
    if (req.headers.host !== "127.0.0.1:" + server.address().port) return res.writeHead(403).end()
    if (req.url === "/api") return void respond(req, res, handle)
    if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405).end()
    const name = req.url === "/" ? "index.html" : req.url.slice(1)
    if (name === "favicon.ico") return res.writeHead(204).end()
    const bytes = files.get(name)
    if (!bytes) return res.writeHead(404).end()
    res.writeHead(200, {
      "Content-Type": types[extname(name)]
        ? types[extname(name)] + "; charset=utf-8"
        : "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'",
    })
    res.end(bytes)
  })
  server.listen(Number(process.env.PORT ?? 5173), "127.0.0.1", () =>
    console.log("个人工作台 http://127.0.0.1:" + server.address().port),
  )
}
