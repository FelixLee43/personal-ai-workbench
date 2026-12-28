import type { Page } from "../../reader/contracts"
import type { Article, Section } from "./contracts"

// Consume the reader's resolved headings and events, never reparse Markdown
// with a line regex (e.g. a fenced example may look like a heading).
export function makeArticle(page: Page, text: string, version: string): Article {
  if (!page.study) throw Error("缺少研究页声明")
  const lines = text.split(/\r\n?|\n/)
  const sections: Section[] = page.headings.map((h) => ({
    ...h,
    lastLine: lines.length,
    eventIds: [],
  }))
  const pending: Section[] = []
  for (const current of sections) {
    while (pending.length && pending.at(-1)!.path.length >= current.path.length) {
      pending.pop()!.lastLine = current.at.line - 1
    }
    pending.push(current)
  }
  const article = { id: page.study.id, page, version, text, sections }
  for (const event of page.study.events ?? []) {
    // Old tuple events point to the declaration, not to a readable heading.
    if (event.at.line === page.study.at.line) continue
    const section = sectionAt(article, event.at.line)
    if (section && section.title === event.title) section.eventIds.push(event.id)
  }
  return article
}

export function sectionAt(article: Article, line: number): Section | undefined {
  if (!Number.isInteger(line)) return
  for (let i = article.sections.length - 1; i >= 0; --i) {
    const section = article.sections[i]
    if (section.at.line <= line && section.lastLine >= line) return section
  }
}

export function sectionForEvent(article: Article, eventId: string): Section | undefined {
  return article.sections.find((s) => s.eventIds.includes(eventId))
}

export function sectionMarkdown(article: Article, section: Section): string {
  const declaration = article.page.study!.at
  return article.text
    .split(/\r\n?|\n/)
    .slice(section.at.line - 1, section.lastLine)
    .filter((_, i) => {
      const line = section.at.line + i
      return line < declaration.line || line > declaration.endLine
    })
    .join("\n")
    .trimEnd()
}
