// Build-time only. Local PDF.js dependencies stay flat beside workbench.js so
// both the Tauri bundle and the offline browser tests can serve them by name.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { createRequire } from "node:module"

export function pdfResources() {
  const dist = createRequire(import.meta.url).resolve("pdfjs-dist/package.json")
  const file = (...parts) => join(dist, "..", ...parts)
  const files = new Map([["pdf.worker.js", readFileSync(file("build", "pdf.worker.min.mjs"))]])
  const notices = [readFileSync(file("LICENSE"), "utf8")]
  for (const dir of ["cmaps", "standard_fonts", "iccs", "wasm"]) {
    for (const name of readdirSync(file(dir))) {
      if (name.startsWith("LICENSE")) {
        notices.push(dir + "/" + name + "\n" + readFileSync(file(dir, name), "utf8"))
      } else if (dir !== "wasm" || name.endsWith("_nowasm_fallback.js")) {
        if (files.has(name)) throw Error("PDF 资源重名 " + name)
        files.set(name, readFileSync(file(dir, name)))
      }
    }
  }
  files.set("PDF-JS-NOTICES.txt", Buffer.from(notices.join("\n\n")))
  return files
}
