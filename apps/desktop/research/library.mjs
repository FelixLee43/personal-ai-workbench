// Independent catalogue and version-bound reading data. The workbench never
// talks to the former reference manager or opens a path supplied by a window.
import { createHash, randomUUID } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
  lstatSync,
} from "node:fs"
import { readFile, realpath, stat } from "node:fs/promises"
import { join, resolve, isAbsolute, sep, basename, dirname } from "node:path"

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex")
const parse = (bytes) => JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""))
function ensure(value, message) {
  if (!value) throw Error(message)
}
const safeId = (value) => typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,100}$/i.test(value)
const digest = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)
const jsonFile = (path, fallback) => (existsSync(path) ? parse(readFileSync(path)) : fallback)

export function libraryIndex(root, usage, storage = root) {
  const directory = join(root, "目录")
  const local = join(storage, "目录", "library.json")
  const raw = readFileSync(existsSync(local) ? local : join(directory, "library.json"))
  const data = parse(raw)
  ensure(
    data.schema === 1 &&
      Array.isArray(data.items) &&
      Array.isArray(data.files) &&
      Array.isArray(data.collections),
    "文献主表格式错误",
  )
  const old = jsonFile(join(directory, "原文标识.json"), { items: {}, files: {} })
  const aliases = { ...old.items, ...old.files }
  const resolveAlias = (key) => (Object.hasOwn(aliases, key) ? aliases[key] : key)
  const items = new Map()
  const pdfs = Object.create(null)
  const articles = Object.create(null)
  for (const item of data.items) {
    ensure(safeId(item.id) && !items.has(item.id), "文献标识重复或无效")
    items.set(item.id, item)
    articles[item.id] = []
  }
  for (const file of data.files) {
    const base =
      storage !== root && file.path.startsWith("原文/待核/") && existsSync(join(storage, file.path))
        ? storage
        : root
    const path = resolve(base, file.path)
    ensure(
      !isAbsolute(file.path) &&
        path.startsWith(base + sep) &&
        !file.path.includes(":") &&
        /\.pdf$/i.test(file.path),
      "文献路径不属于本库",
    )
    ensure(
      safeId(file.id) &&
        !pdfs[file.id] &&
        items.get(file.itemId)?.files.includes(file.id) &&
        digest(file.sha256),
      "原件标识、题录或版本不一致",
    )
    pdfs[file.id] = {
      ...file,
      attachment: file.id,
      parent: file.itemId,
      file: basename(file.path),
      source: path.replaceAll("\\", "/"),
    }
  }
  for (const i of items.values()) {
    ensure(
      i.files.every((id) => pdfs[id]?.parent === i.id),
      "题录关联原件不存在 " + i.id,
    )
  }
  for (const [key, linked] of Object.entries(usage.pdfs)) {
    const file = pdfs[resolveAlias(key)]
    ensure(
      file &&
        file.parent === resolveAlias(linked.parent) &&
        file.sha256 === linked.sha256 &&
        file.pages === linked.pages,
      "科研引用与文献版本不符 " + key,
    )
  }
  function adapt(r) {
    const mapped = { ...r }
    for (const name of ["attachmentKey", "pdf", "parent", "itemKey", "attachment"])
      if (r[name]) mapped[name] = resolveAlias(r[name])
    if (Array.isArray(r.otherEditions)) mapped.otherEditions = r.otherEditions.map(resolveAlias)
    return mapped
  }
  for (const [oldId, refs] of Object.entries(usage.articles)) {
    const id = resolveAlias(oldId)
    ensure(items.has(id), "研究所引题录已变化 " + oldId)
    for (const raw of refs) {
      const r = adapt(raw),
        file = pdfs[r.pdf]
      ensure(
        file?.parent === id &&
          (!r.page || (r.page >= 1 && r.page <= file.pages && r.attachmentKey === file.id)),
        "用途与所引版本不符 " + oldId,
      )
      articles[id].push(r)
    }
  }
  const library = {
    schema: 1,
    version: sha(raw),
    items: data.items,
    files: data.files,
    collections: data.collections,
    annotations: data.annotations ?? [],
    notes: (data.notes ?? []).map(({ html, ...note }) => note),
  }
  return { ...usage, articles, pdfs, aliases, direct: (usage.direct ?? []).map(adapt), library }
}

function saveJSON(file, value) {
  const parent = dirname(file)
  mkdirSync(parent, { recursive: true })
  ensure(
    realpathSync.native(parent) === parent && !lstatSync(parent).isSymbolicLink(),
    "文献存储位置已变",
  )
  const temp = file + "." + randomUUID() + ".tmp"
  writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", { flag: "wx", flush: true })
  renameSync(temp, file)
}

function checkAnnotation(item, pdf) {
  const validRect = (r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite)
  const validPage = (p) => Number.isInteger(p) && p >= 1 && p <= pdf.pages
  function validPart(p) {
    return validPage(p.page) && Array.isArray(p.rects) && p.rects.length && p.rects.every(validRect)
  }
  ensure(
    item &&
      safeId(item.id) &&
      validPart(item) &&
      (!item.fileId || item.fileId === pdf.id) &&
      (!item.segments || (Array.isArray(item.segments) && item.segments.every(validPart))) &&
      (!item.type || ["highlight", "note", "area", "underline", "image"].includes(item.type)) &&
      (!item.color || /^#[0-9a-f]{6}$/i.test(item.color)),
    "批注页码、类型或位置不符",
  )
  for (const key of ["text", "comment", "pageLabel"])
    ensure(item[key] == null || typeof item[key] === "string", "批注格式不符")
}

export class Library {
  constructor(papers, root, storage = root, notify = () => {}) {
    this.index = papers
    this.root = root
    this.storage = storage
    this.notify = notify
    this.base = papers.library
    this.ids = new Set(this.base.items.map((i) => i.id))
    this.seed = new Map()
    for (const a of this.base.annotations) {
      const id = a.fileId
      if (!this.seed.has(id)) this.seed.set(id, [])
      this.seed.get(id).push(a)
    }
    this.collectionPath = join(storage, "目录", "合集.json")
    this.master = join(storage, "目录", "library.json")
    this.inbox = join(storage, "原文", "待核")
    this.annotationsRoot = join(storage, "批注")
  }
  file(key) {
    const id = Object.hasOwn(this.index.aliases, key) ? this.index.aliases[key] : key
    const pdf = this.index.pdfs[id]
    ensure(safeId(id) && pdf?.id === id, "未登记的文献版本")
    return pdf
  }
  async pdf(key, stage) {
    const pdf = this.file(key)
    const base =
      this.storage !== this.root &&
      pdf.path.startsWith("原文/待核/") &&
      existsSync(join(this.storage, pdf.path))
        ? this.storage
        : this.root
    const path = resolve(base, pdf.path)
    ensure(
      path.startsWith(base + sep) &&
        (await realpath(path)) === path &&
        (await stat(path)).size === pdf.bytes,
      "文献原件位置或长度变化",
    )
    const bytes = await readFile(path)
    ensure(sha(bytes) === pdf.sha256, "原文版本已变，请核对原件")
    if (stage) return { ...stage(bytes), sha256: pdf.sha256 }
    return { base64: bytes.toString("base64"), sha256: pdf.sha256 }
  }
  registry() {
    const src = existsSync(this.master) ? this.master : join(this.root, "目录", "library.json")
    const bytes = readFileSync(src)
    ensure(sha(bytes) === this.base.version, "文献主表正在更新，已保留输入，请稍后再保存")
    const master = parse(bytes)
    ensure(
      master?.schema === 1 && Array.isArray(master.items) && Array.isArray(master.files),
      "无法核对主表，未写入",
    )
    return master
  }
  receive({ event, item, file }) {
    if (event === "metadata") {
      const previous = this.base.items.find((i) => i.id === item.id)
      if (previous) Object.assign(previous, item)
    } else if (event === "library-added" && !this.ids.has(item.id)) {
      this.ids.add(item.id)
      this.base.items.push(item)
      this.base.files.push(file)
      this.index.pdfs[file.id] = file
      this.index.articles[item.id] = []
    }
  }
  metadata(a) {
    const master = this.registry(),
      item = master.items.find((i) => i.id === a.itemId)
    ensure(item && (item.revision ?? 0) === (a.revision ?? 0), "题录已在其他窗口更新，请核对变更")
    const fields = a.fields ?? {}
    for (const key of [
      "title",
      "translatedTitle",
      "year",
      "publication",
      "doi",
      "issn",
      "abstract",
      "isbn",
      "type",
    ]) {
      if (!Object.hasOwn(fields, key)) continue
      ensure(typeof fields[key] === "string", "题录内容格式有误")
      item[key] = fields[key].trim()
    }
    for (const key of ["creators", "tags"]) {
      if (!Object.hasOwn(fields, key)) continue
      ensure(
        Array.isArray(fields[key]) && fields[key].every((v) => typeof v === "string"),
        "作者或标签格式有误",
      )
      const values = fields[key].map((t) => t.trim()).filter(Boolean)
      item[key] = key === "tags" ? [...new Set(values)] : values
    }
    if (Object.hasOwn(fields, "projectIds")) {
      ensure(
        Array.isArray(fields.projectIds) &&
          fields.projectIds.every((id) => /^p-[a-f0-9]{32}$/.test(id)),
        "项目标识无效",
      )
      item.projectIds = [...new Set(fields.projectIds)]
    }
    ensure(item.title?.trim(), "请填写文献题名")
    if (a.confirm === true) item.status = item.files.length ? "ready" : "metadata"
    item.revision = (item.revision ?? 0) + 1
    item.dateModified = new Date().toISOString()
    saveJSON(this.master, master)
    this.base.version = sha(readFileSync(this.master))
    const event = { event: "metadata", item }
    this.receive(event)
    this.notify(event)
    return { item }
  }
  importPart(a) {
    if (a.kind === "library_import_begin") {
      ensure(
        typeof a.name === "string" &&
          /^[^\\/:*?"<>|\x00-\x1f]+\.pdf$/i.test(a.name) &&
          Number.isSafeInteger(a.size) &&
          a.size > 0 &&
          digest(a.sha256),
        "文件名或大小无效",
      )
      const ticket = randomUUID()
      this.upload = { ticket, name: a.name, sha256: a.sha256, size: a.size, received: 0, parts: [] }
      return { ticket }
    }
    const up = this.upload
    ensure(up && up.ticket === a.ticket, "本次导入已结束")
    if (a.kind === "library_import_chunk") {
      const part = Buffer.from(a.content, "base64")
      ensure(
        part.length && a.offset === up.received && up.received + part.length <= up.size,
        "文件段位置不符",
      )
      up.parts.push(part)
      up.received += part.length
      return { received: up.received }
    }
    this.upload = null
    if (a.kind === "library_import_cancel") return { cancelled: true }
    ensure(
      a.kind === "library_import_finish" &&
        up.received === up.size &&
        Number.isSafeInteger(a.pages) &&
        a.pages > 0,
      "PDF 尚未完整接收",
    )
    const bytes = Buffer.concat(up.parts)
    ensure(
      sha(bytes) === up.sha256 && bytes.subarray(0, 1024).includes("%PDF-"),
      "原文格式或传输校验失败",
    )
    const master = this.registry()
    const original = master.files.find((f) => f.sha256 === up.sha256)
    if (original) {
      const item = master.items.find((i) => i.id === original.itemId)
      ensure(item, "已有原件缺少对应题录")
      return { item, file: this.file(original.id), existing: true }
    }
    const uid = (prefix) => prefix + randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()
    const fileId = uid("F"),
      now = new Date().toISOString()
    const title = (typeof a.title === "string" && a.title.trim()) || up.name.slice(0, -4)
    const item = {
      id: uid("I"),
      title,
      publication: "",
      year: "",
      doi: "",
      issn: "",
      isbn: "",
      abstract: "",
      type: "document",
      status: "pending",
      files: [fileId],
      creators: [],
      tags: [],
      collections: [],
      notes: [],
      web: [],
      fields: {},
      contributors: [],
      dateAdded: now,
      dateModified: now,
    }
    const name = fileId + " " + up.name.slice(0, -4).slice(0, 112) + ".pdf"
    const file = {
      id: fileId,
      itemId: item.id,
      path: "原文/待核/" + name,
      bytes: bytes.length,
      sha256: up.sha256,
      pages: a.pages,
      title,
      locked: false,
    }
    mkdirSync(this.inbox, { recursive: true })
    ensure(realpathSync.native(this.inbox) === this.inbox, "原件位置不符")
    writeFileSync(join(this.inbox, name), bytes, { flag: "wx", flush: true })
    master.items.push(item)
    master.files.push(file)
    try {
      saveJSON(this.master, master)
      this.base.version = sha(readFileSync(this.master))
    } catch {
      throw Error("原件已保留在原文/待核/" + name + "，题录尚未确认，请先核对")
    }
    const row = {
      ...file,
      attachment: fileId,
      parent: item.id,
      file: name,
      source: join(this.inbox, name).replaceAll("\\", "/"),
    }
    const event = { event: "library-added", item, file: row }
    this.receive(event)
    this.notify(event)
    return { item, file: row }
  }
  // Changes live beside the originals, outside the application profile. A
  // stale editor cannot overwrite another window's more recent annotations.
  annotations(pdf, action) {
    const path = join(this.annotationsRoot, pdf.id + "." + pdf.sha256.slice(0, 16) + ".json")
    const record = jsonFile(path, {
      fileId: pdf.id,
      sha256: pdf.sha256,
      revision: 0,
      items: this.seed.get(pdf.id) ?? [],
    })
    ensure(
      record.fileId === pdf.id &&
        record.sha256 === pdf.sha256 &&
        Array.isArray(record.items) &&
        Number.isSafeInteger(record.revision),
      "原件版本与批注记录不符",
    )
    if (action) {
      ensure(record.revision === action.revision, "批注已被其他窗口修改，请刷新后核对")
      const item = action.item
      ensure(item && safeId(item.id), "批注标识不符")
      const next = record.items.filter((a) => a.id !== item.id)
      if (action.op === "save") {
        checkAnnotation(item, pdf)
        next.push({ ...item, fileId: pdf.id, updatedAt: Date.now() })
      } else ensure(action.op === "delete" && next.length !== record.items.length, "该批注已不存在")
      record.items = next
      record.revision++
      saveJSON(path, record)
      this.notify({ event: "annotations", key: pdf.id, revision: record.revision })
    }
    return { revision: record.revision, items: record.items }
  }
  collections(a = { op: "list" }) {
    const changes = jsonFile(this.collectionPath, {
      schema: 1,
      added: [],
      renamed: {},
      members: {},
    })
    ensure(changes.schema === 1 && Array.isArray(changes.added), "合集数据不兼容")
    const all = [...this.base.collections, ...changes.added].map((c) => ({
      ...c,
      name: changes.renamed[c.id] ?? c.name,
    }))
    const find = (id) => all.find((c) => c.id === id)
    const members = Object.fromEntries(
      this.base.items.map((i) => [i.id, changes.members[i.id] ?? i.collections]),
    )
    if (a.op === "list") return { collections: all, members }
    const target = find(a.id)
    if (a.op === "create" || a.op === "rename") {
      const name = typeof a.name === "string" ? a.name.trim() : ""
      const parentId = (a.op === "create" ? a.parentId : target?.parentId) || null
      ensure(
        name && (!parentId || find(parentId)) && (a.op === "create" || target),
        "合集名称或上级不符",
      )
      ensure(
        !all.some(
          (c) => c.id !== target?.id && (c.parentId || null) === parentId && c.name === name,
        ),
        "该层级已有同名合集",
      )
      if (a.op === "create")
        changes.added.push({
          name,
          parentId,
          id: "C" + randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
        })
      else changes.renamed[a.id] = name
    } else {
      ensure(
        target && this.ids.has(a.itemId) && ["assign", "remove"].includes(a.op),
        "题录或合集不存在",
      )
      const set = new Set(members[a.itemId])
      if (a.op === "assign") set.add(a.id)
      else set.delete(a.id)
      changes.members[a.itemId] = [...set]
    }
    saveJSON(this.collectionPath, changes)
    this.notify({ event: "collections" })
    return this.collections()
  }
  initial() {
    const { collections, members } = this.collections()
    const annotations = this.base.files.flatMap((file) => this.annotations(file).items)
    return {
      ...this.base,
      items: this.base.items.map((i) => ({ ...i, collections: members[i.id] })),
      collections,
      annotations,
    }
  }
  async handle(a, stage) {
    if (a.kind.startsWith("library_import_")) return this.importPart(a)
    switch (a.kind) {
      case "library_metadata":
        return this.metadata(a)
      case "library_pdf":
        return this.pdf(a.key, stage)
      case "library_annotations":
        return this.annotations(this.file(a.key))
      case "library_annotate":
        return this.annotations(this.file(a.key), a)
      case "library_collections":
        return this.collections(a)
      default:
        throw Error("未知文献操作")
    }
  }
}
