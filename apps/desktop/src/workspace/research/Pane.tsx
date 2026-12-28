import { useMemo } from "react"
import type { ResearchPaneProps } from "../api"
import { buildIndex } from "./data"
import { Reader } from "./Read"
import { Diagram } from "./Diagram"
import { ResearchList } from "./ResearchList"
import "./research.css"
import { Cluster } from "./cluster/Cluster"

export function ResearchPane(props: ResearchPaneProps) {
  const c = useMemo(() => buildIndex(props.data), [props.data])
  const p = { ...props, c },
    v = p.view
  // The shell's generic context menu can request a locator for a group.
  // Keep its shortcuts accessible without putting it on either map.
  const group = "revealId" in v && v.revealId && c.nodes.get(v.revealId)?.reader?.navigation
  return (
    <div className="rs-pane" key={p.viewId}>
      {group ? (
        <Reader {...p} view={{ kind: "read", nodeId: v.revealId! }} />
      ) : v.kind === "cluster" ? (
        <Cluster p={p} reveal={v.revealId} />
      ) : v.kind === "tree" ? (
        <ResearchList p={p} reveal={v.revealId} />
      ) : v.kind === "timeline" ? (
        <Diagram p={p} time reveal={v.revealId} />
      ) : (
        <Reader {...p} />
      )}
    </div>
  )
}
