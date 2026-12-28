import { useLayoutEffect, useRef, useState } from "react"
import { Check, X } from "lucide-react"
import type { Clip } from "../../api"
import { Handle, type Port } from "../../research/Read"
import { sourceRange } from "../../research/data"
import type { Annotation, ArticlePaneProps } from "../contracts"
import type { Match, Note, Passage } from "./passages"

export type ReaderPort = ArticlePaneProps & Port
export type Entry = { note: Note; match?: Match }
export type Draft = { passage: Passage; original?: Note }

export function excerpt(p: ReaderPort, passage: Passage, note?: Note): Clip {
  const { target, quote, version } = passage
  const article = p.reading.book.articles.get(target.studyId)!
  const node = p.c.nodes.get(article.id)!
  const title = target.heading.at(-1) ?? node.title
  return {
    kind: target.eventId ? "event" : "node",
    sourceId: target.eventId ?? article.id,
    questionId: article.id,
    projectId: node.projectId,
    title: (note ? "批注 · " : "") + (node.status === "proposal" ? "提议 · " : "") + title,
    source: sourceRange({ path: article.page.path, line: target.line, endLine: target.endLine }),
    version,
    excerpt: true,
    text: note ? note.body + "\n\n原文摘录\n" + quote : quote,
    ...(note && { annotationId: note.id }),
    ...(node.roleId && { roleId: node.roleId }),
  }
}

export function ClipActions({ p, clip }: { p: ReaderPort; clip: Clip }) {
  const canQuote = p.data.roles.some(
    (r) => r.access === "mock" || (r.access === "study" && !!p.reading.live),
  )
  return (
    <>
      <Handle p={p} clip={clip} />
      <button onClick={() => p.place(clip)}>放入面板</button>
      <button
        disabled={!canQuote}
        title={canQuote ? "选择对话，只附入草稿" : "没有联系人"}
        onClick={() => p.quote(clip)}
      >
        附到草稿
      </button>
    </>
  )
}

export function NoteEditor({
  p,
  draft,
  finish,
}: {
  p: ReaderPort
  draft: Draft
  finish: (id?: string) => void
}) {
  const { passage, original } = draft
  const [body, setBody] = useState(original?.body ?? "")
  const old = p.reading.state.annotations.find((a) => a.id === original?.id)
  const conflict = original && (old?.updatedAt !== original.updatedAt || old.body !== original.body)
  const reassign = original && passage !== original
  const stale =
    passage !== original && passage.version !== p.reading.book.articles.get(p.view.nodeId)?.version
  function save() {
    if (conflict || stale || !body.trim()) return
    const note: Note = {
      ...passage,
      id: original?.id ?? crypto.randomUUID(),
      body: body.trim(),
      updatedAt: Date.now(),
    }
    p.reading.update((before) => ({
      ...before,
      annotations: original
        ? before.annotations.map((a) =>
            a.id === original.id &&
            a.target.kind === "article" &&
            a.target.studyId === note.target.studyId &&
            a.updatedAt === original.updatedAt
              ? note
              : a,
          )
        : [...before.annotations, note],
    }))
    finish(note.id)
  }
  return (
    <form
      className="ar-compose"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) finish()
      }}
    >
      <strong>{reassign ? "重新关联" : original ? "修改批注" : "新批注"}</strong>
      {reassign && <blockquote>原摘录 · {original.quote}</blockquote>}
      <blockquote>
        {reassign && "改挂到 · "}
        {passage.quote}
      </blockquote>
      <textarea
        aria-label="批注内容"
        autoFocus
        rows={4}
        value={body}
        placeholder="写下对这段原文的想法…"
        onChange={(e) => setBody(e.target.value)}
      />
      {(conflict || stale) && (
        <small role="alert">
          {stale ? "正文版本已变化，请重新选文。" : "批注已被修改或移除，请核对后再编辑。"}
        </small>
      )}
      <div className="ar-actions">
        <button className="ar-primary" disabled={!body.trim() || conflict || stale}>
          <Check />
          {reassign ? "确认关联" : "保存批注"}
        </button>
        <button type="button" onClick={() => finish()}>
          <X />
          取消
        </button>
      </div>
    </form>
  )
}

function NoteItem({
  p,
  entry,
  active,
  locate,
  edit,
  retarget,
}: {
  p: ReaderPort
  entry: Entry
  active: boolean
  locate: () => void
  edit: () => void
  retarget: () => void
}) {
  const { note, match } = entry
  const [deleting, confirm] = useState(false)
  function remove() {
    p.reading.update((before) => ({
      ...before,
      annotations: before.annotations.filter(
        (a) =>
          !(
            a.id === note.id &&
            a.target.kind === "article" &&
            a.target.studyId === p.view.nodeId &&
            a.updatedAt === note.updatedAt
          ),
      ),
    }))
  }
  const clip = excerpt(p, note, note)
  return (
    <section className="ar-note" data-active={active} data-note={note.id}>
      <small title={clip.source + " · " + note.version}>
        {note.target.heading.at(-1) ?? "正文"} · L{match?.line ?? note.target.line}
      </small>
      {!match ? (
        <strong className="ar-warn">原文待核对</strong>
      ) : (
        note.version !== p.reading.book.articles.get(p.view.nodeId)?.version && (
          <small>新版中已匹配 · 原 L{note.target.line}</small>
        )
      )}
      <blockquote>{note.quote}</blockquote>
      <p>{note.body}</p>
      <div className="ar-actions">
        {match ? (
          <button onClick={locate}>定位原文</button>
        ) : (
          <button onClick={retarget}>重新关联</button>
        )}
        <button onClick={edit}>修改</button>
        {deleting ? (
          <>
            <button className="ar-warn" onClick={remove}>
              确认移除
            </button>
            <button onClick={() => confirm(false)}>取消</button>
          </>
        ) : (
          <button onClick={() => confirm(true)}>移除</button>
        )}
        <ClipActions p={p} clip={clip} />
      </div>
    </section>
  )
}

function Elsewhere({
  p,
  related,
  boards,
}: {
  p: ReaderPort
  related: Set<string>
  boards: boolean
}) {
  const rows = p.reading.state.annotations.flatMap((a: Annotation) => {
    const target = a.target
    if (boards && target.kind === "card") {
      const board = p.reading.boards.find(
        (b) => b.id === target.boardId && b.cards.some((card) => card.id === target.cardId),
      )
      if (board)
        return [
          { note: a, title: board.name, open: () => p.open({ kind: "board", boardId: board.id }) },
        ]
    } else if (!boards && target.kind === "article" && related.has(target.studyId)) {
      const article = p.reading.book.articles.get(target.studyId)
      if (article)
        return [
          {
            note: a,
            title: article.page.title,
            open: () =>
              p.open({
                kind: "read",
                nodeId: target.studyId,
                ...(a.version === article.version && target.eventId && { eventId: target.eventId }),
              }),
          },
        ]
    }
    return []
  })
  return rows.length ? (
    rows.map(({ note, title, open }) => (
      <button key={note.id} className="ar-other" onClick={open}>
        <small>{title} ›</small>
        {note.body}
      </button>
    ))
  ) : (
    <p>暂无{boards ? "面板" : "相关篇目"}批注</p>
  )
}

export function Notes({
  p,
  entries,
  related,
  active,
  draft,
  finish,
  locate,
  edit,
  retarget,
}: {
  p: ReaderPort
  entries: Entry[]
  related: Set<string>
  active?: { id: string }
  draft?: Draft
  finish: (id?: string) => void
  locate: (e: Entry) => void
  edit: (n: Note) => void
  retarget: (n: Note) => void
}) {
  const [scope, choose] = useState("here")
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (active || draft) choose("here")
  }, [active, draft])
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const item = el.querySelector<HTMLElement>('[data-active="true"]')
    if (draft) el.scrollTop = 0
    else if (item)
      el.scrollTop += item.getBoundingClientRect().top - el.getBoundingClientRect().top - 8
  }, [active, draft, scope])
  return (
    <aside className="ar-notes" aria-label="批注目录">
      <div className="ar-heading">
        <strong>批注</strong>
        <select
          aria-label="批注范围"
          value={scope}
          disabled={!!draft}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="here">本篇 · {entries.length}</option>
          <option value="related">相关篇目</option>
          <option value="boards">面板批注</option>
        </select>
      </div>
      <div ref={list} className="ar-list">
        {draft && <NoteEditor p={p} draft={draft} finish={finish} />}
        {!draft && scope !== "here" ? (
          <Elsewhere p={p} related={related} boards={scope === "boards"} />
        ) : (
          !draft &&
          (entries.length ? (
            entries.map((entry) => (
              <NoteItem
                key={entry.note.id}
                p={p}
                entry={entry}
                active={entry.note.id === active?.id}
                locate={() => locate(entry)}
                edit={() => edit(entry.note)}
                retarget={() => retarget(entry.note)}
              />
            ))
          ) : (
            <p>选中原文或使用段旁的「＋」添加批注。独立便签可在面板上新建。</p>
          ))
        )}
      </div>
    </aside>
  )
}
