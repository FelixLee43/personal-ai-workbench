import { useCallback, useState } from "react"
import type { Sources } from "../../../reader/contracts"
import type { Snapshot } from "../../api"
import { ResearchPane } from "../../research"
import {
  ChatPane as DefaultChatPane,
  createChatController,
  createWorkspaceStorage,
} from "../../session"
import { Workspace } from "../../shell"
import { WindowViews } from "../../shell/resume"
import {
  initialReadingState,
  type ReadingPosition,
  type ReadingSession,
  type ReadingState,
} from "../../study/contracts"
import { audience, edition, fourPanes, type Edition } from "../../study/pilotData"
import { ArticlePane } from "../../study/reading"
import { TimelinePane } from "../../study/timeline"
import { readingViews } from "../../study/views"
import type { AssetFeature, AssetInput, AssetModules, AssetResult } from "../contracts"
import { connectAssets } from "./index"

const Views = readingViews(ResearchPane, ArticlePane, TimelinePane)

// Both readers consume their own inputs. Never import a precomputed book or
// reverse index from the host, or open a path mentioned in either corpus.
export async function readTrial(sources: Sources, source: AssetInput, modules: AssetModules) {
  const study = await edition(sources)
  const { book } = study
  const assets: AssetResult<AssetFeature> =
    book.datasetId === source.datasetId && book.version === source.version
      ? await connectAssets(source, modules)
      : {
          value: null,
          diagnostics: [
            {
              severity: "error",
              code: "asset_study_mismatch",
              message: "本次研究副本与资产输入版本不匹配。",
            },
          ],
        }
  return { study, assets }
}

// A fresh preview id isolates this server run even if a loopback port is reused.
// WindowViews saves the layout on pagehide. Only board edits need a document
// revision, and only annotations / explicit sharing go into the reading state.
function trialStore(prefix: string, shared = false) {
  const desk = shared ? window.researchDesk : undefined
  const aliases = new Map<string, string>()
  const views = new WindowViews(
    prefix + "layout",
    desk ? (desk.blank ? "new" : (desk.startup ?? "restore")) : "default",
  )
  const { read, save, patch } = createWorkspaceStorage(async (action) => {
    const { key } = action
    const name = prefix + key
    const raw = localStorage.getItem(name)
    const previous: Snapshot = raw ? JSON.parse(raw) : { key, revision: 0, body: null }
    if (desk) {
      const { snapshot, aliases: redirects } = await desk.request({
        kind: "desk_board",
        op: action,
        legacy: action.kind === "read" ? previous : undefined,
      })
      for (const [old, id] of Object.entries(redirects as Record<string, string>))
        aliases.set(old, id)
      return snapshot
    }
    if (action.kind === "read") return previous
    if (action.kind !== "save" || action.base !== previous.revision) throw Error("stale")
    const next = { key, revision: action.base + 1, body: action.body }
    localStorage.setItem(name, JSON.stringify(next))
    return next
  })
  const name = prefix + "reading"
  let last = localStorage.getItem(name)
  let state: ReadingState = last ? JSON.parse(last) : initialReadingState()
  if (
    !Array.isArray(state.annotations) ||
    !Array.isArray(state.visibleBoards) ||
    !Array.isArray(state.delivered)
  )
    throw Error("试读记录格式不兼容，已停止写入。")
  return {
    views,
    storage: { read, save, ...(desk ? { patch, aliases } : {}) },
    state,
    update(change: Parameters<ReadingSession["update"]>[0]) {
      if (localStorage.getItem(name) !== last) throw Error("另一窗口已更新批注，请重新载入。")
      const next = change(state)
      if (next !== state) {
        const raw = JSON.stringify(next)
        localStorage.setItem(name, raw)
        last = raw
        state = next
      }
      return state
    },
  }
}

type Props = {
  study: Edition
  conversation?: typeof DefaultChatPane
  assets?: AssetFeature
  trialId: string
  stableProfile?: boolean
  previousEdition?: string
  arrangement?: ReadingSession["arrange"]
  access?: (
    boards: Parameters<NonNullable<ReadingSession["grantsFor"]>>[0],
    position: ReadingPosition | null,
  ) => ReadingSession["grants"]
  live?: ReadingSession["live"]
  close(): void
}

// Mount once per edition. Leave the book immutable, including when previewing
// a scratch edit. The optional revision writer belongs to the separate pilot.
export function OfflineTrial({
  study,
  assets,
  trialId,
  stableProfile,
  previousEdition,
  close,
  arrangement,
  access,
  live,
  conversation: ChatPane = DefaultChatPane,
}: Props) {
  const { data, book } = study
  const [store] = useState(() => {
    const key = `wb:asset-trial:1:${trialId}:${data.id}:${data.version}:`
    if (!stableProfile) return trialStore(key)
    // Older windows keyed everything by the entire research/asset edition.
    // Reuse a known profile in place. Do not duplicate its boards on every refresh.
    const pointer = "wb:profile:1:" + data.id
    const matches = (prefix: string) =>
      (prefix.startsWith("wb:asset-trial:1:project-") ||
        (!!window.localWorkbench && prefix.startsWith("wb:asset-trial:1:desktop-"))) &&
      prefix.includes(":" + data.id + ":") &&
      prefix.endsWith(":")
    const saved = localStorage.getItem(pointer)
    let prefix = saved && matches(saved) ? saved : key
    if (!saved && !localStorage.getItem(key + "layout")) {
      const old = Object.keys(localStorage)
        .filter((k) => k.endsWith(":layout"))
        .map((k) => k.slice(0, -6))
        .filter(matches)
      // Prefer the release that was open before the upgrade.
      prefix =
        old.find((k) => previousEdition && k.includes("project-" + previousEdition + ":")) ??
        old.at(-1) ??
        key
    }
    const initial = trialStore(prefix, true)
    if (!saved) localStorage.setItem(pointer, prefix)
    return initial
  })
  const [controller] = useState(() => createChatController(data, undefined, live))
  const [state, show] = useState(() =>
    live ? store.update((s) => ({ ...s, visibleBoards: [], delivered: [] })) : store.state,
  )
  const [error, fail] = useState("")
  const [position, reportPosition] = useState<ReadingPosition | null>(null)
  const update = useCallback<ReadingSession["update"]>(
    (change) => {
      try {
        show(store.update(change))
        fail("")
      } catch (e) {
        fail("本次修改未保存。" + String(e))
      }
    },
    [store],
  )
  const grantsFor = useCallback<NonNullable<ReadingSession["grantsFor"]>>(
    (boards) => (access ? access(boards, position) : audience(data, boards)),
    [data, access, position],
  )
  return (
    <>
      <Workspace
        mode={live ? "codex" : "mock"}
        data={data}
        ResearchPane={Views}
        ChatPane={ChatPane}
        controller={controller}
        storage={store.storage}
        offlineViews={store.views}
        reading={{
          live,
          book,
          state,
          update,
          position,
          reportPosition,
          rememberReader: true,
          grants: [],
          grantsFor,
          arrange: arrangement ?? ((seed) => fourPanes(seed, data)),
        }}
        assets={assets}
        close={close}
      />
      {error && (
        <div role="alert" className="aw-notice">
          {error}
        </div>
      )}
    </>
  )
}
