import type { ResearchNode } from "../api"
import type { Port } from "./Read"

// Projects explain their own participation. The shared page always follows
// the source order and opens by the same node ID from every project.
export function Participation({ p, node }: { p: Port; node: ResearchNode }) {
  const project = node.kind === "project"
  const links = (p.data.relations ?? [])
    .filter((r) => r.kind === "participates")
    .filter((r) => (project ? r.projectId : r.nodeId) === node.id)
  if (!links.length) return null
  return (
    <section className="rs-participation">
      <h3>{project ? "共同课题" : node.status === "proposal" ? "拟议分工" : "参与分工"}</h3>
      {links.map((r) => {
        const target = p.c.nodes.get(project ? r.nodeId : r.projectId)!
        return (
          <div className="rs-relation" key={target.id}>
            <div className="rs-row">
              {target.status === "proposal" && <strong>提议</strong>}
              <button onClick={() => p.open({ kind: "read", nodeId: target.id })}>
                {target.title} ›
              </button>
            </div>
            <p>{r.detail}</p>
            <small>{r.source}</small>
          </div>
        )
      })}
    </section>
  )
}

// An external user sees its own reason. The original material can trace all
// users, including those who have only proposed a check.
export function MaterialUse({ p, id, userId }: { p: Port; id: string; userId?: string }) {
  const links = (p.data.relations ?? []).filter(
    (r) => r.kind !== "participates" && r.materialId === id && (!userId || r.projectId === userId),
  )
  if (!links.length) return null
  return (
    <section className="rs-usage">
      {!userId && <h3>其他项目的使用情况</h3>}
      {links.map((r) => {
        const projectId = userId ? p.c.materials.get(id)!.projectId : r.projectId
        const project = projectId && p.c.nodes.get(projectId)
        return (
          <div className="rs-relation" key={r.projectId}>
            <div className="rs-row">
              <strong>{r.kind === "uses" ? "已用" : "拟用"}</strong>
              {project && (
                <button
                  title={project.title}
                  onClick={() => p.open({ kind: "read", nodeId: project.id })}
                >
                  {userId && "来自"}
                  {project.shortTitle ?? project.title} ›
                </button>
              )}
            </div>
            <p>{r.detail}</p>
            <small>{r.source}</small>
          </div>
        )
      })}
    </section>
  )
}
