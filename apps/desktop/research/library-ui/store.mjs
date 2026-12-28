import { annotationsByFile, organise } from "./model.mjs"

// One current reading point per version. Per-window storage keeps the window's
// own reading history independent of the currently published research edition.
const name = "wb:library-reading:1"
function readPositions(data) {
  const positions = Object.create(null)
  try {
    const source = JSON.parse(localStorage.getItem(name) || "{}")
    for (const [id, f] of data.files) {
      const r = source[id]
      if (
        r?.hash &&
        r.hash === f.sha256 &&
        Number.isInteger(r.page) &&
        r.page >= 1 &&
        r.page <= f.pages &&
        Number.isFinite(r.at) &&
        r.zoom >= 50 &&
        r.zoom <= 300
      )
        positions[id] = { ...r, id }
    }
  } catch {
    /* A corrupted position must not prevent the library from opening. */
  }
  return positions
}

export function libraryStore(data, request) {
  const lib = data.library
  const positions = readPositions(data)
  const annotations = annotationsByFile(lib?.annotations ?? [])
  const writable = !!(lib && request)
  const listeners = new Set()
  let serial = 0
  let model = {
    collections: lib?.collections ?? [],
    members: Object.fromEntries(data.papers.map((r) => [r.id, r.collections ?? []])),
  }
  let snapshot = organise(data, model, annotations, positions)
  let status = ""
  let delay
  const notify = () => {
    snapshot = { ...organise(data, model, annotations, positions), status }
    listeners.forEach((cb) => cb())
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  async function update(action) {
    const local = ++serial
    const next = await request({ kind: "library_collections", ...action })
    if (!Array.isArray(next?.collections) || !next.members) throw Error("没有取得合集记录")
    if (local === serial && (!same(next, model) || status)) {
      model = { collections: next.collections, members: next.members }
      status = ""
      notify()
    }
    return next
  }
  function refresh() {
    if (writable)
      void update({ op: "list" }).catch((e) => {
        status = e.message
        notify()
      })
  }
  function setAnnotations(id, items) {
    if (!Array.isArray(items) || same(items, annotations.get(id) ?? [])) return
    annotations.set(id, items)
    notify()
  }
  const revisions = new Map()
  function currentAnnotations(event) {
    const id = event.detail?.key
    if (!data.files.has(id)) return
    const serial = (revisions.get(id) ?? 0) + 1
    revisions.set(id, serial)
    request({ kind: "library_annotations", key: id })
      .then((value) => {
        if (revisions.get(id) === serial) setAnnotations(id, value.items)
      })
      .catch(() => {})
  }
  const merge = ({ item, file }) => {
    if (!data.merge(item, file)) return false
    if (!model.members[item.id]) model.members[item.id] = item.collections ?? []
    notify()
    return true
  }
  const receive = (event) => {
    if (event.detail?.item) merge(event.detail)
  }
  async function metadata(item, fields, confirm) {
    const result = await request({
      kind: "library_metadata",
      itemId: item.id,
      fields,
      confirm,
      revision: item.revision ?? 0,
    })
    if (!result?.item || result.item.id !== item.id) throw Error("保存回执与题录不符。")
    merge(result)
    return result.item
  }
  function flush() {
    if (!lib || !delay) return
    clearTimeout(delay)
    delay = null
    try {
      localStorage.setItem(name, JSON.stringify(positions))
    } catch {
      status = "此窗口无法保存最近阅读位置。"
    }
    notify()
  }
  // This store lives for the window's lifetime, including periods with no
  // mounted papers tab. Keep imported IDs and annotation counts up to date.
  if (writable) {
    window.addEventListener("wb:metadata", receive)
    window.addEventListener("wb:library-added", receive)
    window.addEventListener("wb:annotations", currentAnnotations)
  }
  return {
    writable,
    dispose() {
      window.removeEventListener("wb:metadata", receive)
      window.removeEventListener("wb:library-added", receive)
      window.removeEventListener("wb:annotations", currentAnnotations)
    },
    subscribe(cb) {
      if (writable && !listeners.size) {
        window.addEventListener("focus", refresh)
        window.addEventListener("wb:collections", refresh)
        window.addEventListener("pagehide", flush)
        refresh()
      }
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
        if (writable && !listeners.size) {
          window.removeEventListener("focus", refresh)
          window.removeEventListener("wb:collections", refresh)
          window.removeEventListener("pagehide", flush)
          if (delay) flush()
        }
      }
    },
    snapshot: () => snapshot,
    merge,
    metadata,
    positions,
    annotations,
    update,
    refresh,
    setAnnotations,
    remember(file, page, zoom) {
      if (!lib || !file || !file.sha256 || !Number.isInteger(page) || page < 1 || page > file.pages)
        return
      positions[file.id] = { id: file.id, page, zoom, at: Date.now(), hash: file.sha256 }
      clearTimeout(delay)
      delay = setTimeout(flush, 450)
    },
    flush,
  }
}
