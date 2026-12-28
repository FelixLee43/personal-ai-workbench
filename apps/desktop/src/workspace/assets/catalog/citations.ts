import type { AssetCitation, AssetIssue, AssetNode, StudyStamp } from "../contracts"
import {
  distinct,
  fail,
  fields,
  flag,
  line,
  list,
  object,
  oneOf,
  optional,
  sha256,
  string,
  text,
} from "./fields"

export const readStamps = list(
  fields<StudyStamp>({
    id: text,
    title: text,
    path: text,
    navigation: flag,
    sha256,
    originalSha256: optional(sha256),
    reviewSha256: optional(sha256),
  }),
)

const reviewStudy = fields({ name: text, path: text, navigation: flag })
const linkFields = fields({
  datasetId: text,
  studyRoot: text,
  studies: object,
  records: list(
    fields({
      studyId: text,
      path: text,
      anchor: string,
      targets: distinct,
      mentions: list(
        fields({
          kind: oneOf("link", "uses", "considering"),
          description: text,
          line,
        }),
      ),
    }),
  ),
})

function matchStudy(stamp?: StudyStamp): AssetCitation["match"] {
  if (!stamp) return "missing"
  if (stamp.sha256 === stamp.reviewSha256) return "exact"
  if (stamp.sha256 === stamp.originalSha256) return "source"
  return "changed"
}

function add(index: Map<string, AssetCitation[]>, key: string, citation: AssetCitation) {
  const rows = index.get(key)
  if (rows) rows.push(citation)
  else index.set(key, [citation])
}

export function readCitations(
  value: unknown,
  stamps: readonly StudyStamp[],
  nodes: ReadonlyMap<string, AssetNode>,
  diagnostics: AssetIssue[],
) {
  // The review has its own dataset, page paths and rewritten links. Join by study ID only.
  const { studies, records } = linkFields(value, "links")
  const names = new Map<string, string>()
  for (const [id, study] of Object.entries(studies)) {
    text(id, "links.studies 研究标识")
    names.set(id, reviewStudy(study, `links.studies[${id}]`).name)
  }
  const current = new Map<string, StudyStamp>()
  for (const stamp of stamps) {
    if (current.has(stamp.id)) fail("duplicate_study", "当前研究标识重复", stamp.id)
    current.set(stamp.id, stamp)
  }

  const byStudy = new Map<string, AssetCitation[]>()
  const byTarget = new Map<string, AssetCitation[]>()
  const citations = records.map((record, i): AssetCitation => {
    const { studyId, targets } = record
    const name = names.get(studyId)
    if (!name) fail("unknown_study", `links.records[${i}] 的研究未在反查表登记`, studyId)
    if (!record.mentions.length) fail("empty_mentions", `links.records[${i}] 缺少提及`, studyId)
    const stamp = current.get(studyId)
    const match = matchStudy(stamp)
    if (!byStudy.has(studyId) && (match === "changed" || match === "missing")) {
      diagnostics.push({
        severity: "warning",
        code: `study_${match}`,
        message:
          match === "changed" ? "研究版本待核，保留反查记录" : "当前资料集缺少研究，保留反查记录",
        key: studyId,
      })
    }

    const citation = { ...record, studyTitle: stamp?.title ?? name, match }
    add(byStudy, studyId, citation)
    for (const key of targets) {
      const target = nodes.get(key)
      if (target?.kind !== "asset" && target?.kind !== "material")
        fail("invalid_target", `links.records[${i}] 的直接目标不存在或不是资产、材料`, key)
      add(byTarget, key, citation)
    }
    return citation
  })
  return { citations, byStudy, byTarget }
}
