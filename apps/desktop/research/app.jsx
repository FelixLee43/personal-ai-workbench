import { paperLinks, nativeCitations } from "./paper-links.mjs"
import { createRoot } from "react-dom/client"
import { installBar } from "./WorkbenchBar"
import { invoke, Channel } from "@tauri-apps/api/core"
import "katex/dist/katex.min.css"
import "../src/style.css"
import "../src/conversations.css"
import { OfflineTrial } from "../src/workspace/assets/workbench/offline"
import { connectAssets } from "../src/workspace/assets/workbench"
import { researchEdition, localOptions } from "../src/workspace/assets/workbench/research"
import { readAssetCatalog } from "../src/workspace/assets/catalog"
import { createAssetSearch } from "../src/workspace/assets/search"
import { AssetPanel } from "../src/workspace/assets/panel"
import { Packs, Reading } from "installed/reading.jsx"
import { wire, sliceChapter } from "installed/enrich.mjs"
import { LiveStudy, liveRole } from "../src/workspace/study/live"
import "installed/joint.css"
import "./desktop.css"
import { checkWindow } from "./check"
import { teamPanel } from "./TeamPane"
import { Evidence } from "./Evidence"
import { paperPanel } from "./Papers"
import { paperLookup } from "./library-lookup.mjs"
import { importButton } from "./ImportPdf"

const root = createRoot(document.getElementById("root"))
async function researchRequest(action, id) {
  if (sample?.local) {
    const res = await fetch("/api", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Workbench": "local" },
      body: JSON.stringify(action),
    })
    if (res.ok && action.kind === "library_pdf") {
      return {
        bytes: new Uint8Array(await res.arrayBuffer()),
        sha256: res.headers.get("X-Content-SHA256"),
      }
    }
    const result = await res.json()
    if (!res.ok || result.error) throw Error(result.error || "本地服务未响应")
    if (action.kind === "library_metadata")
      window.dispatchEvent(new CustomEvent("wb:metadata", { detail: result.value }))
    return result.value
  }
  const response = JSON.parse(
    await invoke("project_request", { body: JSON.stringify({ action, id }) }),
  )
  if (response.error) throw Error(response.error)
  if (action.kind === "library_metadata")
    window.dispatchEvent(new CustomEvent("wb:metadata", { detail: response.value }))
  if (["library_pdf", "desk_snapshot"].includes(action.kind) && response.value?.ticket) {
    const { ticket, byteLength, sha256 } = response.value
    try {
      const bytes = new Uint8Array(byteLength)
      let offset = 0
      while (offset < byteLength) {
        const part = new Uint8Array(await invoke("research_bytes", { ticket, offset }))
        if (!part.length) throw Error("原文数据未传完")
        bytes.set(part, offset)
        offset += part.length
      }
      if (action.kind === "desk_snapshot")
        return {
          generation: response.value.generation,
          data: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
        }
      return { bytes, sha256 }
    } finally {
      await researchRequest({ kind: "library_release", ticket }).catch(() => {})
    }
  }
  return response.value
}
const sample = typeof __WORKBENCH_SAMPLE__ === "undefined" ? null : __WORKBENCH_SAMPLE__
function close() {
  if (!sample) return invoke("research_close", { report: null })
  window.dispatchEvent(new Event("pagehide"))
  root.render(
    <main className="research-error">
      工作台已关闭。<a href="./">重新打开</a>
    </main>,
  )
}

let checking = false
const runtime = {}
let wanted = 0,
  loading = false
function status(note) {
  window.dispatchEvent(new CustomEvent("wb:source-status", { detail: note }))
}
async function nextEdition(generation) {
  wanted = Math.max(generation, wanted)
  if (loading || wanted <= runtime.generation) return
  loading = true
  try {
    while (wanted > runtime.generation) {
      // Keep modal metadata and PDF note edits intact. A later save can
      // supersede a pending refresh while the editor stays open.
      while (document.querySelector(".wp-metadata-dialog,.pr-editor,.wp-collection-dialog"))
        await new Promise((r) => setTimeout(r, 350))
      const next = await researchRequest({ kind: "desk_snapshot" })
      if (next.generation < wanted) continue
      await open({ ...runtime.raw, ...next }, true)
      status(next.data.pendingSources ? "正文已更新，部分关联待核" : "")
    }
  } catch (e) {
    status(e.message)
  } finally {
    loading = false
  }
}
async function open(input, updating = false) {
  const raw =
    input ??
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await invoke("research_input")))
  if (!updating) {
    runtime.raw = { ...raw, data: undefined }
    runtime.generation = raw.generation ?? 0
    wanted = runtime.generation
  }
  const { data, check, project } = raw
  checking = !!check
  if (raw.resident && !updating)
    window.researchDesk = {
      request: researchRequest,
      slot: raw.slot,
      blank: raw.blank === true,
      version: raw.version,
      preferences: raw.preferences,
      startup: raw.startup,
    }
  const study = await researchEdition(data.sources)
  if (sample?.local) {
    window.localWorkbench = { request: researchRequest, created: input.created }
    study.data.roles.push({
      id: "local-codex",
      name: "Codex · 临时对话",
      projectId: null,
      access: "mock",
    })
  }
  if (study.book.version !== data.source.version || study.book.datasetId !== data.source.datasetId)
    throw Error("正文与资产关联版本不同")
  const extensions = {
    Packages: Packs,
    Reading,
    Evidence: ({ rows }) => (
      <Evidence
        rows={rows.map((row) => ({ ...row, index: assets.value.catalog.citations.indexOf(row) }))}
        request={project ? researchRequest : null}
      />
    ),
  }
  function ResearchAssets(props) {
    return <AssetPanel {...props} extensions={extensions} />
  }
  const modules = wire(data, readAssetCatalog, createAssetSearch, ResearchAssets)
  const assets = await connectAssets(data.source, modules)
  if (!assets.value || assets.diagnostics.some((d) => d.severity === "error"))
    throw Error(assets.diagnostics[0]?.message ?? "未通过研究反查核对")
  const reference = (key) => {
    const n = assets.value.catalog.nodes.get(key)
    if (
      n?.kind === "reference" &&
      n.target !== key &&
      assets.value.catalog.nodes.get(n.target)?.kind === "asset"
    )
      return reference(n.target)
    if (n?.kind === "material") {
      const lineage = assets.value.catalog.paths.get(key) ?? []
      const parent = lineage
        .map((id) => assets.value.catalog.nodes.get(id))
        .findLast((m) => m.kind === "asset")
      return {
        sourceId: "material:" + key,
        kind: "material",
        projectId: null,
        title: n.name,
        source: [parent?.key, n.openMode === "locate" ? "仅定位" : "资料目录"]
          .filter(Boolean)
          .join(" · "),
        version: data.counts.assetEdition,
        text: [
          n.scope,
          n.openMode === "locate" ? "仅定位" : "材料位置",
          n.path + (n.anchor ? "#" + n.anchor : ""),
        ]
          .filter(Boolean)
          .join("\n"),
      }
    }
    if (n?.kind !== "asset") return
    return {
      sourceId: "asset:" + key,
      kind: "material",
      projectId: null,
      title: key + " " + n.name,
      source: n.edition + " · " + n.reading.anchor,
      version: data.counts.assetEdition,
      text: [
        n.scope,
        "技术正文 · " + n.reading.document,
        "查阅 · " + n.reading.view + "#" + n.reading.anchor,
      ].join("\n"),
    }
  }
  if (data.papers?.library) {
    if (sample?.local)
      data.papers.projects = study.data.nodes
        .filter((n) => data.localIds.includes(n.id))
        .map((n) => ({ id: n.id, title: n.title }))
    if (raw.resident)
      Object.assign(window.researchDesk, paperLinks(data.papers, researchRequest), {
        citations: nativeCitations,
      })
    const update = ({ detail: { item, file } }) => {
      if (!item?.id) return
      const { library, pdfs, articles } = data.papers
      const i = library.items.findIndex((old) => old.id === item.id)
      if (i >= 0) {
        if ((item.revision ?? 0) > (library.items[i].revision ?? 0)) library.items[i] = item
      } else if (file?.itemId === item.id) {
        library.items.push(item)
        library.files.push(file)
        pdfs[file.id] = file
        articles[item.id] = []
      }
    }
    runtime.dispose?.()
    runtime.dispose = () => {
      window.removeEventListener("wb:metadata", update)
      window.removeEventListener("wb:library-added", update)
      Papers?.dispose?.()
    }
    window.addEventListener("wb:metadata", update)
    window.addEventListener("wb:library-added", update)
  }
  const Papers =
    data.papers &&
    paperPanel(
      data.papers,
      assets.value.catalog,
      raw.resident || sample?.local ? researchRequest : null,
      reference,
      raw.resident || sample?.local ? importButton(researchRequest) : null,
    )
  const paperTarget = (clip) => {
    if (!data.papers) return
    const [key, page] = clip.sourceId.slice(6).split("@")
    const { library, aliases, pdfs } = data.papers
    const old = aliases && Object.hasOwn(aliases, key)
    const id = old ? aliases[key] : key
    const file = pdfs[id]
    if (
      !file &&
      !page &&
      library?.items.some((item) => item.id === id) &&
      (old || clip.version === id)
    )
      return id
    if (!file || (page && (!/^\d+$/.test(page) || Number(page) < 1 || Number(page) > file.pages)))
      return
    if (!old && clip.version !== file.sha256 && clip.version !== assets.value.catalog.version)
      return
    const area =
      clip.paperRect ??
      clip.text
        .match(/PDF 原坐标 \[([\d., -]+)\]/)?.[1]
        .split(",")
        .map(Number)
    return (
      id +
      (page ? "@" + page : "") +
      (page && area?.length === 4 && area.every(Number.isFinite) ? "@" + area.join(",") : "")
    )
  }
  let live, conversation, verifyReader
  if (project) {
    const request = researchRequest
    const readAsset = (id, offset) => {
      const n = assets.value.catalog.nodes.get(id)
      if (n?.kind !== "asset" || !Number.isSafeInteger(offset) || offset < 0)
        return { title: "未找到此项", payload: null }
      const text = Array.from(sliceChapter(data.docs[n.reading.document], n))
      if (offset >= text.length) return { title: "无此段", payload: null }
      return {
        title: n.key + " " + n.name,
        payload: JSON.stringify({
          asset: n.key,
          title: n.name,
          edition: n.edition,
          offset,
          next: offset + 3000 < text.length ? offset + 3000 : null,
          text: text.slice(offset, offset + 3000).join(""),
        }),
      }
    }
    const session = updating ? runtime.session : await request({ kind: "study_open" })
    runtime.session = session
    runtime.catalog = assets.value.catalog
    runtime.readAsset = readAsset
    runtime.readPaper = raw.resident ? paperLookup(data.papers, request) : undefined
    if (session.members)
      conversation = runtime.conversation ??= teamPanel(
        session.members,
        request,
        new Proxy({}, { get: (_, k) => runtime.catalog[k] }),
      )
    live = runtime.live ??= new LiveStudy(
      session,
      request,
      (...args) => runtime.readAsset(...args),
      raw.resident ? (q) => runtime.readPaper(q) : undefined,
    )
    if (!updating && (raw.resident || check)) {
      const queries = new Channel()
      queries.onmessage = async (frame) => {
        const q = JSON.parse(frame)
        if (q.event === "sources") {
          void nextEdition(q.generation)
          return
        }
        if (q.event === "source-status") {
          status(q.note)
          return
        }
        if (q.event === "preferences") {
          window.researchDesk.preferences = q.value
          window.dispatchEvent(new CustomEvent("wb:preferences", { detail: q.value }))
          return
        }
        if (["collections", "annotations", "metadata", "library-added"].includes(q.event)) {
          window.dispatchEvent(new CustomEvent("wb:" + q.event, { detail: q }))
          return
        }
        if (["boards", "draft", "transfer"].includes(q.event)) {
          window.dispatchEvent(new CustomEvent("wb:" + q.event, { detail: q }))
          return
        }
        if (q.event === "sync") {
          window.dispatchEvent(new CustomEvent("wb:team", { detail: q }))
          return
        }
        let result
        try {
          result = await live.query(q)
        } catch (e) {
          result = { title: e.message, payload: null }
        }
        await request({ kind: "desk_reply", id: q.id, result })
        verifyReader?.()
      }
      await invoke("research_bind", { queries })
    }
    study.data.roles = runtime.roles ??= [
      {
        id: liveRole,
        name: "临时对话",
        projectId: null,
        access: "study",
      },
      ...(session.members ?? []).map((m) => ({
        id: "team:" + m.id,
        name: m.title,
        projectId: null,
        access: "team",
      })),
    ]
    study.data.initial.roleId = liveRole
  }
  runtime.generation = raw.generation ?? 0
  window.researchHeader = installBar(
    data,
    study,
    sample?.local
      ? async (fields) => {
          const result = await researchRequest({ kind: "project_create", ...fields })
          await open({ data: result.data, created: result.id }, true)
        }
      : undefined,
  )
  const options = localOptions(study.data, !!sample)
  root.render(
    <>
      <main className="research-window">
        <OfflineTrial
          study={study}
          conversation={conversation}
          live={live}
          assets={{ ...assets.value, reference, Papers, paperTarget }}
          {...options}
          trialId={
            sample?.local
              ? "project-personal"
              : (project ? "project-" : "desktop-") + data.editionId
          }
          stableProfile={!!raw.resident || !!sample?.local}
          previousEdition={raw.previousEdition}
          close={close}
        />
      </main>
    </>,
  )
  if (check) {
    const report = await checkWindow(check, data.counts, project)
    if (project) {
      const complete = new Promise((resolve) => {
        let count = 0
        verifyReader = () => {
          if (++count === 3) resolve()
        }
      })
      await researchRequest({ kind: "check_reader" })
      await complete
    }
    await invoke("research_close", { report: JSON.stringify(report) })
  }
  if (raw.resident && !updating) await invoke("research_ready")
}
async function start() {
  if (sample?.local) return open({ data: await researchRequest({ kind: "local_open" }) })
  return open(sample ? { data: sample, project: false } : undefined)
}
start().catch((e) => {
  const message = String(e.message ?? e).slice(0, 220)
  root.render(
    <main role="alert" className="research-error">
      <h2>本次资料加载失败</h2>
      <p>{message}</p>
      <button onClick={close}>关闭</button>
    </main>,
  )
  if (checking)
    invoke("research_close", { report: JSON.stringify({ error: message }) }).catch(() => {})
})
