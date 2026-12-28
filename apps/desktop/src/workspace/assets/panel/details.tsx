import { useRef } from "react"
import { ArrowUpRight, BookOpen, ChevronRight, LocateFixed } from "lucide-react"
import type {
  AssetCatalog,
  AssetCitation,
  AssetEntry,
  AssetNode,
  AssetPanelProps,
} from "../contracts"
import { ancestors, label } from "./navigation"

export const kinds = {
  category: "分类",
  group: "分组",
  asset: "资产",
  material: "材料",
  reference: "转查",
}
const matches = {
  exact: "与反查文本一致",
  source: "与登记原稿一致",
  changed: "本页版本待核",
  missing: "当前无此研究",
}
const mentions = { link: "引用", uses: "明确取用", considering: "拟用" }

type Visit = (key: string) => void
type Props = Pick<AssetPanelProps, "catalog" | "openStudy" | "useAsset"> & {
  node: AssetNode
  reading?: import("react").ReactNode
  studyId?: string
  filtered: boolean
  visit: Visit
}

export function Mentions({
  citation: c,
  brief = false,
}: {
  citation: AssetCitation
  brief?: boolean
}) {
  return c.mentions.map((m, i) => (
    <span className="ap-mention" key={i}>
      <b data-kind={m.kind}>{mentions[m.kind]}</b>
      {m.description}
      {!brief && c.match === "exact" && <small> · 反查页第 {m.line} 行</small>}
    </span>
  ))
}

function Citations({ catalog, node, openStudy, studyId }: Props) {
  const records = catalog.byTarget.get(node.key) ?? []
  const here = records.filter((c) => c.studyId === studyId)
  const rest = records.filter((c) => c.studyId !== studyId)
  return (
    <section aria-label="研究反查" className="ap-research">
      <h3>
        研究反查 <small>{records.length} 条记录</small>
      </h3>
      {!records.length && <small>没有直接指向此项的研究记录。</small>}
      {[...here, ...rest].map((c, i) => (
        <div className="ap-citation" key={i}>
          <div className="ap-line">
            <strong>
              {c.studyId === studyId && "本篇 · "}
              {c.studyTitle}
            </strong>
            {c.match !== "missing" && !!c.studyId && (
              <button type="button" className="ap-action" onClick={() => openStudy(c.studyId)}>
                <BookOpen />
                回到正文
              </button>
            )}
          </div>
          <small data-match={c.match}>
            {c.studyId} · {matches[c.match]}
          </small>
          <Mentions citation={c} />
          <small>
            被引材料　{c.path}
            {c.anchor && " · 锚点 " + c.anchor}
          </small>
        </div>
      ))}
    </section>
  )
}

function Sources({ node: n }: { node: AssetEntry }) {
  const r = n.reading
  const headings = r.headings?.join(" › ")
  const related = n.related.filter((item) => item.path !== r.document || item.name !== "技术正文")
  return (
    <div className="ap-sources">
      <section aria-label="来源">
        <h3>
          来源 <small>仅显示登记位置</small>
        </h3>
        <strong>技术正文</strong>
        {r.name && <div>{r.name}</div>}
        {r.topic && r.topic !== headings && <small>{r.topic}</small>}
        <code>{r.document}</code>
        <small>
          视图 {r.view}
          {r.anchor && " · 锚点 " + r.anchor}
        </small>
        {headings && <div>{headings}</div>}
        <strong>原件</strong>
        <code>{n.path}</code>
        {n.sourceView && <small>来源视图　{n.sourceView}</small>}
        {!!n.headings.length && <div>{n.headings.join(" › ")}</div>}
        {related.map((item, i) => (
          <div key={i}>
            <strong>关联来源 · {item.name}</strong>
            <code>{item.path}</code>
          </div>
        ))}
      </section>
      <section aria-label="版本">
        <h3>
          版本 <small>当前 · {n.edition}</small>
        </h3>
        {!n.versions.length && <small>暂无历史版本记录。</small>}
        {n.versions.map((v, i) => (
          <div key={i} className="ap-version">
            <strong>
              {v.version} · {v.name}
            </strong>
            <div>{v.state}</div>
            <code>{v.path}</code>
          </div>
        ))}
      </section>
    </div>
  )
}

function Reference({
  node,
  catalog,
  visit,
}: {
  node: Extract<AssetNode, { kind: "reference" }>
  catalog: AssetCatalog
  visit: Visit
}) {
  const target = catalog.nodes.get(node.target)
  const root = catalog.paths.get(node.target)?.[0]
  return (
    <div className="ap-ref">
      <div className="ap-line">
        <span>
          {node.relation} · {target?.name ?? node.name}
        </span>
        <button
          type="button"
          className="ap-action"
          disabled={target?.kind !== "asset"}
          data-asset-drag={node.key}
          onClick={() => visit(node.target)}
        >
          <ArrowUpRight />
          转查 {node.target}
        </button>
      </div>
      <small>
        {root && catalog.nodes.get(root)?.name}
        {node.scope && " · " + node.scope}
      </small>
    </div>
  )
}

export function Details(props: Props) {
  const { catalog, node: n, visit, filtered } = props
  const parents = ancestors(catalog, n.key)
  const page = useRef<HTMLDivElement>(null)
  function locate(selector: string) {
    page.current?.querySelector(selector)?.scrollIntoView({ block: "start" })
  }
  return (
    <div className="ap-page" ref={page}>
      <div className="ap-trail">
        {parents.map((p) => (
          <span key={p.key}>
            <button type="button" onClick={() => visit(p.key)}>
              {label(p)}
            </button>
            <ChevronRight />
          </span>
        ))}
        <span>
          {kinds[n.kind]} · 目录第 {n.line} 行
        </span>
        {filtered && (
          <button type="button" className="ap-action" onClick={() => visit(n.key)}>
            <LocateFixed />
            在目录定位
          </button>
        )}
      </div>
      <h2 data-asset-drag={["asset", "material", "reference"].includes(n.kind) ? n.key : undefined}>
        {label(n)}
      </h2>
      {n.kind !== "reference" && n.scope && <p>{n.scope}</p>}
      {props.reading}
      {n.kind === "asset" && (
        <div className="ap-jumps">
          {props.useAsset && (
            <>
              <button type="button" onClick={() => props.useAsset?.(n.key, "board")}>
                放到面板
              </button>
              <button type="button" onClick={() => props.useAsset?.(n.key, "draft")}>
                附到对话草稿
              </button>
            </>
          )}
          {!!n.children.length && (
            <button type="button" onClick={() => locate(".ap-children")}>
              材料与关联 {n.children.length}
            </button>
          )}
          <button type="button" onClick={() => locate(".ap-research")}>
            研究反查 {catalog.byTarget.get(n.key)?.length ?? 0}
          </button>
          <button type="button" onClick={() => locate(".ap-sources")}>
            来源与版本
          </button>
        </div>
      )}
      {n.kind === "asset" && (
        <dl>
          <dt>当前状态</dt>
          <dd>{n.state}</dd>
          <dt>证据成熟度</dt>
          <dd>{n.maturity.join(" · ") || "未登记"}</dd>
          <dt>维护建议</dt>
          <dd>{n.maintenance}</dd>
          {n.subcategory && (
            <>
              <dt>子类</dt>
              <dd>{n.subcategory}</dd>
            </>
          )}
          {n.shortName && n.shortName !== n.name && (
            <>
              <dt>简称</dt>
              <dd>{n.shortName}</dd>
            </>
          )}
          {!!n.aliases.length && (
            <>
              <dt>旧名</dt>
              <dd>{n.aliases.join("、")}</dd>
            </>
          )}
        </dl>
      )}
      {n.kind === "material" && (
        <section aria-label="材料来源">
          <h3>
            材料来源 <small>{n.openMode === "locate" ? "仅定位" : "仅显示登记位置"}</small>
          </h3>
          <code>{n.path}</code>
          {n.sourceView && <small>来源视图　{n.sourceView}</small>}
          {!!n.headings?.length && <div>{n.headings.join(" › ")}</div>}
        </section>
      )}
      {n.kind === "reference" ? (
        <Reference node={n} catalog={catalog} visit={visit} />
      ) : (
        !!n.children.length && (
          <section aria-label="下级目录" className="ap-children">
            <h3>
              {n.kind === "asset" || n.kind === "material" ? "材料与关联" : "下级目录"}{" "}
              <small>{n.children.length} 项</small>
            </h3>
            {n.children.map((key) => {
              const child = catalog.nodes.get(key)!
              return child.kind === "reference" ? (
                <Reference key={key} node={child} catalog={catalog} visit={visit} />
              ) : (
                <button
                  type="button"
                  className="ap-child"
                  key={key}
                  data-asset-drag={["asset", "material"].includes(child.kind) ? key : undefined}
                  onClick={() => visit(key)}
                >
                  <small>{kinds[child.kind]}</small>
                  <span>{label(child)}</span>
                  <ChevronRight />
                </button>
              )
            })}
          </section>
        )
      )}
      {(n.kind === "asset" || n.kind === "material") && <Citations {...props} />}
      {n.kind === "asset" && <Sources node={n} />}
    </div>
  )
}
