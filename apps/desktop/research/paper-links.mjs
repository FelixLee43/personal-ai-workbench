import { pdfTask } from "./pdf/Document.jsx"

const filePath = (path) =>
  path
    .replace(/^file:\/\/\//i, "")
    .replace(/^\/(?=[a-zA-Z]:)/, "")
    .replaceAll("\\", "/")
    .toLowerCase()
export function paperLinks(index, request) {
  const { pdfs, aliases = {}, library } = index
  function resolve(key) {
    return Object.hasOwn(aliases, key) ? aliases[key] : key
  }
  const byItem = (id) => library.items.find((i) => i.id === resolve(id))
  function label(id) {
    const file = pdfs[resolve(id)]
    const item = byItem(file?.itemId ?? id)
    if (!item) return
    const author = item.creators?.[0]?.split(",")[0].split(" ").at(-1)
    const code = index.articles[item.id]?.[0]?.literatureId
    return (
      [code, author, item.year].filter(Boolean).join(" · ") || item.translatedTitle || item.title
    )
  }
  function lookup(raw) {
    let s
    try {
      s = decodeURIComponent(raw)
    } catch {
      return
    }
    const [path, hash = ""] = s.split("#")
    const p = new URLSearchParams(hash)
    const file = Object.values(pdfs).find((f) => f.source && filePath(f.source) === filePath(path))
    if (file) {
      const n = Number(p.get("page") ?? 1)
      return n > 0 && n <= file.pages && Number.isSafeInteger(n) ? file.id + "@" + n : undefined
    }
    if (!/(?:^|[/\\])文献用途\.html$/i.test(path) || !p.has("paper")) return
    const id = resolve(p.get("paper"))
    const item = byItem(id)
    if (!item) return
    const f = pdfs[resolve(p.get("file") || p.get("pdf") || item.files[0])]
    if (!f || f.itemId !== id) return id
    const page = Number(p.get("page") || 1)
    return page >= 1 && page <= f.pages && Number.isSafeInteger(page) ? f.id + "@" + page : id
  }
  async function preview(text) {
    const raw = text.match(/框选区域 · PDF 原坐标 (\[[\d., -]+\])/)
    const path = text.match(
      /(?:^|\n)([a-zA-Z]:[\\/][^\n]+\.pdf#page=\d+)\s*\n版本 ([a-zA-Z0-9_-]+)\s*$/,
    )
    if (!raw || !path) return
    const [id, n] = lookup(path[1])?.split("@") ?? []
    const file = pdfs[id]
    if (!file || id !== path[2]) return
    const rect = JSON.parse(raw[1])
    if (rect.length !== 4 || !rect.every(Number.isFinite)) return
    const task = pdfTask(file, await request({ kind: "library_pdf", key: id }))
    try {
      const page = await (await task.promise).getPage(Number(n))
      const vp = page.getViewport({ scale: 1 })
      const [x1, y1] = vp.convertToViewportPoint(rect[0], rect[1])
      const [x2, y2] = vp.convertToViewportPoint(rect[2], rect[3])
      const width = Math.abs(x2 - x1),
        height = Math.abs(y2 - y1)
      if (
        !width ||
        !height ||
        Math.max(x1, x2) > vp.width + 1 ||
        Math.max(y1, y2) > vp.height + 1 ||
        Math.min(x1, x2, y1, y2) < -1
      )
        return
      const scale = Math.min(3, 1400 / Math.max(width, height))
      const canvas = document.createElement("canvas")
      canvas.width = Math.ceil(width * scale)
      canvas.height = Math.ceil(height * scale)
      await page.render({
        canvas,
        viewport: page.getViewport({ scale }),
        transform: [1, 0, 0, 1, -Math.min(x1, x2) * scale, -Math.min(y1, y2) * scale],
      }).promise
      return canvas.toDataURL("image/jpeg", 0.88)
    } finally {
      await task.destroy()
    }
  }
  return { title: label, lookup, preview }
}
export function nativeCitations(text, question = "") {
  if (!text.includes(":codex-file-")) return text
  return text.replace(
    /`{3}[\s\S]*?`{3}|:codex-file-citation\s*\{([^}\n]*)\}|:codex-file-citation\s*\{[^}\n]*$/g,
    (token, attrs) => {
      if (token.startsWith("`")) return token
      if (attrs === undefined) return "〔引用载入中〕"
      const raw = attrs.match(/(?:^|\s)path\s*=\s*"([^"]+)"/)?.[1]
      if (!raw) return "〔文件出处〕"
      let ref = raw.replaceAll("\\", "/").replace(/\/{2,}/g, "/")
      if (/^file:\//i.test(ref)) ref = ref.slice(6)
      const key = window.researchDesk?.lookup?.(ref)?.split("@")[0]
      const pages = new Set()
      if (key && !ref.includes("#")) {
        for (const m of question.matchAll(
          /(?:^|\n)([a-zA-Z]:[^\n]+\.pdf)#page=(\d+)\s*\n版本\s+([\w-]+)/gim,
        )) {
          if (m[3] === key && filePath(m[1]) === filePath(ref)) pages.add(m[2])
        }
        if (pages.size === 1) ref += "#page=" + [...pages][0]
      }
      const page = ref.match(/#page=(\d+)/)?.[1]
      const title =
        ((key && window.researchDesk.title(key)) || ref.split("/").at(-1).split("#")[0]) +
        (page ? " · " + (pages.size === 1 ? "所附第 " : "第 ") + page + " 页" : "")
      return (
        "[" +
        title.replace(/[\[\]]/g, "") +
        " ↗](<" +
        ref.replace(/[<> ]/g, encodeURIComponent) +
        ">)"
      )
    },
  )
}
