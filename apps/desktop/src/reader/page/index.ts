import type { Nodes, Root } from "mdast"
import gfm from "remark-gfm"
import math from "remark-math"
import parse from "remark-parse"
import { unified } from "unified"
import type { Diagnostic, Link, Origin, Page, ParsePage } from "../contracts"
import { expandStudy, type Section } from "./study"

// Match the desktop reader's syntax, stopping at Markdown nodes (no HTML rendering).
const markdown = unified().use(parse).use(gfm).use(math).freeze()

function plain(node: Nodes, includeCode = true): string {
  if (node.type === "html" || (!includeCode && node.type === "inlineCode")) return ""
  if (node.type === "break") return " "
  if ("value" in node) return node.value
  if ("alt" in node) return node.alt ?? ""
  return "children" in node ? node.children.map((child) => plain(child, includeCode)).join("") : ""
}

function label(node: Nodes) {
  return plain(node).replace(/\s+/g, " ").trim()
}

function origin(path: string, node: Nodes): Origin {
  const { start, end } = node.position!
  return { path, line: start.line, endLine: end.line }
}

// Definitions can follow their uses. Keep the first definition, but report each
// occurrence at the link itself, including links in table cells and list items.
function collectLinks(path: string, root: Root): Link[] {
  const definitions = new Map<string, string>()
  const occurrences: { node: Extract<Nodes, { type: "link" | "linkReference" }>; at: Origin }[] = []
  function visit(node: Nodes, block: Nodes) {
    if (node.type === "definition" && !definitions.has(node.identifier))
      definitions.set(node.identifier, node.url)
    if (node.type === "link" || node.type === "linkReference")
      occurrences.push({ node, at: origin(path, node.position ? node : block) })
    if ("children" in node)
      for (const child of node.children) visit(child, node.position ? node : block)
  }
  visit(root, root)
  const links: Link[] = []
  for (const { node, at } of occurrences) {
    const href = node.type === "link" ? node.url : definitions.get(node.identifier)
    if (href !== undefined) links.push({ label: label(node), href, at })
  }
  return links
}

type Marker = { json: string; at: Origin }

// CommonMark may put adjacent comments on the same line in a single HTML block.
// Only inspect leading comments in root HTML nodes, never arbitrary source text.
function markers(value: string, at: Origin): Marker[] {
  const found: Marker[] = []
  let rest = value.trim()
  while (rest.startsWith("<!--")) {
    const end = rest.indexOf("-->", 4)
    const body = rest.slice(4, end < 0 ? undefined : end).trim()
    if (/^study(?=\s|\{|$)/.test(body)) {
      found.push({ json: end < 0 ? "" : body.slice(5).trim(), at })
    }
    if (end < 0) break
    rest = rest.slice(end + 3).trimStart()
  }
  return found
}

// JSON.parse keeps the last value of a repeated key, which could silently
// change a study id or predecessor. Inspect keys only after syntax validation.
function duplicateField(json: string) {
  const objects: Set<string>[] = []
  for (const [token, literal, colon] of json.matchAll(/("(?:[^"\\]|\\.)*")\s*(:)?|[{}]/g)) {
    if (token === "{") objects.push(new Set())
    else if (token === "}") objects.pop()
    else if (colon) {
      const key: string = JSON.parse(literal)
      const keys = objects.at(-1)!
      if (keys.has(key)) return key
      keys.add(key)
    }
  }
}

export const parsePage: ParsePage = ({ path, text }) => {
  const diagnostics: Diagnostic[] = []
  function error(code: string, message: string, at: Origin, related?: Origin[]) {
    diagnostics.push({
      stage: "page",
      severity: "error",
      code,
      message,
      at,
      ...(related && { related }),
    })
  }

  let root: Root
  try {
    root = markdown.parse(text)
  } catch {
    error("invalid_markdown", "无法解析 Markdown 正文", { path, line: 1, endLine: 1 })
    return { value: null, diagnostics }
  }

  const sections: Section[] = []
  const trail: string[] = []
  const declarations: Marker[] = []
  let main: Section | undefined
  let firstParagraph = ""
  for (const node of root.children) {
    if (node.type === "html") {
      declarations.push(...markers(node.value, origin(path, node)))
    } else if (node.type === "heading") {
      const title = label(node)
      trail.length = node.depth - 1
      // A blank heading still ends the preceding section. It must not
      // accidentally acquire the same anchor as its parent.
      const heading = { title, path: [...trail.filter(Boolean), title], at: origin(path, node) }
      trail.push(title)
      const section = { heading }
      sections.push(section)
      if (node.depth === 1) main ??= section
    } else if (node.type === "paragraph") {
      const section = sections.at(-1)
      if (section?.paragraph || (!section && firstParagraph)) continue
      // A standalone code example isn't a summary. Keep inline identifiers
      // when they are part of a sentence.
      if (!plain(node, false).trim()) continue
      const detail = label(node)
      firstParagraph ||= detail
      if (section) section.paragraph = { detail, at: origin(path, node) }
    }
  }

  const page: Page = {
    path,
    title: main?.heading.title ?? "",
    summary: main?.paragraph?.detail ?? firstParagraph,
    headings: sections.map((s) => s.heading),
    links: collectLinks(path, root),
  }
  const [mark, ...others] = declarations
  if (!mark) return { value: page, diagnostics }
  if (others.length) {
    error(
      "duplicate_meta",
      "同一页只能有一条 study 声明",
      mark.at,
      others.map((m) => m.at),
    )
    return { value: null, diagnostics }
  }
  let input: unknown
  try {
    input = JSON.parse(mark.json)
  } catch {
    error("invalid_study_json", "study 声明需要完整的 JSON 和闭合的 HTML 注释", mark.at)
    return { value: null, diagnostics }
  }
  const duplicate = duplicateField(mark.json)
  if (duplicate !== undefined) {
    error("duplicate_field", `study 声明的同一对象中重复填写了「${duplicate}」`, mark.at)
    return { value: null, diagnostics }
  }
  if (!page.title) error("missing_title", "研究页缺少一级标题", main?.heading.at ?? mark.at)
  if (main ? !main.paragraph : !firstParagraph)
    error("missing_summary", "研究页一级标题下缺少摘要段落", main?.heading.at ?? mark.at)
  const study = expandStudy(input, mark.at, sections, error)
  return { value: diagnostics.length || !study ? null : { ...page, study }, diagnostics }
}
