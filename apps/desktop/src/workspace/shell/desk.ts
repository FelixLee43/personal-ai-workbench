import { useEffect } from "react"
import { sessions } from "../session/controller"
import type { ChatController, Clip, ResearchData } from "../api"
import type { Tab } from "./layout"
export type Landing = { x: number; y: number; slot: number }
export type Delivery = { token: string; tab?: Tab; clip?: Clip; point?: Landing; from: number }
type Draft = { role: string; clips: Clip[]; text: string; revision: number }
declare global {
  interface Window {
    localWorkbench?: {
      request: (op: Record<string, unknown>) => Promise<any>
      created?: string
    }
    researchHeader?: import("react").ComponentType<{
      browse: (kind: "assets" | "papers" | "tree") => void
      flush: () => Promise<boolean>
      find: () => void
      closed: boolean
      reopen: () => void
      restore: () => void
      back?: () => void
    }>
    researchDesk?: {
      request: (op: Record<string, unknown>) => Promise<any>
      slot: number
      blank?: boolean
      startup?: string
      version?: string
      preferences?: { startup: string; model?: string; effort?: string }
      title?: (key: string) => string | undefined
      lookup?: (link: string) => string | undefined
      citations?: (text: string, question?: string) => string
      preview?: (text: string) => Promise<string | undefined>
    }
  }
}
// One ephemeral team draft per identity. The "this window" composer has
// a separate session and must never be broadcast.
export function useDrafts(
  controller: ChatController,
  data: ResearchData,
  say: (s: string) => void,
) {
  useEffect(() => {
    const desk = window.researchDesk
    const state = sessions.get(controller)
    if (!desk || !state) return
    const previous = new Map<string, string>(),
      versions = new Map<string, number>()
    const editing = new Map<string, Promise<void>>()
    let active = true
    const receive = (v: Draft) => {
      if (
        !active ||
        !v.role.startsWith("team:") ||
        !data.roles.some((r) => r.id === v.role) ||
        v.revision <= (versions.get(v.role) ?? 0)
      )
        return
      const c = state.chat(v.role)
      if (editing.has(v.role) || c.busy) {
        say("另一窗口也正在编辑，已保留本窗输入")
        return
      }
      versions.set(v.role, v.revision)
      if (c.text === v.text && JSON.stringify(v.clips) === JSON.stringify(c.clips)) return
      previous.set(v.role, JSON.stringify([v.text, v.clips]))
      c.text = v.text
      c.clips = v.clips
      state.changed()
    }
    const onDraft = (e: Event) => receive((e as CustomEvent).detail)
    window.addEventListener("wb:draft", onDraft)
    desk
      .request({ kind: "desk_ready" })
      .then((vals: Draft[]) => vals.forEach(receive))
      .catch((e) => say(e.message))
    function update() {
      for (const { id } of data.roles) {
        if (!id.startsWith("team:") || !state || !desk) continue
        const { text, clips } = state.chat(id)
        const next = JSON.stringify([text, clips])
        if ((previous.get(id) ?? '["",[]]') === next) continue
        previous.set(id, next)
        if (editing.has(id)) continue
        const pump = async () => {
          let sent = ""
          try {
            while (sent !== previous.get(id)) {
              sent = previous.get(id)!
              const [text, clips] = JSON.parse(sent)
              const rev = await desk.request({
                kind: "desk_draft",
                role: id,
                text,
                clips,
                base: versions.get(id) ?? 0,
              })
              versions.set(id, rev)
            }
          } catch (e) {
            say(String(e))
          } finally {
            editing.delete(id)
          }
        }
        editing.set(id, pump())
      }
    }
    const off = state.subscribe(update)
    return () => {
      active = false
      off()
      window.removeEventListener("wb:draft", onDraft)
    }
  }, [controller, data, say])
}
export async function imageInputs(clips: Clip[]) {
  const images: string[] = []
  for (const clip of clips) {
    if (
      !clip.sourceId.startsWith("paper:") ||
      !clip.source.includes("· 区域") ||
      !window.researchDesk?.preview
    )
      continue
    const rendered = await window.researchDesk.preview(clip.text)
    if (!rendered) throw Error("无法核对原图，草稿已保留，请重新框选")
    images.push(rendered)
  }
  if (images.join("").length > 3 * 1024 * 1024) throw Error("图片附件过大，请分批发送")
  return images
}
export function outside(e: PointerEvent) {
  return e.clientX < 0 || e.clientY < 0 || e.clientX >= innerWidth || e.clientY >= innerHeight
}
