import type { ResearchData, ResearchNode } from "../api"
import { entriesAt } from "../research/data"

export type Entry = {
  node: ResearchNode
  via?: ResearchNode
  children: Entry[]
}

// A participation link is another way to open the original node, never a new parent.
export function navigation(data: ResearchData, projectId: string | null) {
  if (data.reader) {
    // A group opens its own page and offers shortcuts to the original entries.
    // It is neither a participating project (via) nor an academic parent.
    const items: Entry[] = data.nodes.map((node) => ({ node, children: [] }))
    const entries = new Map(items.map((entry) => [entry.node.id, entry]))
    const groups = items.filter(({ node }) => node.reader?.navigation)
    const roots: Entry[] = groups.map(({ node, children }) => ({
      node: { ...node, shortTitle: "导航组 · " + (node.shortTitle ?? node.title) },
      children,
    }))
    for (const entry of items) {
      const { node } = entry
      if (node.parentId) entries.get(node.parentId)!.children.push(entry)
      else if (!node.reader?.navigation) roots.push(entry)
      for (const id of node.reader!.groupIds)
        entries.get(id)!.children.push(node.reader?.navigation ? { node, children: [] } : entry)
    }
    return { roots, items }
  }
  const items: Entry[] = []
  function visit(node: ResearchNode, via?: ResearchNode): Entry {
    const entry: Entry = { node, via, children: [] }
    // In the root search and menus list each object once, at its canonical entry.
    if (!via || projectId) items.push(entry)
    // Descendants of a shared topic have their own formal path, no inherited participation.
    if (!via)
      entry.children = entriesAt(data, node.id).map((child) =>
        visit(child, child.parentId === node.id ? undefined : node),
      )
    return entry
  }
  const roots = entriesAt(data, null)
    .filter((n) => !projectId || n.id === projectId)
    .map((n) => visit(n))
  return { roots, items }
}
