import type { ClusterChange, ClusterMark, ClusterMarks, ClusterPoint, ClusterRank } from "./api"

// Coordinates are in the parent's local space. The viewport spans roughly
// one unit before zooming. Dragging beyond the current viewport is allowed.
export const clusterLimit = 64

function point(value: unknown): value is ClusterPoint {
  if (!value || typeof value !== "object") return false
  const { x, y } = value as ClusterPoint
  return [x, y].every((n) => Number.isFinite(n) && Math.abs(n) <= clusterLimit)
}

function rank(value: unknown): value is ClusterRank {
  return value === 0 || value === 1 || value === 2
}

// A stale or malformed visual preference must not prevent loading the rest
// of a directory. Whitelist known nodes and project only supported fields.
export function readClusterMarks(value: unknown, nodeIds: ReadonlySet<string>): ClusterMarks {
  const marks: Record<string, ClusterMark> = Object.create(null)
  if (!value || typeof value !== "object" || Array.isArray(value)) return marks
  for (const [id, item] of Object.entries(value)) {
    if (!nodeIds.has(id) || !item || typeof item !== "object") continue
    const { position, rank: level } = item
    const m: ClusterMark = {}
    if (point(position)) m.position = { x: position.x, y: position.y }
    if (rank(level)) m.rank = level
    if (m.position || m.rank !== undefined) marks[id] = m
  }
  return marks
}

// Merge against the latest directory state so a second tab's rank change
// survives a drag in the first tab. Never persist a parallel layout log.
export function applyClusterChanges(
  current: ClusterMarks | undefined,
  changes: readonly ClusterChange[],
  nodeIds: ReadonlySet<string>,
): ClusterMarks {
  const result: Record<string, ClusterMark> = Object.assign(Object.create(null), current)
  for (const { nodeId, position, rank: level } of changes) {
    if (!nodeIds.has(nodeId)) continue
    const next = { ...result[nodeId] }
    if (position === null) delete next.position
    else if (point(position)) next.position = { x: position.x, y: position.y }
    if (level === null) delete next.rank
    else if (rank(level)) next.rank = level
    if (next.position || next.rank !== undefined) result[nodeId] = next
    else delete result[nodeId]
  }
  return result
}
