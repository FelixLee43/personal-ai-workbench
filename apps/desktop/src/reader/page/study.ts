import { eventKey, validId } from "../contracts"
import type {
  Declaration,
  EventInput,
  Heading,
  LegacyEvent,
  Origin,
  PageEvent,
  StudyInput,
} from "../contracts"

export type Section = { heading: Heading; paragraph?: { detail: string; at: Origin } }
type ErrorAt = (code: string, message: string, at: Origin, related?: Origin[]) => void
type Metadata = Omit<StudyInput, "events">

function record(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}
const nonempty = (v: unknown) => typeof v === "string" && v.trim().length > 0
const flag = (v: unknown) => typeof v === "boolean"

function claims(v: unknown, target: (value: unknown) => boolean) {
  return (
    Array.isArray(v) &&
    v.every(
      (c) => record(c) && Object.keys(c).length === 2 && target(c.target) && nonempty(c.detail),
    )
  )
}

// Only contract fields may cross the JSON boundary. In particular, an input
// cannot supply its own origin or silently misspell a relationship.
const fields: Record<keyof Metadata, (v: unknown) => boolean> = {
  id: validId,
  short: nonempty,
  form: nonempty,
  parent: (v) => v === null || validId(v),
  navigation: flag,
  proposal: flag,
  owner: nonempty,
  participates: (v) => claims(v, validId),
  uses: (v) => claims(v, nonempty),
  considering: (v) => claims(v, nonempty),
}

function metadata(data: Record<string, unknown>, at: Origin, error: ErrorAt): data is Metadata {
  if (!Object.hasOwn(data, "id")) {
    error("invalid_study", "study 声明缺少 id", at)
    return false
  }
  let ok = true
  for (const [key, value] of Object.entries(data)) {
    if (!Object.hasOwn(fields, key) || !fields[key as keyof Metadata](value)) {
      error("invalid_study", `study 的 ${key} 字段不符合约定`, at)
      ok = false
    }
  }
  return ok
}

function eventRefs(v: unknown): v is string[] {
  return (
    Array.isArray(v) &&
    v.every((ref) => {
      if (typeof ref !== "string") return false
      const parts = ref.split("#")
      return parts.length <= 2 && parts.every(validId)
    })
  )
}

function legacy(v: unknown): v is LegacyEvent {
  return (
    Array.isArray(v) &&
    v.length === 5 &&
    validId(v[0]) &&
    Number.isFinite(v[1]) &&
    nonempty(v[2]) &&
    nonempty(v[3]) &&
    eventRefs(v[4])
  )
}

function anchored(v: unknown): v is EventInput {
  return (
    record(v) &&
    Object.keys(v).every((k) => ["id", "anchor", "continues", "references"].includes(k)) &&
    validId(v.id) &&
    Array.isArray(v.anchor) &&
    v.anchor.length > 0 &&
    v.anchor.every(nonempty) &&
    (v.continues === undefined || eventRefs(v.continues)) &&
    (v.references === undefined || eventRefs(v.references))
  )
}

function locate(event: EventInput, sections: Section[], at: Origin, error: ErrorAt) {
  const { anchor } = event
  const matches = sections.filter(
    ({ heading: { path } }) =>
      path.length >= anchor.length &&
      anchor.every((title, i) => title === path[path.length - anchor.length + i]),
  )
  const name = `事件 ${event.id} 的标题路径「${anchor.join(" › ")}」`
  if (!matches.length) {
    error("missing_anchor", `${name}未找到`, at)
    return
  }
  if (matches.length > 1) {
    error(
      "ambiguous_anchor",
      `${name}对应多个小节`,
      at,
      matches.map((s) => s.heading.at),
    )
    return
  }
  const { heading, paragraph } = matches[0]
  if (!paragraph) {
    error("missing_event_detail", `${name}下缺少说明段落`, heading.at, [at])
    return
  }
  return { title: heading.title, ...paragraph }
}

export function expandStudy(
  input: unknown,
  at: Origin,
  sections: Section[],
  error: ErrorAt,
): Declaration | undefined {
  if (!record(input)) {
    error("invalid_study", "study 声明必须是 JSON 对象", at)
    return
  }
  const { events, ...data } = input
  if (!metadata(data, at, error)) return
  const study: Declaration = { ...data, at }
  if (events === undefined) return study
  if (!Array.isArray(events)) {
    error("invalid_events", "study 的 events 必须是数组", at)
    return
  }

  const key = (ref: string) => (ref.includes("#") ? ref : eventKey(study.id, ref))
  const seen = new Map<string, Origin>()
  study.events = []
  for (const [i, event] of events.entries()) {
    let row: PageEvent
    if (legacy(event)) {
      // The old period is a display hint, never a predecessor.
      const [id, , title, detail, previous] = event
      row = { id: key(id), title, detail, at, continues: previous.map(key), references: [] }
    } else if (anchored(event)) {
      const source = locate(event, sections, at, error)
      if (!source) continue
      row = {
        id: key(event.id),
        ...source,
        continues: (event.continues ?? []).map(key),
        references: (event.references ?? []).map(key),
      }
    } else {
      error(
        "invalid_event",
        `第 ${i + 1} 个事件需要有效的旧式五元数组或局部 id、标题路径及事件引用`,
        at,
      )
      continue
    }
    const previous = seen.get(row.id)
    if (previous) error("duplicate_event", `事件 ${row.id} 重复声明`, row.at, [previous])
    else seen.set(row.id, row.at)
    study.events.push(row)
  }
  return study
}
