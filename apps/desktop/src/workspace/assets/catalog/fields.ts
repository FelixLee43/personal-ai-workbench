import type { AssetIssue } from "../contracts"

export class CatalogError extends Error {
  constructor(readonly issue: AssetIssue) {
    super(issue.message)
  }
}

export function fail(code: string, message: string, key?: string): never {
  throw new CatalogError({ severity: "error", code, message, ...(key && { key }) })
}

type Reader<T> = (value: unknown, at: string) => T

export function object(value: unknown, at: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("invalid_field", `${at} 应为对象`)
  return value as Record<string, unknown>
}

// Copy only declared fields. Omitted optional fields stay absent in the catalog.
export function fields<T extends object>(schema: { [K in keyof T]-?: Reader<T[K]> }): Reader<T> {
  return (value, at) => {
    const raw = object(value, at)
    const result = {} as T
    for (const field in schema) {
      const parsed = schema[field](raw[field], `${at}.${field}`)
      if (parsed !== undefined) result[field] = parsed
    }
    return result
  }
}

export function optional<T>(read: Reader<T>): Reader<T | undefined> {
  return (value, at) => (value === undefined ? undefined : read(value, at))
}

export function list<T>(read: Reader<T>): Reader<T[]> {
  return (value, at) => {
    if (!Array.isArray(value)) fail("invalid_field", `${at} 应为数组`)
    return Array.from(value, (item, i) => read(item, `${at}[${i}]`))
  }
}

export function string(value: unknown, at: string): string {
  if (typeof value !== "string") fail("invalid_field", `${at} 应为字符串`)
  return value
}

export function text(value: unknown, at: string): string {
  const s = string(value, at)
  if (!s.trim()) fail("invalid_field", `${at} 不能为空`)
  return s
}

export const strings = list(text)

export function distinct(value: unknown, at: string): string[] {
  const items = strings(value, at)
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item)) fail("duplicate_item", `${at} 存在重复项`, item)
    seen.add(item)
  }
  return items
}

export function oneOf<T extends string>(...choices: T[]): Reader<T> {
  return (value, at) => {
    const choice = choices.find((x) => x === value)
    if (!choice) fail("invalid_field", `${at} 仅允许 ${choices.join("、")}`)
    return choice
  }
}

export function flag(value: unknown, at: string): boolean {
  if (typeof value !== "boolean") fail("invalid_field", `${at} 应为布尔值`)
  return value
}

export function line(value: unknown, at: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    fail("invalid_line", `${at} 应为从 1 开始的整数行号`)
  return value
}

export function sha256(value: unknown, at: string): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))
    fail("invalid_sha256", `${at} 应为 64 位小写十六进制 SHA-256 摘要`)
  return value
}
