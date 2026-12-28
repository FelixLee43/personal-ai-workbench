import { useRef, useState } from "react"
import { Plus, LoaderCircle, X } from "lucide-react"
import { pdfTask } from "./pdf/Document.jsx"

function encode(bytes) {
  if (bytes.toBase64) return bytes.toBase64()
  let data = ""
  for (let i = 0; i < bytes.length; i += 32768)
    data += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(data)
}

export function importButton(request) {
  return function ImportPdf({ onImported }) {
    const input = useRef(null)
    const [progress, set] = useState("")
    const [notice, report] = useState("")
    async function add(file) {
      if (!file || progress) return
      let task, ticket
      report("")
      set("核对文件")
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const sha256 = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
          (b) => b.toString(16).padStart(2, "0"),
        ).join("")
        task = pdfTask({ sha256 }, { sha256, bytes })
        const doc = await task.promise
        const { info } = await doc.getMetadata().catch(() => ({}))
        const pages = doc.numPages
        await task.destroy()
        task = null
        const receipt = await request({
          kind: "library_import_begin",
          name: file.name,
          size: file.size,
          sha256,
        })
        ticket = receipt.ticket
        const step = 1536 * 1024
        for (let offset = 0; offset < file.size; offset += step) {
          set("添加 " + Math.floor((offset / file.size) * 100) + "%")
          const part = new Uint8Array(await file.slice(offset, offset + step).arrayBuffer())
          await request({ kind: "library_import_chunk", ticket, offset, content: encode(part) })
        }
        const entry = await request({
          kind: "library_import_finish",
          ticket,
          pages,
          title: info?.Title,
        })
        ticket = null
        if (!entry.existing)
          window.dispatchEvent(new CustomEvent("wb:library-added", { detail: entry }))
        onImported?.(entry)
        report(
          entry.existing ? "这份原文已在库内，已定位。" : "已放入待核题录，可继续补充书目信息。",
        )
      } catch (e) {
        report(e.message || "无法读取该 PDF，请确认文件可打开。")
        if (ticket) await request({ kind: "library_import_cancel", ticket }).catch(() => {})
      } finally {
        if (task) await task.destroy().catch(() => {})
        set("")
      }
    }
    return (
      <>
        <button
          type="button"
          title="添加本地 PDF 到待核题录，原文件保留"
          aria-label="添加 PDF"
          disabled={!!progress}
          onClick={() => input.current?.click()}
        >
          {progress ? (
            <>
              <LoaderCircle />
              {progress}
            </>
          ) : (
            <Plus />
          )}
        </button>
        <input
          ref={input}
          type="file"
          hidden
          accept=".pdf,application/pdf"
          aria-label="选择本地 PDF"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ""
            void add(file)
          }}
        />
        {notice && (
          <div role="status" className="rw-import-result">
            {notice}
            <button onClick={() => report("")} aria-label="收起导入提示">
              <X />
            </button>
          </div>
        )}
      </>
    )
  }
}
