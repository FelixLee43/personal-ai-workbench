// The resident serializes board patches. Only the latest document is on disk.
// Each window retains its own tab tree. Drafts and in-flight transfers are ephemeral.
import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import { isDeepStrictEqual as same } from "node:util"

export function save(file, value) {
  const tmp = file + ".new"
  writeFileSync(tmp, JSON.stringify(value), { flush: true })
  renameSync(tmp, file)
}
const mapOf = (rows) => new Map(rows.map((row) => [row.id, row]))
const check = (cond, msg = "窗口间的数据格式不符") => {
  if (!cond) throw Error(msg)
}
const conflict = "stale · 两窗同时修改了同一内容，请核对"
function merge(base, remote, edit) {
  if (same(base, remote) || same(remote, edit)) return edit
  if (same(base, edit)) return remote
  check(base && edit && remote, conflict)
  const things = mapOf(remote.cards),
    before = mapOf(base.cards),
    after = mapOf(edit.cards)
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(key),
      mine = after.get(key),
      theirs = things.get(key)
    if (same(old, mine)) continue
    check(same(old, theirs) || same(theirs, mine), conflict)
    if (mine) things.set(key, mine)
    else things.delete(key)
  }
  const next = { ...remote, cards: [...things.values()] }
  for (const key of ["name", "nodeIds"]) {
    if (same(edit[key], base[key])) continue
    check(same(remote[key], base[key]) || same(remote[key], edit[key]), conflict)
    next[key] = edit[key]
  }
  return next
}

export function windowHub(base, windows, send) {
  const path = join(base, "boards.json")
  let store = existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8"))
    : { documents: {}, imports: {} }
  const pending = new Map(),
    drafts = new Map()
  function peers(win) {
    return [...windows.values()].filter((w) => w !== win && w.ready && w.dataset === win.dataset)
  }
  function broadcast(win, event) {
    for (const peer of peers(win)) send(peer, event)
  }
  function document(win, { op, legacy, seed }) {
    const key = op.key
    check(/^catalog:[a-z][\w-]{0,47}:(root|project:[a-z][\w-]{0,47})$/.test(key))
    const scope = win.dataset + "/" + key
    const old = store.documents[scope] ?? { key, revision: 0, body: null }
    const prev = old.body?.data
    const v = old.revision + 1,
      versions = { ...prev?.partVersions }
    const entries = mapOf(prev?.boards.list ?? [])
    let layout = prev?.layout ?? {}
    const marker = win.slot + "/" + scope
    const existing = store.imports[marker]
    const aliases = { ...existing }
    let changed = false
    function put(b) {
      check(typeof b.id === "string" && Array.isArray(b.cards))
      entries.set(b.id, b)
      versions["board/" + b.id] = v
      changed = true
    }
    if (op.kind === "read") {
      if (!existing && legacy?.body) {
        check(legacy.key === key && legacy.body.data.scope === key)
        const source = legacy.body.data
        for (const b of source.boards.list) {
          const prev = entries.get(b.id)
          if (!prev) put(b)
          else if (!same(prev, b)) {
            const id = randomUUID()
            aliases[b.id] = id
            put({ ...b, id })
          }
        }
        if (!old.body && source.layout?.clusterMarks)
          layout = { clusterMarks: source.layout.clusterMarks }
      }
    } else {
      check(op.kind === "patch" && Array.isArray(op.boards))
      const seen = win.seen?.get(scope)
      check(seen?.revision === op.base, conflict)
      const before = mapOf(seen.body?.data.boards.list ?? seed ?? [])
      for (const b of op.boards) {
        const current = entries.get(b.id)
        put(!current ? b : merge(before.get(b.id), current, b))
      }
      if (op.marks !== undefined) {
        check((versions.stars ?? 0) <= op.base, conflict)
        versions.stars = v
        layout = { ...layout, clusterMarks: op.marks }
        changed = true
      }
    }
    let snapshot = old
    if (changed) {
      const body = {
        schema: 1,
        data: {
          scope: key,
          layout,
          partVersions: versions,
          boards: { list: [...entries.values()] },
        },
      }
      check(Buffer.byteLength(JSON.stringify(body)) <= 512 * 1024, "当前画布过大，请减少摘录")
      snapshot = { key, revision: v, body }
    }
    if (changed || !existing) {
      const next = {
        documents: { ...store.documents, ...(changed ? { [scope]: snapshot } : {}) },
        imports: { ...store.imports, [marker]: aliases },
      }
      save(path, next)
      store = next
    }
    win.seen ??= new Map()
    win.seen.set(scope, snapshot)
    if (changed) broadcast(win, { event: "boards", key, revision: v })
    return { snapshot, aliases }
  }
  function finish(id, result) {
    const p = pending.get(id)
    if (!p) return
    pending.delete(id)
    clearTimeout(p.timer)
    p.resolve(result)
  }
  function request(win, a) {
    if (a.kind === "desk_board") return document(win, a)
    if (a.kind === "desk_peers") return peers(win).map((w) => w.slot)
    if (a.kind === "desk_draft") {
      check(a.role?.startsWith("team:") && typeof a.text === "string" && Array.isArray(a.clips))
      const key = win.dataset + "/" + a.role
      const old = drafts.get(key)
      const value = {
        event: "draft",
        role: a.role,
        text: a.text,
        clips: a.clips,
        revision: (old?.revision ?? 0) + 1,
      }
      if (old && a.base !== old.revision && (old.text !== a.text || !same(old.clips, a.clips)))
        throw Error("另一窗口正在编辑同一草稿，当前输入已保留")
      drafts.set(key, value)
      broadcast(win, value)
      return value.revision
    }
    if (a.kind === "desk_ready") {
      win.ready = true
      return [...drafts].filter(([k]) => k.startsWith(win.dataset + "/")).map(([, v]) => v)
    }
    if (a.kind === "desk_ack") {
      if (pending.get(a.token)?.target === win) finish(a.token, a.ok === true)
      return true
    }
    if (a.kind === "desk_transfer") {
      const target = peers(win).find((w) => w.slot === a.slot && w.edition === win.edition)
      if (!target) return false
      const token = randomUUID()
      return new Promise((resolve) => {
        const timer = setTimeout(() => finish(token, false), 6000)
        pending.set(token, { target, resolve, timer })
        if (
          !send(target, {
            event: "transfer",
            token,
            from: win.slot,
            point: a.point,
            tab: a.tab,
            clip: a.clip,
          })
        )
          finish(token, false)
      })
    }
    throw Error("不支持的窗口操作")
  }
  return {
    request,
    close(win) {
      for (const [id, p] of pending) if (p.target === win) finish(id, false)
      if (windows.size === 0) drafts.clear()
    },
  }
}
