import type { ResearchData, SkyOverview } from "../workspace/api"
import type { Report, ResearchIndex } from "./contracts"

// The presentation layer supplies optional initial focus and a separate sky.
// Neither affects the scientific identity, parents, event order or evidence.
export type ProjectionOptions = {
  sky?: SkyOverview
  initialId?: string
}
export type ProjectIndex = (
  index: ResearchIndex,
  options?: ProjectionOptions,
) => Report<ResearchData>
