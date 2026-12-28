import {
  WorkspaceError,
  type DocumentBody,
  type DocumentKey,
  type Exchange,
  type WorkspaceStorage,
} from "../api"

function validateKey(key: DocumentKey) {
  if (
    !/^abc:(root|project:[ABC]|boards|window:[a-zA-Z0-9_-]{1,64})$/.test(key) &&
    !/^catalog:[a-z][a-z0-9_-]{0,47}:(root|project:[a-z][a-z0-9_-]{0,47})$/.test(key)
  )
    throw new WorkspaceError("invalid", "工作区文档名称无效")
}

function validateBody(body: DocumentBody | null, key: DocumentKey) {
  if (!body || body.schema !== 1)
    throw new WorkspaceError("unsupported_version", "工作区文档版本不受支持")
  if (!body.data || typeof body.data !== "object" || Array.isArray(body.data))
    throw new WorkspaceError("invalid", "工作区文档内容无效")
  const record = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v)
  if (
    key.startsWith("catalog:") &&
    (body.data.scope !== key || !record(body.data.layout) || !record(body.data.boards))
  )
    throw new WorkspaceError("invalid", "科研目录与保存内容不匹配")
  if (new TextEncoder().encode(JSON.stringify(body)).length > 512 * 1024)
    throw new WorkspaceError("too_large", "文档超过 512 KiB，请减少内容后保存")
}

// SQLite replies can have their JSON keys in a different order from the WebView.
function normalized(value: DocumentBody | null) {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
}

export function createWorkspaceStorage(exchange: Exchange): WorkspaceStorage {
  const confirmed = new Map<DocumentKey, number>()
  async function request(action: Parameters<Exchange>[0]) {
    const { key } = action
    const snapshot = await exchange(action, "ws-" + crypto.randomUUID())
    if (
      !snapshot ||
      snapshot.key !== key ||
      !Number.isSafeInteger(snapshot.revision) ||
      snapshot.revision < 0 ||
      (snapshot.revision === 0 && snapshot.body !== null) ||
      (action.kind === "save" &&
        snapshot.revision !== action.base + 1 &&
        !(
          action.base > 0 &&
          snapshot.revision === action.base &&
          normalized(snapshot.body) === normalized(action.body)
        ))
    )
      throw new WorkspaceError("invalid", "工作区回执与预期文档或版本不符，请重新读取")
    if (snapshot.revision > 0) validateBody(snapshot.body, key)
    if (snapshot.revision < (confirmed.get(key) ?? 0))
      throw new WorkspaceError("stale", "收到旧版本，请重新读取")
    confirmed.set(key, snapshot.revision)
    return snapshot
  }
  return {
    async patch(key, base, boards, marks) {
      validateKey(key)
      if (confirmed.get(key) !== base) throw new WorkspaceError("stale", "请先核对当前画布版本")
      if (new TextEncoder().encode(JSON.stringify({ boards, marks })).length > 512 * 1024)
        throw new WorkspaceError("too_large", "画布提交超过 512 KiB，请减少摘录")
      return request({ kind: "patch", key, base, boards, marks })
    },
    async read(key) {
      validateKey(key)
      return request({ kind: "read", key })
    },
    async save(key, base, body) {
      validateKey(key)
      if (!Number.isSafeInteger(base) || base < 0 || base >= Number.MAX_SAFE_INTEGER)
        throw new WorkspaceError("invalid", "文档版本无效")
      if (confirmed.get(key) !== base)
        throw new WorkspaceError("stale", "请先读取当前文档并核对版本")
      validateBody(body, key)
      return request({ kind: "save", key, base, body: structuredClone(body) })
    },
  }
}
