import type { Fields } from "../../api"
import type { Group, Scope, Timeline } from "./graph"

export type Camera = { x: number; y: number; z: number }
export type Frame = Scope & {
  selected: string | null
  camera: Camera | null
  references: boolean
}
type History = { current: Frame; undo: Frame[] }
// Match shell/windowData. Selection and undo are tab-local, the way back survives restart.
export type Scene = History & { before: History | null }

export function initial(m: Timeline, study: string | null): Frame {
  return {
    study,
    focus: null,
    selected: null,
    camera: null,
    references: false,
    folded: [],
    compact: study ? [] : m.runs.map((s) => s.event.id),
  }
}

export function focus(scene: Scene, group: Group, selected: string | null): Scene {
  return {
    current: { ...scene.current, selected, focus: group.id, camera: null, folded: [], compact: [] },
    undo: [],
    before: scene.before ?? { current: scene.current, undo: scene.undo },
  }
}

export function restore(m: Timeline, state: Fields, reveal?: string): Scene {
  const valid = (f: Frame) =>
    f &&
    typeof f.references === "boolean" &&
    (f.study === null || m.c.nodes.has(f.study)) &&
    (f.focus === null || m.byEvent.get(f.focus)?.id === f.focus) &&
    (f.selected === null || m.steps.has(f.selected)) &&
    [f.folded, f.compact].every((a) => Array.isArray(a) && a.every((id) => m.steps.has(id))) &&
    (f.camera === null ||
      (f.camera &&
        [f.camera.x, f.camera.y, f.camera.z].every(Number.isFinite) &&
        f.camera.z > 0 &&
        f.camera.z <= 4))
  const ok = (h: History) => h && valid(h.current) && Array.isArray(h.undo) && h.undo.every(valid)
  const scene = state as Scene
  if (ok(scene) && (scene.before === null || ok(scene.before))) return scene
  const target = m.steps.get(reveal ?? "")
  const study = target?.study.id ?? (reveal && m.c.nodes.has(reveal) ? reveal : null)
  const start = { current: initial(m, study), undo: [], before: null }
  return target ? focus(start, m.byEvent.get(target.event.id)!, target.event.id) : start
}

export function change(scene: Scene, patch: Partial<Frame>): Scene {
  return {
    ...scene,
    current: { ...scene.current, camera: null, ...patch },
    undo: [...scene.undo, scene.current].slice(-16),
  }
}

export function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id]
}
