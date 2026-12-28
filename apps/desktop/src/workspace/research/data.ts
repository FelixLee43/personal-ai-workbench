import type { CatalogScopeKey, Clip, Progress, ResearchData, ResearchNode } from "../api"
import type { Origin } from "../../reader/contracts"

export const kinds = ["project", "topic", "direction", "question"]
function check(ok: unknown, path: string, at?: Origin, related?: Origin[]): asserts ok {
  if (!ok) throw Object.assign(new Error("研究数据无效 · " + path), { at, related })
}
const str = (s: unknown): s is string => typeof s === "string" && !!s.trim()
const obj = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v)
const identifier = (v: unknown) => str(v) && /^[a-z][a-z0-9_-]{0,47}$/.test(v)
const localPage = (v: unknown) => str(v) && /^[A-Za-z]:[\\/].+\.md$/i.test(v)

export function sourceRange(at: Origin) {
  return at.path + "#L" + at.line + (at.endLine === at.line ? "" : "-L" + at.endLine)
}

// fileLink decodes percent escapes before splitting off a line anchor.
// A literal '#' in a filename cannot be addressed unambiguously by that API.
export function articleLink(path: string, at?: Origin) {
  if (path.includes("#")) return undefined
  return path.replaceAll("%", "%25") + (at ? sourceRange(at).slice(at.path.length) : "")
}

function validOrigin(at: Origin) {
  return (
    obj(at) &&
    str(at.path) &&
    !/[\\:\r\n]/.test(at.path) &&
    at.path.split("/").every((part) => part && part !== "." && part !== "..") &&
    Number.isSafeInteger(at.line) &&
    at.line > 0 &&
    Number.isSafeInteger(at.endLine) &&
    at.endLine >= at.line
  )
}

// Walk each parent edge once, including when children precede their parents.
// Navigation records have no level in the academic tree.
export function formalLevels(nodes: Map<string, ResearchNode>) {
  const levels = new Map<string, number>()
  for (const node of nodes.values()) {
    if (node.reader?.navigation || levels.has(node.id)) continue
    const chain = new Set<ResearchNode>()
    let n = node
    while (!levels.has(n.id)) {
      if (chain.has(n)) {
        const loop = [...chain]
        check(
          false,
          n.id + " 归属成环",
          n.reader?.at,
          loop.slice(loop.indexOf(n) + 1).map((a) => a.reader!.at),
        )
      }
      chain.add(n)
      if (n.parentId === null) break
      const parent = nodes.get(n.parentId)
      check(parent && !parent.reader?.navigation, n.id + " 正式上级", n.reader?.at)
      n = parent
    }
    let depth = levels.get(n.id) ?? -1
    for (const child of [...chain].reverse()) levels.set(child.id, ++depth)
  }
  return levels
}

// Canonical parentage is never rewritten to render a participating project's view.
export function entriesAt(data: ResearchData, parent: string | null) {
  const shared = new Set<string>()
  if (parent !== null)
    for (const relation of data.relations ?? [])
      if (relation.kind === "participates" && relation.projectId === parent)
        shared.add(relation.nodeId)
  return data.nodes.filter(
    (n) => !n.reader?.navigation && (n.parentId === parent || shared.has(n.id)),
  )
}

// Only the sky uses this list. Trees, navigation, owners and timelines use the catalog.
export function skyRoots(data: ResearchData): ResearchNode[] {
  if (!data.sky) return entriesAt(data, null)
  const visible = new Set([...data.sky.looseNodeIds, ...data.sky.regions.flatMap((r) => r.nodeIds)])
  return data.nodes.filter((n) => visible.has(n.id))
}

// The directory key already isolates documents. Within a document one object
// can have different placements in the root and in each project.
export function markKey(data: ResearchData, parent: string | null, nodeId: string) {
  return data.schema === 1 ? nodeId : JSON.stringify([parent, nodeId])
}
export function markIds(data: ResearchData) {
  const keys = new Set(
    data.nodes.filter((n) => !n.reader?.navigation).map((n) => markKey(data, n.parentId, n.id)),
  )
  if (data.sky) for (const n of skyRoots(data)) keys.add(markKey(data, null, n.id))
  for (const r of data.relations ?? [])
    if (r.kind === "participates") keys.add(markKey(data, r.projectId, r.nodeId))
  return keys
}
export function catalogKey(data: ResearchData, projectId: string | null): CatalogScopeKey {
  if (data.schema !== 2 || !identifier(data.id)) throw Error("无效的科研目录")
  if (projectId === null) return `catalog:${data.id}:root`
  if (!identifier(projectId) || !data.nodes.some((n) => n.id === projectId && n.kind === "project"))
    throw Error("无效的项目目录")
  return `catalog:${data.id}:project:${projectId}`
}

function index<T>(rows: T[], key: keyof T, name: string) {
  check(Array.isArray(rows), name)
  const map = new Map<string, T>()
  for (const row of rows) {
    check(obj(row), name)
    const id = row[key]
    check(str(id) && !map.has(id), name + " 标识缺失或重复 " + String(id))
    map.set(id, row)
  }
  return map
}

export function parseResearchData(value: unknown): ResearchData {
  const d = value as ResearchData
  check(
    obj(d) && (d.schema === 1 || d.schema === 2) && str(d.id) && str(d.version),
    "schema / id / version",
  )
  const catalog = d.schema === 2
  const reader = d.reader
  if (reader !== undefined)
    check(
      catalog &&
        obj(reader) &&
        str(d.studyTitle) &&
        !d.studyFiles &&
        str(reader.root) &&
        /^(?:[a-z]:(?:[\\/]|$)|\/)/i.test(reader.root) &&
        Array.isArray(reader.references) &&
        Array.isArray(reader.relations),
      "读取器目录",
    )
  if (d.studyFiles !== undefined)
    check(
      d.studyTitle &&
        Array.isArray(d.studyFiles) &&
        d.studyFiles.every((f) => obj(f) && str(f.title) && localPage(f.path)),
      "试读文档",
    )
  if (d.studyTitle !== undefined)
    check(catalog && str(d.studyTitle) && (reader || d.id.startsWith("study-")), "试读标识")
  check(
    catalog ? identifier(d.id) && Array.isArray(d.relations) : d.relations === undefined,
    "目录或关系",
  )
  const nodes = index(d.nodes, "id", "nodes"),
    events = index(d.events, "id", "events"),
    roles = index(d.roles, "id", "roles"),
    materials = index(d.materials, "sourceId", "materials")
  const project = (id: string) => nodes.get(id)?.kind === "project"
  if (reader) {
    check(!roles.size && !materials.size && !d.relations!.length, "读取器不绑定角色或项目材料")
    for (const n of d.nodes) {
      const meta = n.reader
      check(
        meta &&
          validOrigin(meta.at) &&
          typeof meta.navigation === "boolean" &&
          n.projectId === null &&
          n.kind === (meta.navigation ? "topic" : "question") &&
          (!meta.navigation || n.parentId === null) &&
          (meta.owner === undefined || str(meta.owner)) &&
          (n.form === undefined || str(n.form)) &&
          str(n.summary) &&
          /\.(md|markdown)$/i.test(meta.at.path) &&
          n.article === reader.root + "/" + meta.at.path &&
          n.source === sourceRange(meta.at) &&
          Array.isArray(meta.groupIds) &&
          new Set(meta.groupIds).size === meta.groupIds.length &&
          meta.groupIds.every((id) => id !== n.id && nodes.get(id)?.reader?.navigation),
        n.id + " 研究页或导航组",
        meta?.at,
      )
    }
    formalLevels(nodes)
    for (const r of reader.references)
      check(
        (r.fromId === "" || nodes.has(r.fromId)) &&
          (r.toId === undefined || nodes.has(r.toId)) &&
          typeof r.href === "string" &&
          typeof r.label === "string" &&
          validOrigin(r.at) &&
          (!r.destination || validOrigin(r.destination)),
        "正文引用",
        r.at,
      )
    for (const r of reader.relations)
      check(
        nodes.has(r.fromId) &&
          validOrigin(r.at) &&
          str(r.target) &&
          str(r.detail) &&
          (r.kind === "participates"
            ? nodes.has(r.target)
            : r.kind === "uses" || r.kind === "considering"),
        "参与或材料声明",
        r.at,
      )
  }
  if (d.sky !== undefined) {
    const sky = d.sky
    const validIds = (ids: unknown) =>
      Array.isArray(ids) &&
      ids.every((id) => str(id) && nodes.has(id) && !nodes.get(id)?.reader?.navigation) &&
      new Set(ids).size === ids.length
    check(
      catalog && obj(sky) && Array.isArray(sky.regions) && validIds(sky.looseNodeIds),
      "星图总览",
    )
    const regions = index(sky.regions, "id", "星域")
    const loose = new Set(sky.looseNodeIds)
    for (const r of regions.values()) {
      check(
        identifier(r.id) &&
          !nodes.has(r.id) &&
          str(r.title) &&
          validIds(r.nodeIds) &&
          r.nodeIds.length > 0 &&
          r.nodeIds.every((id) => !loose.has(id)),
        "星域 " + r.id,
      )
    }
    check(skyRoots(d).length > 0, "空星图总览")
  }
  const question = (id: string) => nodes.get(id)?.kind === "question"
  const role = (id: string | undefined, p: string | null) =>
    id === undefined || roles.get(id)?.projectId === p
  for (const r of d.roles)
    check(
      str(r.name) &&
        ["mock", "read-only"].includes(r.access) &&
        (r.projectId === null || project(r.projectId)),
      r.id + " 角色",
    )
  for (const n of d.nodes) {
    const p = n.parentId === null ? null : nodes.get(n.parentId)
    check(reader || n.reader === undefined, n.id + " 读取器标记")
    if (catalog)
      check(
        identifier(n.id) &&
          str(n.source) &&
          (n.shortTitle === undefined || str(n.shortTitle)) &&
          (n.status === "current" || n.status === "proposal") &&
          (n.kind !== "project" || n.status === "current"),
        n.id + " 目录信息",
      )
    check(
      str(n.title) &&
        typeof n.summary === "string" &&
        (n.next === undefined || str(n.next)) &&
        kinds.includes(n.kind),
      n.id + " 正文",
    )
    if (!reader)
      check(
        n.kind === "project"
          ? n.parentId === null && n.projectId === n.id
          : catalog && n.parentId === null
            ? n.projectId === null
            : p && p.projectId === n.projectId && kinds.indexOf(p.kind) < kinds.indexOf(n.kind),
        n.id + " 上级",
      )
    check(role(n.roleId, n.projectId), n.id + " 负责人")
    if (d.studyTitle) {
      if (!reader) check(str(n.form) && localPage(n.article), n.id + " 试读原文")
      check(
        Array.isArray(n.relatedIds) &&
          n.relatedIds.every((id) => id !== n.id && nodes.has(id)) &&
          new Set(n.relatedIds).size === n.relatedIds.length,
        n.id + " 关联条目",
      )
    }
    const ids = n.materialIds
    check(
      ids === undefined ||
        (Array.isArray(ids) &&
          new Set(ids).size === ids.length &&
          ids.every((id) => materials.has(id))),
      n.id + " 材料",
    )
  }
  for (const m of d.materials) {
    check(
      m.kind === "material" &&
        str(m.title) &&
        str(m.source) &&
        str(m.version) &&
        str(m.text) &&
        (m.excerpt === undefined || typeof m.excerpt === "boolean"),
      m.sourceId + " 出处",
    )
    check(
      (catalog || m.projectId) &&
        m.questionId &&
        question(m.questionId) &&
        nodes.get(m.questionId)?.projectId === m.projectId &&
        role(m.roleId, m.projectId),
      m.sourceId + " 原问题或角色",
    )
  }
  const pairs = new Set<string>()
  for (const r of d.relations ?? []) {
    check(obj(r) && project(r.projectId) && str(r.detail) && str(r.source), "关系来源")
    let key: string
    if (r.kind === "participates") {
      const node = nodes.get(r.nodeId)
      check(
        node && node.parentId === null && node.projectId === null && node.kind !== "project",
        r.projectId + " 参与对象",
      )
      key = JSON.stringify([r.projectId, "node", r.nodeId])
    } else {
      check(
        (r.kind === "uses" || r.kind === "considering") &&
          materials.has(r.materialId) &&
          materials.get(r.materialId)!.projectId !== r.projectId,
        r.projectId + " 外部材料",
      )
      key = JSON.stringify([r.projectId, "material", r.materialId])
    }
    check(!pairs.has(key), "重复或冲突的关系 " + key)
    pairs.add(key)
  }
  if (catalog)
    for (const n of d.nodes) {
      if (n.previewIds === undefined) continue
      const ids = new Set(entriesAt(d, n.id).map((x) => x.id))
      check(
        Array.isArray(n.previewIds) &&
          new Set(n.previewIds).size === n.previewIds.length &&
          n.previewIds.every((id) => ids.has(id)),
        n.id + " 预览入口",
      )
    }
  for (const e of d.events) {
    check(
      reader
        ? e.reader &&
            validOrigin(e.reader.at) &&
            e.reader.at.path === nodes.get(e.questionId)?.reader?.at.path &&
            (e.reader.missingReferences === undefined ||
              (Array.isArray(e.reader.missingReferences) &&
                e.reader.missingReferences.every(str))) &&
            e.source === sourceRange(e.reader.at) &&
            e.id.startsWith(e.questionId + "#") &&
            identifier(e.id.slice(e.questionId.length + 1))
        : e.reader === undefined,
      e.id + " 事件原文",
      e.reader?.at,
    )
    check(
      (!catalog || str(e.source)) &&
        question(e.questionId) &&
        nodes.get(e.questionId)?.projectId === e.projectId &&
        Number.isSafeInteger(e.period) &&
        e.period > 0 &&
        str(e.title) &&
        str(e.detail),
      e.id + " 事件",
      e.reader?.at,
    )
    check(Array.isArray(e.previous), e.id + " previous")
    const seen = new Set<string>()
    for (const link of e.previous) {
      check(
        obj(link) &&
          ["reference", "continues"].includes(link.relation) &&
          !seen.has(reader ? link.relation + ":" + link.id : link.id) &&
          link.id !== e.id &&
          events.has(link.id) &&
          (link.relation === "reference" || events.get(link.id)!.period < e.period),
        e.id + " 前序关系",
        e.reader?.at,
      )
      seen.add(reader ? link.relation + ":" + link.id : link.id)
    }
  }
  const i = d.initial
  check(
    obj(i) &&
      (i.roleId === undefined ? catalog : roles.has(i.roleId)) &&
      (i.questionId === undefined ? catalog : question(i.questionId)) &&
      (i.materialId === undefined ? catalog : materials.has(i.materialId)) &&
      str(i.boardId),
    "initial",
  )
  return d
}

export function buildIndex(data: ResearchData) {
  const nodes = index(data.nodes, "id", "nodes")
  const materials = index(data.materials, "sourceId", "materials")
  const events = [...data.events].sort((a, b) => a.period - b.period)
  const byEvent = index(events, "id", "events")
  const links = events.flatMap((to) =>
    to.previous.map((p) => ({ from: byEvent.get(p.id)!, to, relation: p.relation })),
  )
  function path(n: ResearchNode) {
    const chain = [n]
    while (n.parentId !== null) {
      n = nodes.get(n.parentId)!
      chain.push(n)
    }
    return chain.reverse()
  }
  function nodeClip(n: ResearchNode): Clip {
    return {
      kind: "node",
      sourceId: n.id,
      projectId: n.projectId,
      title: n.title,
      text: [
        data.studyTitle && !data.reader && "试读方案 · " + n.form + " · 归属待定",
        n.status === "proposal" && "提议 · 尚未立项",
        n.summary,
        n.next && "下一步 · " + n.next,
      ]
        .filter(Boolean)
        .join("\n"),
      source:
        n.source ??
        path(n)
          .map((x) => x.title)
          .join(" ／ "),
      version: data.version,
      ...(n.roleId ? { roleId: n.roleId } : {}),
      ...(n.kind === "question" ? { questionId: n.id } : {}),
    }
  }
  function eventClip(e: Progress): Clip {
    const q = nodeClip(nodes.get(e.questionId)!)
    return {
      ...q,
      kind: "event",
      sourceId: e.id,
      title: e.title,
      text: e.detail,
      source: e.source ?? q.source + " ／ 时段 " + e.period + " ／ " + e.id,
    }
  }
  return {
    data,
    nodes,
    materials,
    events,
    byEvent,
    links,
    path,
    nodeClip,
    eventClip,
  }
}
export type Catalog = ReturnType<typeof buildIndex>
