import type { Clip } from "../../api"
import type { Board, Card } from "../../shell/layout"
import type { Annotation, EntryStamp, Notice, ReadingPort, ReadingState } from "../contracts"

type Directory = { id: string; title: string; boardId?: string }
type Item = { kind: "annotation"; annotation: Annotation } | { kind: "card" | "note"; clip: Clip }
export type ReadingResult = ({ kind: "directory"; entries: EntryStamp[] } & Directory) | Item
export type BoardSnapshot = Pick<Board, "id" | "name"> & {
  cards: (Card & { annotations: Annotation[] })[]
}
type Listing = {
  directory: Directory
  entries: EntryStamp[]
  snapshot?: () => BoardSnapshot
}

// A synchronous change detector for local drafts. Never persist the text, the
// clock, or the layout in the delivery cursor. Reverting an edit cancels it.
function revision(...parts: string[]) {
  const value = JSON.stringify(parts)
  let a = 2166136261,
    b = 5381
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    a = Math.imul(a ^ code, 16777619)
    b = Math.imul(b, 33) ^ code
  }
  return (a >>> 0).toString(36) + "-" + (b >>> 0).toString(36)
}

function short(title: string) {
  const text = title.replace(/\s+/g, " ").trim()
  if (/data:|!\[|<img/i.test(text)) return "材料"
  const chars = Array.from(text)
  return chars.length > 24 ? chars.slice(0, 23).join("") + "…" : text
}

const boardKey = (id: string) => "board/" + encodeURIComponent(id)
const studyKey = (id: string) => "study/" + encodeURIComponent(id)
const owner = (key: string) => key.split("/", 2).join("/")

export function onCard(note: Annotation, boardId: string, cardId: string) {
  const t = note.target
  return t.kind === "card" && t.boardId === boardId && t.cardId === cardId
}

// A placement of a passage annotation resolves to its one current record.
// Do not trust the old copy when the annotation has been removed.
export function displayedClip(clip: Clip, note: Annotation): Clip {
  return { ...clip, text: note.body + "\n\n原文摘录\n" + note.quote, version: note.version }
}

function studyOf(clip: Clip, annotation?: Annotation) {
  if (annotation?.target.kind === "article") return annotation.target.studyId
  if (clip.kind === "node") return clip.sourceId
  if (clip.kind === "event") return clip.sourceId.split("#")[0]
  if (clip.kind === "material") return clip.questionId
}

function catalog(reading: ReadingPort, roleId: string) {
  const { book, boards, state } = reading
  const open = reading.live?.project === true
  const grants = reading.grants.filter((g) => roleId && g.roleId === roleId)
  const studies = open ? book.articles.keys() : new Set(grants.flatMap((g) => g.studyIds))
  const allowed = new Set(grants.flatMap((g) => g.boardIds))
  const listings = new Map<string, Listing>()
  const items = new Map<string, () => Item>()
  const stamps: EntryStamp[] = []
  const passages = new Map<string, { note: Annotation; stamp: EntryStamp }>()
  function start(directory: Directory) {
    const listing: Listing = { directory, entries: [] }
    listings.set(directory.id, listing)
    // Container markers also distinguish a delivered empty directory from a new one.
    stamps.push({
      id: directory.id,
      kind: directory.boardId ? "board" : "annotation",
      title: directory.title,
      revision: revision(directory.title),
    })
    return listing
  }
  function add(list: Listing, stamp: EntryStamp, read: () => Item) {
    list.entries.push(stamp)
    stamps.push(stamp)
    items.set(stamp.id, read)
  }
  function annotate(list: Listing, note: Annotation, label: string, scope = list.directory.id) {
    const stamp: EntryStamp = {
      id: scope + "/annotation/" + encodeURIComponent(note.id),
      kind: "annotation",
      title: "批注 · " + short(label),
      revision: revision(note.body, note.quote, label),
    }
    add(list, stamp, () => ({ kind: "annotation", annotation: note }))
    return stamp
  }
  for (const id of studies) {
    const article = book.articles.get(id)
    if (!article) continue
    const list = start({ id: studyKey(id), title: "正文 · " + short(article.page.title) })
    for (const note of state.annotations) {
      const t = note.target
      if (t.kind !== "article" || t.studyId !== id) continue
      const stamp = annotate(list, note, t.heading.at(-1) || article.page.title)
      passages.set(note.id, { note, stamp })
    }
  }

  for (const board of boards) {
    if (!open && (!allowed.has(board.id) || !state.visibleBoards.includes(board.id))) continue
    const list = start({
      id: boardKey(board.id),
      title: "面板 · " + short(board.name),
      boardId: board.id,
    })
    const visible: (() => BoardSnapshot["cards"][number])[] = []
    for (const card of board.cards) {
      const { clip } = card
      const passage = clip.annotationId === undefined ? undefined : passages.get(clip.annotationId)
      if (clip.annotationId !== undefined && !passage) continue
      // A study excerpt can narrow the board grant, never extend it. Its
      // dependent comments may themselves quote the protected passage.
      const study = studyOf(clip, passage?.note)
      if (
        !open &&
        study !== undefined &&
        (!listings.has(studyKey(study)) ||
          (clip.questionId !== undefined && clip.questionId !== study))
      )
        continue
      const scope = list.directory.id + (study ? "/" + studyKey(study) : "")
      const label = passage?.stamp.title ?? (card.memo ? "便签" : short(clip.title))
      if (passage) {
        // A link, not a second copy or a second delivery of the annotation.
        if (!list.entries.includes(passage.stamp)) list.entries.push(passage.stamp)
      } else {
        const kind = card.memo ? "note" : "card"
        add(
          list,
          {
            id: scope + "/card/" + encodeURIComponent(card.id),
            kind,
            title: label,
            revision: revision(clip.title, clip.text),
          },
          () => ({ kind, clip }),
        )
      }
      const annotations = state.annotations.filter((note) => onCard(note, board.id, card.id))
      for (const note of annotations) annotate(list, note, label, scope)
      visible.push(() => ({
        ...card,
        clip: passage ? displayedClip(clip, passage.note) : clip,
        annotations,
      }))
    }
    list.snapshot = () => ({ id: board.id, name: board.name, cards: visible.map((get) => get()) })
  }
  function accessible(stamp: EntryStamp) {
    const [, , kind, id] = stamp.id.split("/")
    return listings.has(owner(stamp.id)) && (kind !== "study" || listings.has("study/" + id))
  }
  return { listings, items, stamps, accessible }
}

function changes(
  previous: EntryStamp[],
  { stamps: current, accessible }: ReturnType<typeof catalog>,
) {
  const notice: Notice = { directories: [], added: [], changed: [], removed: [] }
  const before = new Map(previous.map((s) => [s.id, s]))
  const now = new Set(current.map((s) => s.id))
  for (const stamp of current) {
    const root = owner(stamp.id)
    if (!before.has(root)) {
      if (stamp.id === root) notice.directories.push(root)
      continue
    }
    const last = before.get(stamp.id)
    if (!last) notice.added.push(stamp)
    else if (last.revision !== stamp.revision) notice.changed.push(stamp)
  }
  // Closed / ungranted collections are silent, including their former names.
  for (const stamp of previous)
    if (accessible(stamp) && !now.has(stamp.id)) notice.removed.push(stamp)
  return notice
}

function describe(notice: Notice, lists: Map<string, Listing>) {
  const groups = [
    ["新目录", notice.directories.map((id) => ({ id, title: "" }))],
    ["新增", notice.added],
    ["修改", notice.changed],
    ["移除", notice.removed],
  ] as const
  const count = groups.reduce((sum, [, entries]) => sum + entries.length, 0)
  if (!count) return ""
  const lines = groups
    .filter(([, entries]) => entries.length)
    .map(([verb, entries]) => {
      if (count > 5) return verb + " " + entries.length
      return (
        verb +
        "　" +
        entries
          .map(({ id, title }) => {
            const directory = lists.get(owner(id))!.directory
            return directory.title + (id === directory.id ? "" : " / " + title)
          })
          .join("、")
      )
    })
  return ["【变化目录 · 打开「模拟查阅」】", ...lines].join("\n")
}

function delivered(state: ReadingState, roleId: string) {
  return state.delivered.find((d) => d.roleId === roleId)?.entries ?? []
}

// In the installed project, sharing is editorial. It controls only the short
// context appended to a message, independently of the on-demand reader.
export function sharedPanels(reading: ReadingPort, roleId: string) {
  const previous = delivered(reading.state, roleId)
  const before = new Map(previous.map((s) => [s.id, s.revision]))
  const stamps: EntryStamp[] = []
  const lines: string[] = []
  for (const board of reading.boards) {
    if (!reading.state.visibleBoards.includes(board.id)) continue
    const id = boardKey(board.id)
    const prefix = id + "/card/"
    const current = new Set<string>()
    const details: string[] = []
    const first = !before.has(id)
    stamps.push({ id, kind: "board", title: short(board.name), revision: revision(board.name) })
    for (const card of board.cards) {
      const clip = card.clip
      const note =
        clip.annotationId &&
        reading.state.annotations.find(
          (n) => n.id === clip.annotationId && n.target.kind === "article",
        )
      if (clip.annotationId && !note) continue
      const comments = reading.state.annotations
        .filter((n) => onCard(n, board.id, card.id))
        .map((n) => n.body)
      const text = [note ? note.body : clip.text, ...comments].join(" ").replace(/\s+/g, " ").trim()
      const key = prefix + encodeURIComponent(card.id)
      const stamp = revision(clip.title, text)
      current.add(key)
      const title = card.memo ? "便笺" : short(clip.title)
      stamps.push({ id: key, title, kind: card.memo ? "note" : "card", revision: stamp })
      if (before.get(key) === stamp) continue
      const excerpt = /data:|!\[|<img/i.test(text) ? "" : Array.from(text).slice(0, 100).join("")
      details.push(
        (first ? "" : before.has(key) ? "修改 " : "新增 ") +
          title +
          (excerpt ? " · " + excerpt : ""),
      )
    }
    for (const old of previous)
      if (old.id.startsWith(prefix) && !current.has(old.id)) details.push("移除 " + old.title)
    if (first || details.length || before.get(id) !== revision(board.name)) {
      lines.push(
        short(board.name) + " (" + id + ") · " + current.size + " 项",
        ...details.slice(0, 5),
      )
      if (details.length > 5) lines.push("另有 " + (details.length - 5) + " 项，可按需查看快照")
    }
  }
  const text = lines.length ? "【共享面板摘录】\n" + lines.join("\n") : ""
  return {
    text,
    commit() {
      if (!text) return
      reading.update((state) => ({
        ...state,
        delivered: [
          ...state.delivered.filter((d) => d.roleId !== roleId),
          { roleId, entries: stamps },
        ],
      }))
    },
  }
}

// Use the current port on every read. A long-lived adapter can expose state,
// boards and grants as getters. Neither an id nor a past notice grants access.
export function prepareContext(reading: ReadingPort, roleId: string) {
  const prepared = catalog(reading, roleId)
  const { listings, stamps } = prepared
  const previous = delivered(reading.state, roleId)
  const notice = changes(previous, prepared)
  const describeNotice = (value: Notice, current: typeof listings) => {
    const summary = describe(value, current)
    return reading.live ? summary.replace("打开「模拟查阅」", "可按需调用 study_lookup") : summary
  }
  const panels = reading.live?.project ? sharedPanels(reading, roleId) : undefined
  const text = panels?.text ?? describeNotice(notice, listings)
  const directories = [...listings.values()].map((l) => ({ ...l.directory }))
  const stillPending = (state: ReadingState) =>
    JSON.stringify(delivered(state, roleId)) === JSON.stringify(previous)

  return {
    roleId,
    directories,
    notice: structuredClone(notice),
    text,
    current() {
      if (panels) return sharedPanels(reading, roleId).text === text
      if (!stillPending(reading.state)) return false
      const live = catalog(reading, roleId)
      return (
        JSON.stringify(changes(previous, live)) === JSON.stringify(notice) &&
        describeNotice(notice, live.listings) === text
      )
    },
    read(key: string): ReadingResult | undefined {
      const live = panels ? prepared : catalog(reading, roleId)
      const list = live.listings.get(key)
      if (list)
        return structuredClone({
          kind: "directory" as const,
          ...list.directory,
          entries: list.entries,
        })
      return structuredClone(live.items.get(key)?.())
    },
    snapshot(boardId: string) {
      return structuredClone(catalog(reading, roleId).listings.get(boardKey(boardId))?.snapshot?.())
    },
    commit() {
      if (panels) return panels.commit()
      if (!text) return
      const live = catalog(reading, roleId)
      const shared = (stamp: EntryStamp) => prepared.accessible(stamp) && live.accessible(stamp)
      if (!stamps.some(shared)) return
      // Commit only what was presented, never edits made during the turn.
      reading.update((before) => {
        if (!stillPending(before)) return before
        const entries = [...previous.filter((s) => !shared(s)), ...stamps.filter(shared)]
        return {
          ...before,
          delivered: [...before.delivered.filter((d) => d.roleId !== roleId), { roleId, entries }],
        }
      })
    },
  }
}

export type MockContext = ReturnType<typeof prepareContext>
