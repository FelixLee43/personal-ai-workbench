// Public document lookups only. A model receives a page or a few matches
// when it asks, never every file or annotation when a turn starts.
import { pdfTask } from "./pdf/Document.jsx"
const words = (value) => value.normalize("NFKC").toLowerCase().trim()
const response = (title, data) => ({ title, payload: JSON.stringify(data) })
export function paperLookup(index, request) {
  if (!index?.library) return
  const { items, notes } = index.library
  const card = (i) => ({
    id: i.id,
    title: i.title,
    creators: i.creators.slice(0, 5),
    year: i.year,
    publication: i.publication,
    doi: i.doi,
    versions: i.files.map((k) => ({ id: k, pages: index.pdfs[k].pages })),
  })
  return async ({ action, key, offset = 0 }) => {
    const name = key.replace(/^(?:文献[：:]|paper:)/i, "").trim()
    if (action === "find") {
      const tokens = words(name).split(/\s+/)
      const list = items.filter((i) => {
        const terms = words(
          [
            i.title,
            i.translatedTitle,
            i.id,
            i.doi,
            i.issn,
            i.publication,
            i.year,
            ...i.creators,
            ...i.tags,
            ...i.files,
            ...(index.articles[i.id] ?? []).flatMap((a) => [
              a.literatureId,
              a.paperTitle,
              a.purpose,
            ]),
          ].join(" "),
        )
        return tokens.every((t) => terms.includes(t))
      })
      return response("检索文献", {
        count: list.length,
        items: list.slice(offset, offset + 10).map(card),
        next: offset + 10 < list.length ? offset + 10 : null,
      })
    }
    const match = /^([A-Za-z0-9_-]+)(?:@(\d+))?$/.exec(name)
    if (!match) throw Error("按题录标识或版本标识@页序查阅")
    const id = Object.hasOwn(index.aliases, match[1]) ? index.aliases[match[1]] : match[1]
    const file = Object.hasOwn(index.pdfs, id) ? index.pdfs[id] : null
    const item = items.find((i) => i.id === (file?.parent ?? id))
    if (!item) throw Error("没有此题录或版本")
    const page = Number(match[2])
    if (!match[2]) {
      const context = [
        item.abstract,
        ...notes.filter((n) => n.itemId === item.id).map((n) => n.text),
      ]
        .filter(Boolean)
        .join("\n")
      return response(item.title, {
        ...card(item),
        abstractAndNotes: context.slice(offset, offset + 5000),
        next: offset + 5000 < context.length ? offset + 5000 : null,
      })
    }
    if (!file || !Number.isSafeInteger(page) || page < 1 || page > file.pages)
      throw Error("需指明真实版本及 PDF 页序")
    const task = pdfTask(file, await request({ kind: "library_pdf", key: file.id }))
    try {
      const pdf = await task.promise
      if (pdf.numPages !== file.pages) throw Error("文献页数与版本不符")
      const p = await pdf.getPage(page)
      const tokens = await p.getTextContent()
      const body = tokens.items
        .map((t) => t.str + (t.hasEOL ? "\n" : " "))
        .join("")
        .trim()
      const annotations = (
        await request({ kind: "library_annotations", key: file.id })
      ).items.filter((a) => a.page === page || a.segments?.some((s) => s.page === page))
      return response(item.title + " · 第 " + page + " 页", {
        id: item.id,
        version: file.id,
        page,
        pages: pdf.numPages,
        title: item.title,
        text: body.slice(offset, offset + 5000),
        next: offset + 5000 < body.length ? offset + 5000 : null,
        note: body ? undefined : "此页没有可提取的文本层，需要查看原图",
        annotations: annotations
          .slice(0, 20)
          .map((a) => ({
            text: a.text?.slice(0, 180),
            comment: a.comment?.slice(0, 200),
            pageLabel: a.pageLabel,
          })),
      })
    } finally {
      await task.destroy()
    }
  }
}
