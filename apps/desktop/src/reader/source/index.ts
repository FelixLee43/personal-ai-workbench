import { invoke } from "@tauri-apps/api/core"
import { hasErrors, validId } from "../contracts"
import type {
  Diagnostic,
  DocumentSource,
  Manifest,
  ReaderRequest,
  ReadSources,
  Report,
} from "../contracts"

type FileReply = { id: "local"; path: string; text: string; modifiedAt?: number }
type Exchange<T> = {
  version: number
  id: string
  reply: { kind: "library"; value: T } | { kind: "error"; fault: { code: string; message: string } }
}

class ReadError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

async function request<T>(op: ReaderRequest): Promise<T> {
  const id = crypto.randomUUID()
  const response = await invoke<Exchange<T>>("exchange", {
    request: {
      version: 1,
      id,
      command: { kind: "workspace", action: { kind: "library", request: op } },
    },
  })
  if (response.version !== 1 || response.id !== id)
    throw new ReadError("source_mismatch", "文件服务响应版本或编号不匹配")
  const { reply } = response
  if (reply.kind === "error") throw new ReadError("source_" + reply.fault.code, reply.fault.message)
  if (reply.kind !== "library") throw new ReadError("source_reply", "未收到文件服务响应")
  return reply.value
}

const relative = (path: string) =>
  !/[\\:]/.test(path) && path.split("/").every((part) => part && part !== "." && part !== "..")

function checkManifest({ root, guide, paths }: Manifest) {
  const directory = /^(?:[a-z]:)?\/(.+)$/i.exec(root)?.[1]
  if (
    typeof root !== "string" ||
    !(/^[a-z]:$/i.test(root) || (directory && relative(directory))) ||
    guide?.version !== 1 ||
    !validId(guide.datasetId) ||
    typeof guide.title !== "string" ||
    !guide.title.trim() ||
    !Array.isArray(guide.include) ||
    !Array.isArray(guide.exclude) ||
    (guide.groups !== undefined &&
      (!Array.isArray(guide.groups) || !guide.groups.every(validId))) ||
    !Array.isArray(paths) ||
    new Set(paths).size !== paths.length ||
    paths.some((p) => typeof p !== "string" || !/\.(md|markdown)$/i.test(p) || !relative(p))
  )
    throw new ReadError("manifest_invalid", "清单来源或相对文件路径无效")
}

// One explicit refresh. Keep the exact UTF-8 text, including BOM and line endings.
// An interrupted read must never replace the previous complete set of sources.
export const readSources: ReadSources = async () => {
  const diagnostics: Diagnostic[] = []
  let path: string | undefined
  try {
    const report = await request<Report<Manifest>>({ kind: "reader_manifest" })
    diagnostics.push(...report.diagnostics)
    if (report.value === null || hasErrors(diagnostics)) return { value: null, diagnostics }
    checkManifest(report.value)
    const { root, guide, paths } = report.value
    const documents: DocumentSource[] = []
    const modifiedAt: Record<string, number> = {}
    for (path of paths) {
      const full = root + "/" + path
      const file = await request<FileReply>({ kind: "markdown", id: "local", path: full })
      if (file.id !== "local" || file.path !== full || typeof file.text !== "string")
        throw new ReadError("source_mismatch", "文件响应与本次读取位置不一致")
      documents.push({ path, text: file.text })
      if (
        typeof file.modifiedAt === "number" &&
        Number.isSafeInteger(file.modifiedAt) &&
        file.modifiedAt >= 0 &&
        file.modifiedAt <= 8640000000000000
      )
        modifiedAt[path] = file.modifiedAt
    }
    return { value: { root, guide, documents, modifiedAt }, diagnostics }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    diagnostics.push({
      stage: "source",
      severity: "error",
      code: error instanceof ReadError ? error.code : "source_failed",
      message: (path ? "读取正文失败，" : "读取清单失败，") + reason,
      ...(path && { at: { path, line: 1, endLine: 1 } }),
    })
    return { value: null, diagnostics }
  }
}
