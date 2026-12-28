import { memo, useEffect, useLayoutEffect, useRef, useState } from "react"
import { GlobalWorkerOptions, TextLayer, getDocument } from "pdfjs-dist/build/pdf.mjs"
import { clamp, position } from "./geometry.mjs"

// Bundled by resources.mjs. PDF bytes come only from the checked host request.
const base = new URL("./", document.baseURI).href
GlobalWorkerOptions.workerSrc = base + "pdf.worker.js"

function decode64(content) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(content)
  const data = atob(content)
  const bytes = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i)
  return bytes
}
export function pdfTask(file, { base64, bytes, sha256 }) {
  if ((!base64 && !bytes?.length) || !sha256 || (file.sha256 && file.sha256 !== sha256))
    throw Error("原件版本已变化，请重新打开题录")
  return getDocument({
    data: bytes ?? decode64(base64),
    cMapUrl: base,
    standardFontDataUrl: base,
    iccUrl: base,
    wasmUrl: base,
    useWorkerFetch: true,
    useWasm: false,
    disableWorkerRendering: true,
    isEvalSupported: false,
    enableXfa: false,
  })
}
export function useDocument(file, request, start) {
  const [view, set] = useState(null)
  useEffect(() => {
    let closed = false,
      task
    async function open() {
      const source = await request({ kind: "library_pdf", key: file.id })
      if (closed) return
      task = pdfTask(file, source)
      const doc = await task.promise
      if (closed) return
      if (file.pages && doc.numPages !== file.pages)
        throw Error("原件页数与登记信息不符，请核对当前版本")
      const initial = (await doc.getPage(clamp(start || 1, 1, doc.numPages))).getViewport({
        scale: 1,
      })
      if (closed) return
      set({ doc, estimated: initial.height / initial.width, labels: [] })
      const labels = await doc.getPageLabels().catch(() => null)
      if (!closed && labels) set((current) => ({ ...current, labels }))
    }
    open().catch((e) => {
      if (!closed)
        set({
          error:
            e.name === "PasswordException"
              ? "文件受密码保护，暂时不能在此阅读。"
              : e.message || "原文加载失败",
        })
    })
    return () => {
      closed = true
      task?.destroy().catch(() => {})
    }
  }, [file.id, file.sha256])
  return view
}

export async function resolvePage(doc, dest) {
  const target = typeof dest === "string" ? await doc.getDestination(dest) : dest
  if (!target?.length) return null
  const i = Number.isInteger(target[0]) ? target[0] : await doc.getPageIndex(target[0])
  return i >= 0 && i < doc.numPages ? i + 1 : null
}
function PageComponent({
  doc,
  number,
  width,
  height,
  top,
  records,
  measure,
  register,
  query,
  focus,
  inspect,
  areaPreview,
  dragArea,
}) {
  const paper = useRef(null)
  const [viewport, setViewport] = useState(null)
  const [issue, note] = useState("")
  useLayoutEffect(() => {
    const container = paper.current
    let canceled = false,
      render,
      textLayer,
      page
    const canvas = document.createElement("canvas")
    const element = document.createElement("div")
    canvas.dataset.page = String(number)
    canvas.setAttribute("aria-label", "PDF 第 " + number + " 页")
    element.className = "pr-text textLayer"
    async function draw() {
      page = await doc.getPage(number)
      if (canceled) return
      const dimensions = page.getViewport({ scale: 1 })
      measure(number, dimensions.height / dimensions.width)
      const view = page.getViewport({ scale: width / dimensions.width })
      setViewport(view)
      // Bound memory on high-DPI displays and tall charts, retaining exact CSS geometry.
      const scale = Math.min(
        window.devicePixelRatio || 1.0,
        2,
        Math.sqrt(8000000 / (view.width * view.height)),
        8192 / Math.max(view.width, view.height),
      )
      canvas.width = Math.ceil(view.width * scale)
      canvas.height = Math.ceil(view.height * scale)
      const ctx = canvas.getContext("2d", { alpha: false })
      ctx.fillStyle = "#ffffff"
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      element.style.setProperty("--total-scale-factor", view.scale * view.userUnit)
      container.replaceChildren(canvas, element)
      render = page.render({
        canvasContext: ctx,
        canvas,
        viewport: view,
        transform: [scale, 0, 0, scale, 0, 0],
      })
      textLayer = new TextLayer({
        container: element,
        viewport: view,
        textContentSource: page.streamTextContent(),
      })
      const textReady = textLayer
        .render()
        .then(() => {
          if (canceled) return
          register(number, { element, textLayer, viewport: view })
          element.dataset.ready = "true"
          if (!textLayer.textDivs.some((d) => d.textContent.trim()))
            note("此页无文字层，可框选区域")
        })
        .catch(() => {
          if (!canceled) {
            register(number, { element, textLayer: { textDivs: [] }, viewport: view })
            note("此页无法提取文字，可框选区域")
          }
        })
      await Promise.all([render.promise, textReady])
      if (!canceled) canvas.dataset.ready = "true"
    }
    note("")
    draw().catch((e) => {
      if (!canceled) note("第 " + number + " 页读取失败 · " + e.message)
    })
    return () => {
      canceled = true
      register(number, null)
      render?.cancel()
      textLayer?.cancel()
      container.replaceChildren()
      canvas.height = canvas.width = 0
      page?.cleanup()
    }
  }, [doc, register, measure, number, width])
  useEffect(() => {
    const el = paper.current
    const apply = () => {
      for (const span of el.querySelectorAll(".pr-text span")) {
        span.classList.toggle(
          "pr-find-match",
          !!query && span.textContent.toLowerCase().includes(query),
        )
      }
    }
    if (!query) {
      apply()
      return
    }
    const observer = new MutationObserver(apply)
    observer.observe(el, { subtree: true, childList: true })
    apply()
    return () => observer.disconnect()
  }, [query, width])
  return (
    <div
      data-page={number}
      className="pr-page"
      style={{ width, height, top }}
      aria-label={"PDF 第 " + number + " 页"}
    >
      <div className="pr-paper" ref={paper} />
      {viewport && areaPreview && (
        <div
          className="pr-area-preview"
          title="拖动区域引用"
          onPointerDown={dragArea}
          style={position(viewport, areaPreview)}
        />
      )}
      {viewport &&
        records.map(({ item, rects }) => (
          <div
            key={item.id}
            className="pr-mark"
            data-area={item.type === "area" || item.type === "image"}
            data-focus={focus === item.id}
            style={{ "--mark": /^#[a-f0-9]{6}$/i.test(item.color) ? item.color : "#ffd400" }}
          >
            {rects.map((rect, i) => (
              <span key={i} style={position(viewport, rect)} />
            ))}
            <button
              title={item.comment || item.text || "查看批注"}
              aria-label={"第 " + number + " 页批注"}
              style={{ top: position(viewport, rects[0]).top }}
              onClick={() => inspect(item)}
            />
          </div>
        ))}
      {issue && <small className="pr-page-status">{issue}</small>}
    </div>
  )
}
export const Page = memo(PageComponent)
