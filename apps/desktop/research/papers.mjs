import { createHash } from "node:crypto"
import { readFile, lstat, realpath } from "node:fs/promises"
import { resolve, isAbsolute, extname } from "node:path"

// The UI can ask for a page number and a published attachment key, never a path.
export async function paperPage(index, key, page, renderPage) {
  if (!renderPage) throw Error("请在安装版工作台中阅读 PDF")
  const pdf = typeof key === "string" && Object.hasOwn(index.pdfs, key) && index.pdfs[key]
  if (
    !pdf ||
    pdf.attachment !== key ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > pdf.pages ||
    !isAbsolute(pdf.source) ||
    extname(pdf.source).toLowerCase() !== ".pdf"
  )
    throw Error("请核对登记版本和页序")
  const file = resolve(pdf.source)
  const info = await lstat(file).catch(() => null)
  if (!info?.isFile() || info.size !== pdf.bytes || (await realpath(file)) !== file)
    throw Error("原件位置或长度已变化，请核对文献目录")
  const bytes = await readFile(file)
  if (createHash("sha256").update(bytes).digest("hex") !== pdf.sha256)
    throw Error("PDF 与登记版本不一致")
  const png = await renderPage(bytes, page, pdf.pages)
  if (!png.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    throw Error("未取得可显示的页面")
  return { page, image: "data:image/png;base64," + png.toString("base64") }
}
