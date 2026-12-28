import { useId, useMemo, type CSSProperties } from "react"
import type { ClusterPoint, SkyOverview } from "../../api"
import type { arrange, Camera, metrics } from "./scene"
import { halo, regionLayout } from "./regions"
import "./regions.css"

export type RegionLayerProps = {
  overview: SkyOverview
  scene: ReturnType<typeof arrange>
  camera: Camera
  metrics: ReturnType<typeof metrics>
  draft: { nodeId?: string; point: ClusterPoint } | null
}

const tones = ["#69d4c8", "#ac9bff", "#85beff", "#e1ae81"]

// Keep the same hue on a region's stars. Reserve gold for proposals and
// a colder blue for research outside any region.
export function starTone(overview: SkyOverview, nodeId: string, light = false) {
  const index = overview.regions.findIndex((r) => r.nodeIds.includes(nodeId))
  if (light)
    return index < 0
      ? "#395995"
      : ["#007e79", "#8051ad", "#2069a9", "#995333"][index % tones.length]
  return index < 0 ? "#a4baff" : tones[index % tones.length]
}

// Use the same neutral coordinates as the labels. Pan and zoom only transform
// the layer. A live drag moves the shared member in every affected hull.
export function RegionLayer({ overview, scene, camera, metrics: m, draft }: RegionLayerProps) {
  const prefix = useId()
  const drag = draft?.nodeId ? draft : null
  const { areas, rx, ry } = useMemo(() => {
    const stars = drag
      ? scene.map((s) =>
          s.node.id === drag.nodeId
            ? { ...s, x: m.w * drag.point.x, y: m.h * drag.point.y - m.lift }
            : s,
        )
      : scene
    const plan = regionLayout(overview, stars, m)
    return {
      ...plan,
      areas: plan.areas.map((area) => ({
        ...area,
        path: halo(area.points, plan.rx, plan.ry),
      })),
    }
  }, [overview, scene, m, drag])
  if (!rx || !ry) return null
  const { zoom } = camera
  const dx = m.w * (0.5 - camera.x * zoom)
  const dy = m.h * (0.5 - camera.y * zoom) + m.lift * (zoom - 1)
  return (
    <div className="rc-regions" aria-hidden="true">
      {areas.map(({ region, points, label, path }, i) => {
        const key = prefix + i
        return (
          <div
            key={region.id}
            data-region={region.id}
            style={{ "--aura": tones[i % tones.length] } as CSSProperties}
          >
            <svg>
              <defs>
                <radialGradient id={key} r=".5">
                  <stop stopColor="currentColor" stopOpacity=".115" />
                  <stop offset=".64" stopColor="currentColor" stopOpacity=".065" />
                  <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                </radialGradient>
                <radialGradient id={key + "-mist"}>
                  <stop stopColor="currentColor" stopOpacity=".14" />
                  <stop offset=".46" stopColor="currentColor" stopOpacity=".058" />
                  <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                </radialGradient>
              </defs>
              <g transform={`translate(${dx} ${dy}) scale(${zoom})`}>
                <path d={path} fill={`url(#${key})`} />
                {points.map((p, j) => (
                  <ellipse
                    key={region.nodeIds[j]}
                    cx={p.x}
                    cy={p.y}
                    rx={rx * 1.62}
                    ry={ry * 1.45}
                    fill={`url(#${key}-mist)`}
                  />
                ))}
              </g>
            </svg>
            {label && (
              <span
                className="rc-region-name"
                style={{
                  left: dx + label.x * zoom,
                  top: dy + label.y * zoom,
                  width: label.width,
                  fontSize: label.fontSize,
                  transform: `translate(-50%, -50%) scale(${Math.min(zoom, 1.1)})`,
                }}
              >
                <span>{region.title}</span>
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}
