// Only an already indexed citation in this edition can be opened. Never accept a
// webview path, follow a junction, run a program, or silently use a newer file.
import { readFileSync, lstatSync, realpathSync } from "node:fs"
import { extname, join, relative, resolve, sep, isAbsolute } from "node:path"
import { createHash } from "node:crypto"
import { home, assetRoot, libraryRoot, toolsRoot, experimentRoot } from "./load.mjs"

function exactFile(path) {
  const file = resolve(path)
  const root = [home, assetRoot, libraryRoot, toolsRoot, experimentRoot].find((dir) =>
    file.startsWith(dir + sep),
  )
  if (!root || !isAbsolute(path) || realpathSync.native(root) !== root)
    throw Error("该资料仅提供位置")
  let current = root
  for (const segment of relative(root, file).split(sep)) {
    if (!segment || segment.startsWith(".") || segment.includes(":")) throw Error("资料路径不符")
    current = join(current, segment)
    if (lstatSync(current).isSymbolicLink()) throw Error("资料包含链接")
  }
  if (realpathSync.native(file) !== file) throw Error("资料位置已变")
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error("请从原批次查阅大文件")
  return file
}
export function readEvidence(links, index, anchorOverride) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= links.records.length)
    throw Error("未登记的引用")
  const record = links.records[index]
  if (
    anchorOverride !== undefined &&
    (record.anchor ||
      typeof anchorOverride !== "string" ||
      !/^L\d+(?:-L?\d+)?$/.test(anchorOverride) ||
      record.path.toLowerCase().endsWith(".png"))
  )
    throw Error("行段无法与材料对应")
  const ext = extname(record.path).toLowerCase()
  if (
    record.openMode === "locate" ||
    record.resolution === "invalid-anchor" ||
    !record.sha256 ||
    ![".md", ".txt", ".csv", ".json", ".png"].includes(ext)
  )
    throw Error("该资料仅提供位置")
  const file = exactFile(record.path)
  const bytes = readFileSync(file)
  if (createHash("sha256").update(bytes).digest("hex") !== record.sha256)
    throw Error("原始资料已变化，请核对批次并刷新")
  if (ext === ".png") {
    if (
      bytes.length > 1800000 ||
      !bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
    )
      throw Error("图片不适合直接预览")
    return { image: "data:image/png;base64," + bytes.toString("base64") }
  }
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  const lines = source.split(/\r?\n/)
  let first = 1,
    last = lines.length
  if (record.anchor || anchorOverride) {
    const match = /^L(\d+)(?:-L?(\d+))?$/.exec(record.anchor || anchorOverride)
    if (!match) throw Error("此处只支持行号定位，请核对原章节")
    first = Number(match[1])
    last = Number(match[2] ?? match[1])
    if (first < 1 || last < first || last > lines.length) throw Error("原行段失效")
  }
  const end = Math.min(last, first + 249)
  const text = lines.slice(first - 1, end).join("\n")
  return {
    first,
    last: end,
    more: end < last || text.length > 50000,
    text: text.slice(0, 50000),
    markdown: ext === ".md",
  }
}
