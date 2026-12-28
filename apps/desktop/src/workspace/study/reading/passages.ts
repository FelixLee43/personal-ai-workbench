import { unified } from "unified"
import parse from "remark-parse"
import gfm from "remark-gfm"
import math from "remark-math"
import { sectionAt } from "../article"
import type { Annotation, Article, PassageAnchor, Section } from "../contracts"

const contextLength = 96

export type Passage = Pick<Annotation, "quote" | "version"> & { target: PassageAnchor }
export type Note = Annotation & Passage
export type Match = { range: Range; block: HTMLElement; line: number }

export function eventOf(section?: Section) {
  return section?.eventIds.length === 1 ? section.eventIds[0] : undefined
}

type Part = {
  node: Node
  block: HTMLElement
  line: number
  endLine: number
  start: number
  end: number
}

// MarkdownBody maps paragraphs, lists, code, tables and rows. Display math
// replaces its source block in KaTeX, so pair it with the parser's math nodes.
function displayMath(root: HTMLElement, text: string) {
  const elements = root.querySelectorAll<HTMLElement>(".katex-display")
  const locations = new Map<HTMLElement, { line: number; endLine: number }>()
  if (!elements.length) return locations
  const tree = unified().use(parse).use(gfm).use(math).parse(text)
  const blocks = tree.children.filter((n) => n.type === "math")
  if (blocks.length === elements.length)
    elements.forEach((el, i) => {
      const { position, value } = blocks[i]
      if (position && el.querySelector("annotation")?.textContent === value)
        locations.set(el, { line: position.start.line, endLine: position.end.line })
    })
  return locations
}

// Index rendered text once, without inserting controls or splitting text nodes.
// A formula contributes one TeX expression, never KaTeX's two visual/MathML trees.
function rendered(root: HTMLElement, article: Article) {
  const displays = displayMath(root, article.text)
  const parts: Part[] = []
  let text = ""
  let cell: Element | null = null
  function visit(node: Node) {
    const element = node instanceof HTMLElement ? node : node.parentElement
    if (!element) return
    const formula = element.matches(".katex")
    if (node.nodeType !== Node.TEXT_NODE && !formula && !element.matches("br")) {
      node.childNodes.forEach(visit)
      return
    }
    const block = element.closest<HTMLElement>("[data-start], .katex-display")
    if (
      !block ||
      ((block.tagName === "TR" || block.tagName === "TABLE") && !element.closest("td,th"))
    )
      return
    const where = displays.get(block) ?? {
      line: Number(block.dataset.start),
      endLine: Number(block.dataset.end),
    }
    if (!where.line) return
    let value = node.textContent ?? ""
    if (formula) {
      const marker = displays.has(block) ? "$$" : "$"
      const tex = element.querySelector("annotation")?.textContent
      if (!tex) return
      value = marker + tex + marker
    } else if (element.matches("br")) value = "\n"
    if (!value) return
    const nextCell = element.closest("td,th")
    if (parts.length && parts.at(-1)!.block !== block) text += "\n"
    else if (cell && nextCell && cell !== nextCell) text += "\t"
    cell = nextCell
    parts.push({ node, block, ...where, start: text.length, end: text.length + value.length })
    text += value
  }
  visit(root)
  return { parts, text }
}

// Ignore line wrapping only. Keep spaces between tokens, punctuation, symbols
// and digits. Offsets map a match back to the unmodified rendered selection.
function folded(input: string) {
  const offsets: number[] = []
  let text = ""
  for (let i = 0; i < input.length; ++i) {
    const ch = input[i]
    if (ch === "\r" || ch === "\n") continue
    text += ch
    offsets.push(i)
  }
  return { text, offsets }
}

export function passages(root: HTMLElement, article: Article) {
  const { parts, text } = rendered(root, article)
  const normalized = folded(text)
  function context(start: number, end: number) {
    return {
      before: text
        .slice(0, start)
        .replace(/[\r\n]/g, "")
        .slice(-contextLength),
      after: text
        .slice(end)
        .replace(/[\r\n]/g, "")
        .slice(0, contextLength),
    }
  }
  function capture(range: Range): Passage | undefined {
    if (range.collapsed || !root.contains(range.commonAncestorContainer)) return
    const hits = parts.filter((p) => range.intersectsNode(p.node))
    const first = hits[0],
      last = hits.at(-1)
    if (!first || !last) return
    let start =
      first.start +
      (first.node === range.startContainer && first.node instanceof Text ? range.startOffset : 0)
    let end =
      last.node === range.endContainer && last.node instanceof Text
        ? last.start + range.endOffset
        : last.end
    while (start < end && /\s/.test(text[start])) start++
    while (end > start && /\s/.test(text[end - 1])) end--
    if (start >= end) return
    const line = hits.find((p) => p.end > start)!.line
    const endLine = hits.filter((p) => p.start < end).at(-1)!.endLine
    const section = sectionAt(article, line)
    const eventId = section === sectionAt(article, endLine) ? eventOf(section) : undefined
    const target: PassageAnchor = {
      kind: "article",
      studyId: article.id,
      heading: section?.path ?? [],
      line,
      endLine,
      ...(eventId && { eventId }),
      ...context(start, end),
    }
    return { target, quote: text.slice(start, end), version: article.version }
  }
  function whole(element: Element) {
    const range = new Range()
    range.selectNodeContents(element)
    return capture(range)
  }
  function resolve({ quote, target, version }: Passage): Match | undefined {
    if (target.studyId !== article.id) return
    const changed = version !== article.version
    const needle = changed ? folded(quote).text : quote
    const haystack = changed ? normalized.text : text
    if (!needle) return
    let match: Match | undefined
    for (let i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) {
      // A second candidate on the revised page always needs human review,
      // even if it occupies the old line or only one copy has the old context.
      if (
        changed &&
        (i !== haystack.lastIndexOf(needle) ||
          target.before === undefined ||
          target.after === undefined)
      )
        return
      const start = changed ? normalized.offsets[i] : i
      const end = changed ? normalized.offsets[i + needle.length - 1] + 1 : i + needle.length
      const first = parts.find((p) => p.start <= start && p.end > start)
      const last = parts.find((p) => p.start < end && p.end >= end)
      if (!first || !last) continue
      if (!changed && (first.line !== target.line || last.endLine !== target.endLine)) continue
      const section = sectionAt(article, first.line)
      if (JSON.stringify(section?.path ?? []) !== JSON.stringify(target.heading)) continue
      const eventId = section === sectionAt(article, last.endLine) ? eventOf(section) : undefined
      if (target.eventId !== eventId) continue
      const { before, after } = context(start, end)
      if (
        (target.before !== undefined && target.before !== before) ||
        (target.after !== undefined && target.after !== after)
      )
        continue
      if (match) return
      const range = new Range()
      if (first.node instanceof Text) range.setStart(first.node, start - first.start)
      else range.setStartBefore(first.node)
      if (last.node instanceof Text) range.setEnd(last.node, end - last.start)
      else range.setEndAfter(last.node)
      match = { range, block: first.block, line: first.line }
    }
    return match
  }
  return { capture, whole, resolve, article }
}
export type Passages = ReturnType<typeof passages>
