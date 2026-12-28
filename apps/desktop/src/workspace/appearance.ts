import { useState } from "react"

export type WorkspaceTheme = "night" | "light"

const preference = "workbench:research:theme"

// A presentation preference only. It is deliberately independent of the
// workspace document, so switching themes cannot dirty a saved layout.
export function useWorkspaceTheme() {
  const [theme, setTheme] = useState<WorkspaceTheme>(() => {
    try {
      return localStorage.getItem(preference) === "light" ? "light" : "night"
    } catch {
      return "night"
    }
  })
  function toggleTheme() {
    const next = theme === "night" ? "light" : "night"
    setTheme(next)
    try {
      localStorage.setItem(preference, next)
    } catch {
      // Storage can be unavailable in isolated previews.
    }
  }
  return { theme, toggleTheme }
}
