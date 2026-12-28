import { useLayoutEffect, useRef, useState, type RefObject } from "react"
import { sectionAt, sectionForEvent } from "../article"
import type { Article, ArticlePaneProps, Section } from "../contracts"
import { eventOf } from "./passages"

const compactWidth = 820

export function useNavigation(
  p: ArticlePaneProps,
  article: Article,
  box: RefObject<HTMLDivElement | null>,
  say: (s: string) => void,
) {
  const { reading, viewId } = p
  const [current, mark] = useState<Section>()
  const latest = useRef(reading)
  const pending = useRef(p.view.eventId)
  const restore = useRef(
    reading.rememberReader &&
      p.state.articleVersion === article.version &&
      typeof p.state.articleTop === "number" &&
      Number.isFinite(p.state.articleTop)
      ? p.state.articleTop
      : undefined,
  )
  const jumped = useRef<string | undefined>(undefined)
  const heads = useRef<{ block: HTMLElement; section: Section }[]>([])
  const visible = useRef(false)
  const [compact, resize] = useState(false)
  function report(section?: Section) {
    const position = latest.current.position
    const eventId = eventOf(section)
    if (
      position?.viewId !== viewId ||
      position.studyId !== article.id ||
      position.eventId !== eventId
    )
      latest.current.reportPosition({ viewId, studyId: article.id, ...(eventId && { eventId }) })
  }
  function track(active = true) {
    const el = box.current
    if (!el?.clientHeight) return
    const top = el.getBoundingClientRect().top
    const guide = top + (el.scrollTop ? Math.min(56, el.clientHeight * 0.22) : 2)
    let section: Section | undefined
    for (const h of heads.current) {
      if (h.block.getBoundingClientRect().top > guide) break
      section = h.section
    }
    if (!el.scrollTop && heads.current[0]?.section.at.line === 1) section = heads.current[0].section
    mark(section)
    if (active) report(section)
  }
  function go(line: number) {
    const el = box.current!
    const block =
      heads.current.find((h) => h.section.at.line === line)?.block ??
      Array.from(el.querySelectorAll<HTMLElement>("[data-start]")).find(
        (b) => Number(b.dataset.start) <= line && line <= Number(b.dataset.end),
      )
    if (!block) return say("此处没有可定位的正文。")
    el.scrollTop +=
      block.getBoundingClientRect().top -
      el.getBoundingClientRect().top -
      Math.min(20, el.clientHeight * 0.1)
    say("")
    track()
  }
  // A previously visited tab can be detached by Surface. Wait for a real
  // viewport before resolving an explicit jump, never scroll on position props.
  function flush() {
    const jump = latest.current.jump
    if (!jump) jumped.current = undefined
    else if (jumped.current === (jump.line ? "line:" + jump.line : jump.eventId)) return
    const eventId = jump?.eventId ?? pending.current
    if (!box.current?.clientHeight || !box.current.clientWidth) return
    const narrow = box.current.closest<HTMLElement>(".ar-reader")!.clientWidth < compactWidth
    if (narrow !== compact) return
    if (!jump && restore.current !== undefined) {
      box.current.scrollTop = restore.current
      restore.current = undefined
      pending.current = undefined
      return
    }
    restore.current = undefined
    if (jump?.line) {
      pending.current = undefined
      jumped.current = "line:" + jump.line
      go(jump.line)
      jump.consume()
      return
    }
    if (!eventId) return
    const section = sectionForEvent(article, eventId)
    pending.current = undefined
    if (section) go(section.at.line)
    else say("此记录没有可确认的正文小节。")
    if (jump) {
      jumped.current = jump.eventId
      jump.consume()
    }
  }
  useLayoutEffect(() => {
    latest.current = reading
  })
  useLayoutEffect(() => {
    const el = box.current!
    const pane = el.closest<HTMLElement>(".ar-reader")!
    heads.current = Array.from(el.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")).flatMap(
      (block) => {
        const line = Number(block.dataset.start)
        const section = sectionAt(article, line)
        return section?.at.line === line ? [{ block, section }] : []
      },
    )
    function measure() {
      if (!pane.clientWidth) {
        visible.current = false
        if (latest.current.position?.viewId === viewId) latest.current.reportPosition(null)
        return
      }
      const narrow = pane.clientWidth < compactWidth
      if (narrow !== compact) return resize(narrow)
      flush()
      track(
        (!visible.current && !!latest.current.trackOnShow) ||
          latest.current.position?.viewId === viewId,
      )
      visible.current = true
    }
    const observer = new ResizeObserver(measure)
    observer.observe(pane)
    observer.observe(el)
    observer.observe(el.querySelector(".aw-md")!)
    measure()
    return () => observer.disconnect()
  }, [article, viewId, compact])
  useLayoutEffect(() => {
    flush()
  }, [reading.jump])
  useLayoutEffect(
    () => () => {
      if (latest.current.position?.viewId === viewId) latest.current.reportPosition(null)
    },
    [viewId],
  )
  return { compact, current, go, track }
}
