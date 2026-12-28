import { useState } from "react"
import { MarkdownBody } from "../../src/workspace/files/markdown"

export function Packs({ catalog, choose }) {
  return (
    <div className="joint-packs">
      <span>工作包</span>
      {catalog.roots.map((key) => {
        const title = catalog.nodes.get(key).name
        return (
          <button key={key} type="button" onClick={() => choose(title)}>
            {title}
          </button>
        )
      })}
    </div>
  )
}

export function Reading({ catalog, node, tab, visit }) {
  const storageKey = "wb:chapter:" + catalog.sha256 + ":" + tab + ":" + node.key
  const [open, setOpen] = useState(() => localStorage.getItem(storageKey) === "1")
  if (node.kind !== "asset") return null
  function toggle() {
    if (open) localStorage.removeItem(storageKey)
    else localStorage.setItem(storageKey, "1")
    setOpen(!open)
  }
  return (
    <section className="joint-reading" data-key={node.key}>
      <button type="button" className="joint-primary" aria-expanded={open} onClick={toggle}>
        {open ? "收起技术正文" : "打开技术正文"}
      </button>
      {open && (
        <div className="joint-scroll">
          <MarkdownBody
            text={catalog.chapters.get(node.key)}
            open={(ref) => {
              if (catalog.nodes.has(ref)) visit(ref)
            }}
          />
        </div>
      )}
    </section>
  )
}
