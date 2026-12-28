import type { Diagnostic, Origin } from "../contracts"

type Node = { id: string; at: Origin }
type Frame = { node: Node; edges: string[]; next: number; order: number }

// Follow declarations backwards, from a child to its parent or a successor to
// its predecessors. Only nodes on the current path can close a cycle. A shared
// predecessor in a fork/join is already complete when reached a second time.
export function checkGraph<T extends Node>(
  nodes: ReadonlyMap<string, T>,
  edges: (node: T) => string[],
  kind: "parent" | "event",
  diagnostics: Diagnostic[],
) {
  const orders = new Map<string, number>()
  const active = new Map<string, number>()
  const stack: Frame[] = []
  function enter(node: T) {
    active.set(node.id, stack.length)
    stack.push({ node, edges: edges(node), next: 0, order: 1 })
  }

  // An explicit stack also works for chains deeper than the JS call stack.
  for (const root of nodes.values()) {
    if (orders.has(root.id)) continue
    enter(root)
    while (stack.length) {
      const frame = stack[stack.length - 1]
      const { id, at } = frame.node
      if (frame.next === frame.edges.length) {
        orders.set(id, frame.order)
        active.delete(id)
        stack.pop()
        continue
      }
      const key = frame.edges[frame.next]
      const target = nodes.get(key)
      const start = active.get(key)
      if (!target) {
        diagnostics.push({
          stage: "index",
          severity: "error",
          code: kind === "parent" ? "missing_parent" : "missing_predecessor",
          message:
            kind === "parent" ? `找不到 ${id} 声明的上级 ${key}` : `找不到 ${id} 声明的前序 ${key}`,
          at,
        })
      } else if (start !== undefined) {
        const cycle = stack.slice(start).map((f) => f.node)
        const path = [...cycle.map((n) => n.id), key].join(" → ")
        diagnostics.push({
          stage: "index",
          severity: "error",
          code: kind === "parent" ? "parent_cycle" : "event_cycle",
          message: (kind === "parent" ? "上级声明成环 " : "事件前序成环 ") + path,
          at,
          related: cycle.slice(0, -1).map((n) => n.at),
        })
      } else {
        const order = orders.get(key)
        if (order === undefined) {
          enter(target)
          continue // Revisit this edge once its target has an order.
        }
        frame.order = Math.max(frame.order, order + 1)
      }
      frame.next++
    }
  }
  return orders
}
