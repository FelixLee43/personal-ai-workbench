import { hasErrors, validId } from "../contracts"
import type {
  BuildIndex,
  Declaration,
  DeclaredRelation,
  Diagnostic,
  IndexedEvent,
  Origin,
  Page,
  ResearchRecord,
} from "../contracts"
import { checkGraph } from "./order"
import { collectReferences } from "./references"

export const buildIndex: BuildIndex = ({ root, guide, pages, version }) => {
  const diagnostics: Diagnostic[] = []
  function error(code: string, message: string, at: Origin, other?: Origin) {
    diagnostics.push({
      stage: "index",
      severity: "error",
      code,
      message,
      at,
      ...(other && { related: [other] }),
    })
  }

  const byPath = new Map<string, Page>()
  const studies = new Map<string, Declaration>()
  const groups = new Set(guide.groups)
  const events = new Map<string, IndexedEvent>()
  // Path order is for reproducible enumeration only. Resolve all forward
  // references after collecting identities, including explicit navigation pages.
  const sorted = [...pages].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  for (const page of sorted) {
    const { path, study } = page
    const previous = byPath.get(path)
    if (previous) {
      const top = { path, line: 1, endLine: 1 }
      error("duplicate_path", `重复的文档路径 ${path}`, study?.at ?? top, previous.study?.at ?? top)
    } else byPath.set(path, page)
    if (!study) continue
    const { id, at } = study
    const first = studies.get(id)
    if (!validId(id)) error("invalid_id", `无效的研究标识 ${id}`, at)
    if (first) error("duplicate_id", `重复的研究标识 ${id}`, at, first.at)
    else studies.set(id, study)
    if (study.navigation) groups.add(id)

    for (const event of study.events ?? []) {
      const prior = events.get(event.id)
      if (!event.id.startsWith(id + "#") || !validId(event.id.slice(id.length + 1)))
        error("invalid_event_id", `事件标识 ${event.id} 不符合 ${id}#局部标识 的格式`, event.at)
      if (prior) error("duplicate_event", `重复的事件标识 ${event.id}`, event.at, prior.at)
      else
        events.set(event.id, {
          ...event,
          at: { ...event.at },
          continues: [...event.continues],
          references: [...event.references],
          studyId: id,
          order: 1,
        })
    }
  }
  // Ambiguous identities cannot be used to check edges.
  if (hasErrors(diagnostics)) return { value: null, diagnostics }

  checkGraph(studies, (s) => (s.parent == null ? [] : [s.parent]), "parent", diagnostics)
  const records: ResearchRecord[] = []
  const relations: DeclaredRelation[] = []
  for (const { title, summary, study } of sorted) {
    if (!study) continue
    const { id, at, short, form, owner, parent = null } = study
    const grouped = parent !== null && groups.has(parent)
    const navigation = groups.has(id)
    if (navigation && parent !== null && !grouped && studies.has(parent))
      error(
        "navigation_parent",
        `导航组 ${id} 不能以研究 ${parent} 为学术上级`,
        at,
        studies.get(parent)?.at,
      )
    if (navigation && study.events?.length)
      error("navigation_event", `导航组 ${id} 不能作为研究事件的归属`, study.events[0].at, at)
    records.push({
      id,
      title,
      summary,
      ...(short !== undefined && { short }),
      ...(form !== undefined && { form }),
      ...(owner !== undefined && { owner }),
      proposal: study.proposal ?? false,
      navigation,
      parentId: grouped ? null : parent,
      groupIds: grouped ? [parent] : [],
      at: { ...at },
    })
    for (const kind of ["participates", "uses", "considering"] as const) {
      for (const { target, detail } of study[kind] ?? []) {
        // Material locators are opaque. Only a participant names a research object.
        if (kind === "participates") {
          if (!studies.has(target))
            error("missing_participant", `找不到 ${id} 声明的参与方 ${target}`, at)
          else if (groups.has(target))
            error(
              "navigation_participant",
              `参与方 ${target} 是导航分组`,
              at,
              studies.get(target)?.at,
            )
        }
        relations.push({ fromId: id, kind, target, detail, at: { ...at } })
      }
    }
  }

  const orders = checkGraph(events, (e) => e.continues, "event", diagnostics)
  for (const event of events.values()) {
    event.order = orders.get(event.id)!
    for (const key of event.references) {
      if (!events.has(key))
        diagnostics.push({
          stage: "index",
          severity: "warning",
          code: "missing_event_reference",
          message: `找不到 ${event.id} 引用的旁证事件 ${key}`,
          at: event.at,
        })
    }
  }
  const references = collectReferences(byPath, diagnostics)
  if (hasErrors(diagnostics)) return { value: null, diagnostics }
  return {
    value: {
      root,
      datasetId: guide.datasetId,
      title: guide.title,
      version,
      records,
      references,
      relations,
      events: [...events.values()],
    },
    diagnostics,
  }
}
