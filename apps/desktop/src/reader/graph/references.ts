import type { Diagnostic, Link, Origin, Page, Reference } from "../contracts"

// An absolute path or URI is an opaque locator, even if its basename is in
// this corpus. Never resolve against the process directory or open a target.
const external = /^(?:[a-z][a-z0-9+.-]*:|[\\/])/i

function relativePath(source: string, path: string) {
  if (!path) return source
  const parts = source.split("/")
  parts.pop()
  for (const part of path.split(/[\\/]/)) {
    if (!part || part === ".") continue
    if (part === "..") {
      if (!parts.length) return
      parts.pop()
    } else parts.push(part)
  }
  return parts.join("/")
}

function decode(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

// Match the desktop Markdown reader's trailing heading path and line syntax.
const normalize = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "-")

function resolve(
  page: Page,
  link: Link,
  pages: ReadonlyMap<string, Page>,
  diagnostics: Diagnostic[],
): Reference {
  // An unregistered source still has a precise at.path. The empty string can
  // never match a valid study id, and no synthetic research record is needed.
  const ref: Reference = { ...link, at: { ...link.at }, fromId: page.study?.id ?? "" }
  function warn(code: string, message: string, related?: Origin[]) {
    diagnostics.push({
      stage: "index",
      severity: "warning",
      code,
      message: message + " " + link.href,
      at: link.at,
      ...(related && { related }),
    })
    return ref
  }

  const href = link.href.trim()
  if (!href) return warn("invalid_link", "链接缺少目标")
  const hash = href.indexOf("#")
  const rawPath = (hash < 0 ? href : href.slice(0, hash)).split("?")[0]
  const name = decode(rawPath)
  if (name === undefined)
    return external.test(href) ? ref : warn("invalid_link", "无法解码链接路径")
  // Strip a Markdown line/column suffix before testing for a URI scheme:
  // "notes.md:42" would otherwise look like the scheme "notes.md".
  const suffix = hash < 0 && /^(.*\.(?:md|markdown)):(\d+)(?::\d+)?$/i.exec(name)
  const file = suffix ? suffix[1] : name
  if (external.test(file)) return ref
  const path = relativePath(page.path, file)
  const target = path && pages.get(path)
  if (!target) return warn("unresolved_link", "索引范围内找不到链接目标")
  if (target.study) ref.toId = target.study.id

  const anchor = suffix ? suffix[2] : hash < 0 ? "" : decode(href.slice(hash + 1))?.trim()
  if (anchor === undefined) return warn("invalid_link", "无法解码链接锚点")
  if (!anchor) {
    ref.destination = { path: target.path, line: 1, endLine: 1 }
    return ref
  }
  const lines = /^L?(\d+)(?:-L?(\d+))?$/i.exec(anchor)
  if (lines) {
    const line = Number(lines[1])
    const endLine = Number(lines[2] ?? lines[1])
    // Page does not contain the document length. Only check the declared range.
    if (!Number.isSafeInteger(line) || !Number.isSafeInteger(endLine) || line < 1 || endLine < line)
      return warn("invalid_range", "链接行段无效")
    ref.destination = { path: target.path, line, endLine }
    return ref
  }
  const wanted = anchor.split("#").map(normalize)
  const matches = target.headings.filter((heading) => {
    const offset = heading.path.length - wanted.length
    return offset >= 0 && wanted.every((part, i) => part === normalize(heading.path[offset + i]))
  })
  if (!matches.length) return warn("missing_heading", "找不到链接指定的标题")
  if (matches.length > 1)
    return warn(
      "ambiguous_heading",
      "链接指定的标题不唯一",
      matches.map((h) => h.at),
    )
  ref.destination = { ...matches[0].at }
  return ref
}

export function collectReferences(pages: ReadonlyMap<string, Page>, diagnostics: Diagnostic[]) {
  const references: Reference[] = []
  for (const page of pages.values()) {
    for (const link of page.links) references.push(resolve(page, link, pages, diagnostics))
  }
  return references
}
