// Explicit requests only. Fixed endpoints, no local paths, cookies, library
// dumps or conversation text. Each service receives only its own lookup key.
const urlPart = encodeURIComponent
const doiOf = (s) =>
  String(s ?? "")
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .toLowerCase()
const valid = (d) => /^10\.\d{4,9}\/[^\s?#]{1,320}$/i.test(d)
async function get(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(17500),
    redirect: "error",
    headers: {
      accept: "application/json",
      "user-agent": "ResearchWorkbench/0.8 (interactive bibliographic lookup)",
    },
  })
  if (!res.ok) throw Error(res.status === 429 ? "服务繁忙，请稍后再试" : "服务返回 " + res.status)
  return res.json()
}
export async function translate(text, read = get) {
  if (typeof text !== "string" || !text.trim()) throw Error("请先划选文字")
  const chars = Array.from(text.trim())
  if (chars.length > 16000) throw Error("请分段翻译，每次不超过 16000 个字符")
  const result = []
  while (chars.length) {
    let n = Math.min(chars.length, 1100)
    if (n < chars.length)
      for (let j = n - 1; j > 660; j--)
        if (/[.!?。！？\n]/.test(chars[j])) {
          n = j + 1
          break
        }
    const q = chars.splice(0, n).join("")
    const raw = await read(
      "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=" +
        urlPart(q),
    )
    const part = raw?.[0]?.map((s) => s?.[0] || "").join("")
    if (!part?.trim()) throw Error("翻译服务未返回译文")
    result.push(part)
  }
  return { source: "Google 翻译", text: result.join("\n") }
}
function entry(title, doi, year) {
  return { title: String(title || doi || "").slice(0, 520), doi: doiOf(doi), year: year || "" }
}
export async function referenceTool({ op, text, doi, issn, offset = 0 }, read = get) {
  try {
    if (op === "translate") return await translate(text, read)
    const id = doiOf(doi)
    const work = async () => {
      if (!valid(id)) throw Error("请先在题录补充 DOI")
      return (await read("https://api.crossref.org/works/" + urlPart(id).replaceAll("%2F", "/")))
        .message
    }
    if (op === "journal") {
      let meta
      const serial =
        String(issn || "").match(/\b\d{4}-?\d{3}[0-9X]\b/i)?.[0] || (meta = await work()).ISSN?.[0]
      if (!serial) throw Error("没有找到 ISSN，请核对题录")
      const name = serial.replace("-", "").toUpperCase()
      let j
      try {
        j = (
          await read("https://api.crossref.org/journals/" + name.slice(0, 4) + "-" + name.slice(4))
        ).message
      } catch (e) {
        if (!valid(id)) throw e
        meta ??= await work()
        if (!meta.ISSN?.some((s) => s.replace("-", "").toUpperCase() === name))
          throw Error("题录的 ISSN 与 DOI 登记不同，请核对")
        return {
          source: "Crossref · DOI 登记",
          text: [meta["container-title"]?.[0], meta.publisher, meta.ISSN.join(" / ")]
            .filter(Boolean)
            .join("\n"),
        }
      }
      return {
        source: "Crossref",
        text: [
          j.title,
          j.publisher,
          (j.ISSN || []).join(" / "),
          ...(j["issn-type"] || []).map((t) => t.type + " · " + t.value),
        ]
          .filter(Boolean)
          .join("\n"),
      }
    }
    if (!["references", "citations"].includes(op) || !valid(id)) throw Error("请先在题录补充 DOI")
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error("分页位置有误")
    const field = op === "references" ? "citedPaper" : "citingPaper"
    try {
      const val = await read(
        "https://api.semanticscholar.org/graph/v1/paper/DOI:" +
          urlPart(id).replaceAll("%2F", "/") +
          "/" +
          op +
          "?fields=title,year,externalIds&limit=25&offset=" +
          offset,
      )
      const items = val.data
        .map((r) => r[field])
        .filter(Boolean)
        .map((p) => entry(p.title, p.externalIds?.DOI, p.year))
        .filter((e) => e.title)
      if (!items.length && offset === 0) throw Error("未找到题录")
      return { source: "Semantic Scholar", items, next: val.next ?? null }
    } catch (e) {
      if (offset) throw e
      if (op === "references") {
        const w = await work()
        return {
          source: "Crossref",
          items: (w.reference ?? [])
            .map((p) =>
              entry(
                p["article-title"] ||
                  p.unstructured ||
                  [p.author, p["journal-title"], p.volume].filter(Boolean).join(" · "),
                p.DOI,
                p.year,
              ),
            )
            .filter((e) => e.title),
        }
      }
      const val = await read("https://api.opencitations.net/index/v2/citations/doi:" + urlPart(id))
      return {
        source: "OpenCitations",
        items: val
          .map((r) => entry("", r.citing?.match(/doi:([^\s]+)/)?.[1], r.creation?.slice(0, 4)))
          .filter((e) => e.doi),
      }
    }
  } catch (e) {
    if (/fetch failed|timed out|timeout|aborted/i.test(e.message))
      throw Error("服务暂时无法连接，请稍后重试")
    throw e
  }
}
