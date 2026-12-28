import type { ResearchIndex } from "../reader/contracts"
import type { ProjectionOptions } from "../reader/projection"

// Display choices kept outside the research files and reader. New top-level
// objects stay visible, even when they have not yet been assigned a region.
const profiles: Record<string, ProjectionOptions> = {
  "study-reader": {
    initialId: "delay",
    sky: {
      regions: [
        {
          id: "airships",
          title: "飞艇星域",
          nodeIds: [
            "design",
            "return",
            "station",
            "propulsion",
            "wind",
            "thermal",
            "structure",
            "loads",
          ],
        },
      ],
      looseNodeIds: ["shape", "identification"],
    },
  },
}
export function readerAppearance(index: ResearchIndex): ProjectionOptions {
  const profile = profiles[index.datasetId]
  const records = index.records.filter((n) => !n.navigation)
  const ids = new Set(records.map((n) => n.id))
  const initialId =
    profile?.initialId && ids.has(profile.initialId)
      ? profile.initialId
      : records.find((n) => !n.parentId)?.id
  if (!profile?.sky) return { initialId }
  const regions = profile.sky.regions
    .map((r) => ({ ...r, nodeIds: r.nodeIds.filter((id) => ids.has(id)) }))
    .filter((r) => r.nodeIds.length)
  const inside = new Set(regions.flatMap((r) => r.nodeIds))
  const loose = new Set(profile.sky.looseNodeIds.filter((id) => ids.has(id) && !inside.has(id)))
  for (const n of records) if (!n.parentId && !inside.has(n.id)) loose.add(n.id)
  return { initialId, sky: { regions, looseNodeIds: [...loose] } }
}
