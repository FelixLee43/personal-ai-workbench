import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { Check, ChevronDown, ChevronRight, ChevronLeft, RotateCcw } from "lucide-react"
import "./model-picker.css"

export const labels = {
  none: "关闭",
  minimal: "最少",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
  max: "最大",
  ultra: "极致",
  persistent: "持续",
}
// The WebView top layer keeps the menu inside this window, outside the
// scrollable composer and neighbouring split panes' clipping boundaries.
function Picker({ label, value, title, options, disabled, select, reset }) {
  const [page, changePage] = useState(null)
  const trigger = useRef(null)
  const popup = useRef(null)
  const id = useId()
  const expanded = page !== null && !disabled
  const all = page === "all"
  const long = label === "模型" && options.length > 5
  const shown = !long || all ? options : options.filter((o, i) => i < 3 || o.value === value)
  function close() {
    changePage(null)
    trigger.current?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    if (disabled) changePage(null)
    if (!expanded) return
    const button = trigger.current
    const menu = popup.current
    const pane = button.closest(".rw-team")
    menu.showPopover()
    function align() {
      const anchor = button.getBoundingClientRect()
      if (!anchor.width || !anchor.height) return changePage(null)
      const bounds = pane.getBoundingClientRect()
      const margin = 8
      const composerTop = button.closest(".cs-compose,.rw-editor").getBoundingClientRect().top
      const limit = 420
      const needed = Math.min(menu.scrollHeight + 2, limit)
      // Leave the draft readable when the whole menu fits above the composer.
      const edge = composerTop >= needed + 2 * margin ? composerTop : anchor.top
      const top = edge - 2 * margin,
        bottom = innerHeight - anchor.bottom - 2 * margin
      const above = top >= needed || top >= bottom
      menu.style.maxHeight = Math.min(limit, Math.max(0, above ? top : bottom)) + "px"
      const w = menu.offsetWidth
      const start = bounds.width >= w + 2 * margin ? bounds.left + margin : margin
      const end = bounds.width >= w + 2 * margin ? bounds.right - margin : innerWidth - margin
      menu.style.left =
        Math.max(
          margin,
          Math.min(innerWidth - w - margin, Math.max(start, Math.min(anchor.left, end - w))),
        ) + "px"
      menu.style.top = (above ? edge - menu.offsetHeight - margin : anchor.bottom + margin) + "px"
      menu.dataset.side = above ? "above" : "below"
    }
    function outside(e) {
      if (!menu.contains(e.target) && !button.contains(e.target)) changePage(null)
    }
    const dismiss = () => changePage(null)
    align()
    const ro = new ResizeObserver(align)
    ro.observe(button)
    ro.observe(pane)
    ro.observe(button.closest(".cs-compose,.rw-editor"))
    window.addEventListener("resize", align)
    window.addEventListener("scroll", align, true)
    window.addEventListener("blur", dismiss)
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("focusin", outside, true)
    const initial = menu.querySelector('[aria-checked="true"]') ?? menu.querySelector("button")
    initial?.focus({ preventScroll: true })
    if (initial)
      menu.scrollTop =
        initial.offsetTop + initial.offsetHeight > menu.clientHeight
          ? initial.offsetTop - menu.clientHeight / 2
          : 0
    return () => {
      ro.disconnect()
      window.removeEventListener("resize", align)
      window.removeEventListener("scroll", align, true)
      window.removeEventListener("blur", dismiss)
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("focusin", outside, true)
      if (menu.matches(":popover-open")) menu.hidePopover()
    }
  }, [page, disabled, expanded])
  function navigate(e) {
    const entries = Array.from(popup.current.querySelectorAll("button"))
    const i = entries.indexOf(document.activeElement)
    if (e.key === "Tab") {
      close()
      return
    }
    if (e.key === "Escape") close()
    else if (e.key === "ArrowLeft" && all) changePage("main")
    else if (e.key === "ArrowRight" && e.target.dataset.more) changePage("all")
    else if (e.key === "ArrowDown") entries[(i + 1) % entries.length].focus()
    else if (e.key === "ArrowUp") entries[(i + entries.length - 1) % entries.length].focus()
    else if (e.key === "Home") entries[0].focus()
    else if (e.key === "End") entries.at(-1).focus()
    else return
    e.stopPropagation()
    e.preventDefault()
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="rw-picker"
        aria-label={label}
        title={label + " · " + title}
        aria-expanded={expanded}
        aria-haspopup="menu"
        aria-controls={expanded ? id : undefined}
        value={value ?? ""}
        disabled={disabled}
        onClick={() => changePage(expanded ? null : "main")}
        onKeyDown={(e) => {
          if (["ArrowDown", "ArrowUp"].includes(e.key)) {
            e.preventDefault()
            changePage("main")
          }
        }}
      >
        <span>{title}</span>
        <ChevronDown aria-hidden size={13} />
      </button>
      {expanded && (
        <div
          ref={popup}
          id={id}
          className="rw-picker-menu"
          data-kind={label === "模型" ? "model" : "effort"}
          popover="manual"
          role="menu"
          aria-label={label + "选项"}
          onKeyDown={navigate}
        >
          {all ? (
            <button
              type="button"
              tabIndex={-1}
              className="rw-picker-back"
              role="menuitem"
              onClick={() => changePage("main")}
            >
              <ChevronLeft size={15} />
              所有模型
            </button>
          ) : (
            <div className="rw-picker-title">{label}</div>
          )}
          {shown.map((o) => (
            <button
              key={o.value}
              type="button"
              role="menuitemradio"
              aria-checked={o.value === value}
              tabIndex={-1}
              onClick={() => {
                if (o.value !== value) select(o.value)
                close()
              }}
            >
              <span>{o.name}</span>
              {o.value === value && <Check aria-hidden size={16} />}
            </button>
          ))}
          {long && !all && (
            <>
              <hr />
              <button
                type="button"
                role="menuitem"
                data-more="true"
                tabIndex={-1}
                onClick={() => changePage("all")}
              >
                更多模型
                <ChevronRight size={15} />
              </button>
            </>
          )}
          {reset && !all && (
            <>
              <hr />
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => {
                  reset()
                  close()
                }}
              >
                恢复对话设置
                <RotateCcw size={14} />
              </button>
            </>
          )}
        </div>
      )}
    </>
  )
}

export function modelPicker(request) {
  let pending
  return function ModelPicker({ chat, changed, defaults, disabled }) {
    const [data, show] = useState(null)
    const [error, fail] = useState("")
    const [attempt, retry] = useState(0)
    const [prefs, setPrefs] = useState(window.researchDesk?.preferences)
    useEffect(() => {
      const sync = (e) => setPrefs(e.detail)
      window.addEventListener("wb:preferences", sync)
      return () => window.removeEventListener("wb:preferences", sync)
    }, [])
    useEffect(() => {
      let disposed = false
      pending ??= request({ kind: "chat_models" }).catch((e) => {
        pending = null
        throw e
      })
      pending
        .then((v) => {
          if (!disposed) show(v)
        })
        .catch((e) => {
          if (!disposed) fail(e.message)
        })
      return () => {
        disposed = true
      }
    }, [attempt])
    if (error)
      return (
        <button
          type="button"
          title={error}
          onClick={() => {
            fail("")
            retry(attempt + 1)
          }}
        >
          重试加载模型
        </button>
      )
    const choices = data?.choices ?? []
    const preferred = choices.find(
      (c) => c.model === prefs?.model && (!c.efforts.length || c.efforts.includes(prefs?.effort)),
    )
    if (preferred) defaults = prefs
    const model = chat.settings?.model || defaults?.model || data?.model
    const item = choices.find((c) => c.model === model)
    const current =
      (model === defaults?.model && defaults?.effort) ||
      (data?.model === model && data?.effort) ||
      item?.effort
    const effort = chat.settings?.effort || current
    function change(settings) {
      chat.settings = settings
      changed()
    }
    return (
      <div className="rw-models">
        <Picker
          label="模型"
          value={model}
          title={item?.name ?? model ?? "模型"}
          disabled={disabled || !choices.length}
          options={choices.map((m) => ({ name: m.name, value: m.model }))}
          reset={chat.settings ? () => change(undefined) : undefined}
          select={(id) => {
            const next = choices.find((m) => m.model === id)
            if (!next || next.model === (defaults?.model || data?.model)) return change(undefined)
            const depth = next.efforts.includes(effort) ? effort : next.effort
            change({ model: id, effort: next.efforts.length ? depth : undefined })
          }}
        />
        <Picker
          label="思考深度"
          value={effort}
          title={labels[effort] ?? (effort || "深度")}
          disabled={disabled || !item?.efforts.length}
          options={(item?.efforts ?? []).map((e) => ({ value: e, name: labels[e] ?? e }))}
          select={(depth) =>
            change(
              model === (defaults?.model || data.model) && current === depth
                ? undefined
                : { model, effort: depth },
            )
          }
        />
      </div>
    )
  }
}
