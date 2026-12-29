export const typeNames = {
  book: "图书",
  bookSection: "书籍章节",
  conferencePaper: "会议论文",
  journalArticle: "期刊论文",
  computerProgram: "程序",
  patent: "专利",
  preprint: "预印本",
  presentation: "报告材料",
  report: "技术报告",
  thesis: "学位论文",
  webpage: "网页",
  document: "文档",
  standard: "标准",
}
const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" })
export const clean = (text) =>
  String(text ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/\s+/g, " ")
    .trim()
const unique = (values) => [...new Set(values.filter(Boolean))]
export const labelType = (type) => typeNames[type] || type || "文献"

export function drag(e, port, clip) {
  if (!clip || !e.isPrimary || e.button !== 0 || e.pointerType === "touch") return
  e.preventDefault()
  port.beginDrag(e, clip)
}

// A source ID identifies a file version (or the record itself when it has no PDF).
// Legacy IDs are only lookup keys. Missing attachments must never inherit another edition's page.
export function prepare(index, catalog, reference) {
  const library = index.library
  const localProjects = index.projects ?? []
  const alias = (id) => (Object.hasOwn(index.aliases ?? {}, id) ? index.aliases[id] : id)
  const files = new Map()
  const notes = new Map((library?.notes ?? []).map((n) => [n.id, n]))
  const records =
    library?.items ??
    Object.entries(index.articles).map(([id, uses]) => ({
      id,
      title: uses[0]?.paperOriginal || uses[0]?.paperTitle,
      files: Object.values(index.pdfs)
        .filter((f) => f.parent === id)
        .map((f) => f.attachment),
    }))
  function mapFile(file) {
    const id = file.id ?? file.attachment,
      pdf = index.pdfs[id] ?? {}
    const path = pdf.source || file.source || file.path || ""
    files.set(id, {
      ...file,
      id,
      parent: file.itemId ?? file.parent,
      source: path,
      file: pdf.file || path.split(/[\\/]/).at(-1) || file.title || id,
      attachment: id,
    })
  }
  for (const f of library?.files ?? Object.values(index.pdfs)) mapFile(f)
  function mapItem(item) {
    const uses = index.articles?.[item.id] ?? []
    const linked = localProjects.filter((p) => item.projectIds?.includes(p.id))
    const leads = new Map()
    for (const u of uses)
      for (const s of index.topics[u.topic]?.candidates ?? []) leads.set(s.id, s.title)
    const versions = unique(item.files ?? [])
      .map((id) => files.get(id))
      .filter((f) => f?.parent === item.id)
    const primary = versions.find((f) => f.id === uses[0]?.pdf) ?? versions[0]
    const name =
      item.translatedTitle ||
      item.titleZh ||
      uses[0]?.paperTitle ||
      item.title ||
      versions[0]?.file ||
      item.id
    const original = item.title || uses[0]?.paperOriginal
    const creators = (item.creators ?? []).filter(Boolean)
    const tags = unique(item.tags ?? [])
    const ids = unique(uses.map((u) => u.literatureId))
    const itemNotes = (item.notes ?? []).map((k) => notes.get(k)).filter(Boolean)
    const terms = clean(
      [
        item.id,
        name,
        original,
        item.titleEn,
        item.shortTitle,
        item.fields?.shortTitle,
        item.fields?.citationKey,
        item.year,
        item.doi,
        item.issn,
        item.isbn,
        item.publication,
        item.fields?.publisher,
        item.abstract,
        labelType(item.type),
        ...tags,
        ...creators,
        ...ids,
        ...linked.map((p) => p.title),
        ...versions.flatMap((f) => [f.file, f.id]),
        ...uses.flatMap((u) => [
          u.project,
          u.title,
          u.purpose,
          u.topic,
          u.paperOriginal,
          u.paperTitle,
        ]),
        ...leads.values(),
        ...itemNotes.map((n) => n.title),
      ].join(" "),
    )
    return {
      ...item,
      fields: item.fields ?? {},
      ids,
      name,
      original,
      creators,
      tags,
      versions,
      primary,
      uses,
      linked,
      leads,
      terms,
      notes: itemNotes,
    }
  }
  const papers = records.map(mapItem)
  const works = [...catalog.nodes.values()]
    .filter(
      (n) =>
        n.kind === "asset" &&
        catalog.nodes.get(catalog.paths.get(n.key)?.[0])?.name === "论文与科研成果",
    )
    .map((n) => ({
      id: n.key,
      name: n.name,
      asset: n,
      terms: clean([n.key, n.name, n.scope, ...n.aliases].join(" ")),
    }))
  const byId = new Map(papers.map((r) => [r.id, r]))
  const projects = unique(papers.flatMap((r) => r.uses.map((u) => u.project)))
  function cite(row, file = row.primary, page) {
    if (row.asset) return reference(row.id)
    const label = page ? "PDF 第 " + page + " 页" : "题录"
    return {
      kind: "material",
      projectId: null,
      sourceId: "paper:" + (file?.id ?? row.id) + (page ? "@" + page : ""),
      version: file?.sha256 || (file ? catalog.version : row.id),
      title: row.name,
      source: [row.ids[0] || row.year, label].filter(Boolean).join(" · "),
      text: [
        citation(row),
        file?.source && file.source + (page ? "#page=" + page : ""),
        file ? "版本 " + file.id : "未附原文 · " + row.id,
      ]
        .filter(Boolean)
        .join("\n"),
    }
  }
  function merge(item, file) {
    if (!item?.id) return false
    const old = byId.get(item.id)
    if (old && (item.revision ?? 0) <= (old.revision ?? 0)) return false
    if (!old && (!file?.id || file.itemId !== item.id)) return false
    if (file) mapFile(file)
    const row = mapItem(item)
    if (old) papers[papers.indexOf(old)] = row
    else papers.unshift(row)
    byId.set(item.id, row)
    return true
  }
  return { library, alias, files, papers, byId, works, projects, localProjects, cite, merge }
}

export function citation(row) {
  const { publisher, volume, issue, pages } = row.fields
  const publication = [
    row.publication || publisher,
    volume && volume + (issue ? "(" + issue + ")" : ""),
    pages,
  ]
    .filter(Boolean)
    .join(", ")
  return unique([
    row.creators.join(", "),
    row.year && "(" + row.year + ")",
    row.original || row.name,
    publication,
    row.doi
      ? "https://doi.org/" + row.doi.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "")
      : row.isbn
        ? "ISBN " + row.isbn
        : row.fields.url,
  ]).join(". ")
}

export function organise(data, { collections, members }, annotations, recent) {
  const folders = new Map()
  for (const c of collections) folders.set(c.id, { ...c, children: [], path: [c.name], count: 0 })
  const roots = []
  for (const f of folders.values()) {
    const chain = new Set([f.id])
    let parent = folders.get(f.parentId)
    while (parent && !chain.has(parent.id)) {
      chain.add(parent.id)
      f.path.unshift(parent.name)
      parent = folders.get(parent.parentId)
    }
    if (!parent && folders.has(f.parentId)) folders.get(f.parentId).children.push(f)
    else roots.push(f)
  }
  for (const level of [roots, ...Array.from(folders.values(), (f) => f.children)])
    level.sort((a, b) => collator.compare(a.name, b.name))
  const tags = new Map(),
    types = new Map()
  const counts = {
    all: 0,
    reading: 0,
    annotated: 0,
    notes: 0,
    links: 0,
    waiting: 0,
    missing: 0,
    unfiled: 0,
  }
  const rows = data.papers.map((row) => {
    const direct = unique(members[row.id] ?? []).filter((id) => folders.has(id))
    const all = new Set()
    for (const id of direct) {
      let f = folders.get(id)
      while (f && !all.has(f.id)) {
        f.count++
        all.add(f.id)
        f = folders.get(f.parentId)
      }
    }
    const annotated = row.versions.reduce(
      (count, f) => count + (annotations.get(f.id)?.length ?? 0),
      0,
    )
    const last = row.versions
      .map(
        (f) =>
          recent[f.id] ??
          (Number.isFinite(f.lastRead) && f.lastRead > 0
            ? { id: f.id, at: f.lastRead < 1e12 ? f.lastRead * 1000 : f.lastRead }
            : null),
      )
      .filter(Boolean)
      .sort((a, b) => b.at - a.at)[0]
    const flags = {
      all: true,
      reading: !!last,
      annotated: annotated > 0,
      notes: row.notes.length > 0,
      links: row.uses.length > 0 || row.linked.length > 0,
      waiting: row.status === "pending",
      missing: !row.versions.length,
      unfiled: !direct.length,
    }
    for (const k in flags) if (flags[k]) counts[k]++
    for (const t of row.tags) tags.set(t, (tags.get(t) ?? 0) + 1)
    if (row.type) types.set(row.type, (types.get(row.type) ?? 0) + 1)
    return {
      ...row,
      direct,
      folders: all,
      annotated,
      last,
      flags,
      folderTerms: clean([...all].map((id) => folders.get(id).name).join(" ")),
    }
  })
  const options = (m) => [...m].sort(([a, n], [b, k]) => k - n || collator.compare(a, b))
  return { rows, folders, roots, counts, tags: options(tags), types: options(types) }
}

// Search both common English spellings and the corresponding Chinese term.
const equivalents = [
  ["飞艇", "airship", "dirigible"],
  ["平流层", "stratospher"],
  ["侧风", "crosswind", "cross wind", "cross-wind", "lateral wind"],
  ["风场", "wind field", "windfield"],
  ["风扰", "wind disturbance"],
  ["降落", "着陆", "landing"],
  ["轨迹", "trajectory"],
  ["航迹跟踪", "路径跟踪", "path tracking", "path-tracking"],
  ["推进", "propulsion"],
  ["螺旋桨", "propeller"],
  ["光伏", "photovoltaic"],
  ["电池", "battery"],
  ["传热", "heat transfer"],
  ["低速", "low speed", "low-speed"],
  ["侧滑", "sideslip", "side slip"],
  ["返场", "return flight", "return to base"],
]
export const alternatives = (w) => equivalents.find((set) => set.includes(w)) ?? [w]
export function filterRows(data, grouped, view) {
  const words = clean(view.query).split(" ")
  const rows = view.works ? data.works : grouped.rows
  const matches = rows.filter(
    (r) =>
      (view.works ||
        ((!view.project ||
          r.linked.some((p) => p.id === view.project) ||
          r.uses.some((u) => u.project === view.project)) &&
          (!view.tag || r.tags.includes(view.tag)) &&
          (!view.type || view.type === r.type) &&
          (!view.collection || r.folders.has(view.collection)) &&
          r.flags[view.scope])) &&
      words.every((w) =>
        alternatives(w).some((term) => r.terms.includes(term) || r.folderTerms?.includes(term)),
      ),
  )
  const name = (a, b) => collator.compare(a.name, b.name)
  if (view.scope === "reading" && !view.works)
    matches.sort((a, b) => b.last.at - a.last.at || name(a, b))
  else if (view.sort === "name") matches.sort(name)
  else if (view.sort === "added" && !view.works)
    matches.sort(
      (a, b) => String(b.dateAdded ?? "").localeCompare(String(a.dateAdded ?? "")) || name(a, b),
    )
  else if (view.sort === "year" && !view.works)
    matches.sort((a, b) => Number(b.year || 0) - Number(a.year || 0) || name(a, b))
  else if (words[0]) {
    const rank = (r) =>
      words.filter((w) => clean([r.name, r.original, r.ids?.join(" ")].join(" ")).includes(w))
        .length
    const scores = new Map(matches.map((r) => [r.id, rank(r)]))
    matches.sort((a, b) => scores.get(b.id) - scores.get(a.id))
  }
  return matches
}

export function annotationsByFile(list) {
  const result = new Map()
  for (const a of list) {
    if (!result.has(a.fileId)) result.set(a.fileId, [])
    result.get(a.fileId).push(a)
  }
  return result
}

export function initView(data, state, revealId) {
  const [key, pin, coords] = revealId?.split("@") ?? []
  const selected = data.alias(state.version ?? key),
    record = data.alias(state.id ?? key)
  const file = data.files.get(selected)
  const page = state.page ?? Number(pin || 0)
  const stale = !!selected && !file && !data.byId.has(selected)
  const mismatch = file && state.id && record !== file.parent && data.byId.has(record)
  return {
    query: state.query ?? "",
    anchor: state.page === undefined && coords ? coords.split(",").map(Number) : state.anchor,
    project: state.project ?? "",
    works: state.works === true,
    id: state.works ? (state.id ?? "") : file?.parent || record || "",
    focus: state.focus ?? !!key,
    version: file?.id || "",
    page: file && !mismatch && Number.isInteger(page) && page >= 1 && page <= file.pages ? page : 0,
    zoom: state.zoom >= 50 && state.zoom <= 300 ? state.zoom : 100,
    scroll: state.scroll ?? 0,
    scope: [
      "all",
      "reading",
      "annotated",
      "notes",
      "links",
      "waiting",
      "missing",
      "unfiled",
    ].includes(state.scope)
      ? state.scope
      : "all",
    collection: state.collection ?? "",
    tag: state.tag ?? "",
    type: state.type ?? "",
    sort: state.sort ?? "auto",
    shelf: state.shelf !== false,
    expanded: state.expanded ?? [],
    warning:
      stale || mismatch
        ? "找不到原引用的版本，请重新选择题录。"
        : page && (!file || page > file.pages)
          ? "原页序超出该版本，请核对页码。"
          : "",
  }
}
