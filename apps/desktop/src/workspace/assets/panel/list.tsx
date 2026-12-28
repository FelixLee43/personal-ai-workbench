import { ChevronDown, ChevronRight, FileText, Folder, ArrowUpRight, Box } from "lucide-react"
import { kinds, Mentions } from "./details"
import { ancestors, expandable, label } from "./navigation"
import type { AssetCatalog, AssetCitation, AssetHit, AssetNode } from "../contracts"

const fields = {
  id: "编号",
  name: "名称",
  shortName: "简称",
  alias: "旧名",
  heading: "标题",
  path: "路径",
  scope: "用途",
  category: "分类",
  relation: "关系",
  version: "版本",
  filter: "筛选",
}
const icons = {
  category: Folder,
  group: Folder,
  asset: Box,
  material: FileText,
  reference: ArrowUpRight,
}
type ListProps = {
  catalog: AssetCatalog
  selected: string
  select(key: string): void
}

function Name({ node }: { node: AssetNode }) {
  const Icon = icons[node.kind]
  return (
    <>
      <Icon aria-hidden="true" />
      <span>
        {node.kind === "asset" && <b>{node.key} </b>}
        {node.kind === "reference" && (
          <b>
            {node.relation} · {node.target}{" "}
          </b>
        )}
        {node.name}
      </span>
    </>
  )
}

export function Directory({
  catalog,
  expanded,
  selected,
  select,
  toggle,
}: ListProps & { expanded: string[]; toggle(key: string): void }) {
  const open = new Set(expanded)
  function rows(keys: readonly string[], level: number): React.ReactNode {
    return keys.map((key) => {
      const node = catalog.nodes.get(key)!
      const branch = expandable(node)
      const shown = branch && open.has(key)
      return (
        <li key={key}>
          <div className="ap-row" data-kind={node.kind} style={{ paddingLeft: level * 10 }}>
            {branch ? (
              <button
                type="button"
                className="ap-toggle"
                aria-expanded={shown}
                aria-label={(shown ? "收起 " : "展开 ") + label(node)}
                onClick={() => toggle(key)}
              >
                {shown ? <ChevronDown /> : <ChevronRight />}
              </button>
            ) : (
              <span className="ap-toggle" />
            )}
            <button
              type="button"
              className="ap-pick"
              data-asset-drag={
                ["asset", "material", "reference"].includes(node.kind) ? node.key : undefined
              }
              aria-current={selected === key ? "true" : undefined}
              title={kinds[node.kind] + " · " + label(node)}
              onClick={() => select(key)}
            >
              <Name node={node} />
              {branch && <small>{node.children.length}</small>}
            </button>
          </div>
          {shown && <ul>{rows(node.children, level + 1)}</ul>}
        </li>
      )
    })
  }
  return <ul aria-label="资产目录">{rows(catalog.roots, 0)}</ul>
}

export function Results({
  catalog,
  hits,
  selected,
  select,
  studyId,
  unmatched,
  showResolution,
}: ListProps & {
  hits: readonly AssetHit[]
  studyId?: string
  unmatched: AssetCitation[]
  showResolution?: boolean
}) {
  return (
    <>
      {!hits.length && <p className="ap-empty">没有符合条件的目录项。可清空筛选后查看全部分类。</p>}
      {hits.map((hit) => {
        const n = catalog.nodes.get(hit.key)!
        const path = ancestors(catalog, hit.key)
        const asset = path.filter((p) => p.kind === "asset").at(-1)
        return (
          <button
            type="button"
            className="ap-hit"
            data-asset-drag={
              ["asset", "material", "reference"].includes(n.kind) ? n.key : undefined
            }
            key={hit.key}
            aria-current={selected === hit.key ? "true" : undefined}
            onClick={() => select(hit.key)}
          >
            <span className="ap-hit-name" data-kind={n.kind}>
              <Name node={n} />
            </span>
            <small>{[path[0]?.name, asset?.key, kinds[n.kind]].filter(Boolean).join(" · ")}</small>
            {(hit.field !== "filter" || hit.excerpt) && (
              <span className="ap-reason">
                <b>{fields[hit.field]}</b> {hit.excerpt}
              </span>
            )}
            {studyId &&
              catalog.byTarget
                .get(hit.key)
                ?.filter((c) => c.studyId === studyId)
                .map((c, i) => <Mentions key={i} citation={c} brief />)}
          </button>
        )
      })}
      {!!unmatched.length && (
        <section className="ap-unmatched">
          <h3>
            本篇另有 {unmatched.length} {showResolution ? "条材料或待核引用" : "条未匹配引用"}
          </h3>
          {unmatched.map((c, i) => (
            <div key={i}>
              {showResolution && (
                <b>
                  {c.resolution === "identified"
                    ? "已识别材料"
                    : c.resolution === "invalid-anchor"
                      ? "锚点失效"
                      : c.resolution === "ambiguous"
                        ? "多个候选"
                        : "尚未匹配"}
                  {!!c.candidateAssets?.length && " · 检索候选 " + c.candidateAssets.join("、")}
                </b>
              )}
              <Mentions citation={c} brief />
              <small>
                {c.path}
                {c.anchor && " · " + c.anchor}
              </small>
            </div>
          ))}
        </section>
      )}
    </>
  )
}
