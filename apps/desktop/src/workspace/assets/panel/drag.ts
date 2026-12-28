import type { PointerEvent } from "react"
import type { AssetPanelProps, AssetNode } from "../contracts"

// Use the visible reading, including when it is a supplement of an asset
// or a different chapter in a shared manual. Never dereference file paths.
function sectionText(body: Element, heading: Element | null) {
  const range = new Range()
  range.selectNodeContents(body)
  if (heading) {
    range.setStartBefore(heading)
    for (const h of body.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
      if (
        h.tagName <= heading.tagName &&
        heading.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING
      ) {
        range.setEndBefore(h)
        break
      }
    }
  }
  const copy = range.cloneContents()
  for (const math of copy.querySelectorAll(".katex")) {
    const tex = math.querySelector("annotation")?.textContent
    if (tex) math.replaceWith("$" + tex + "$")
  }
  for (const el of copy.querySelectorAll("td,th")) el.append("\t")
  for (const el of copy.querySelectorAll("p,li,pre,br,tr,h1,h2,h3,h4,h5,h6,.katex-display"))
    el.append("\n")
  return copy.textContent?.trim()
}

export function assetDrag(
  e: PointerEvent<HTMLDivElement>,
  node: AssetNode | undefined,
  drag: AssetPanelProps["dragAsset"],
) {
  if (
    !drag ||
    !e.isPrimary ||
    e.button !== 0 ||
    e.shiftKey ||
    e.pointerType === "touch" ||
    !(e.target instanceof Element)
  )
    return
  const key = e.target.closest<HTMLElement>("[data-asset-drag]")?.dataset.assetDrag
  if (key) return drag(e, key)
  if (!node) return
  const doc = e.target.closest(".joint-doc")
  const body = doc?.querySelector(".joint-scroll")
  if (!doc || !body) return
  const source = doc.querySelector(".joint-heading b")?.textContent ?? node.name
  const selection = window.getSelection()
  if (
    selection?.rangeCount &&
    !selection.isCollapsed &&
    body.contains(selection.anchorNode) &&
    body.contains(selection.focusNode) &&
    Array.from(selection.getRangeAt(0).getClientRects()).some(
      (r) =>
        e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom,
    )
  ) {
    const text = selection.toString()
    if (text.trim()) return drag(e, node.key, { text, source })
  }
  const heading = e.target.closest("h1,h2,h3,h4,h5,h6")
  if (!heading && !e.target.closest(".joint-heading b")) return
  const text = sectionText(body, heading)
  if (text) drag(e, node.key, { text, source, title: heading?.textContent ?? source })
}
