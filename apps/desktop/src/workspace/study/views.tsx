import type { ComponentType } from "react"
import type { ResearchPaneProps } from "../api"
import type { ArticlePaneProps, TimelinePaneProps } from "./contracts"

// The trial injects independently built panels. All other workspaces keep
// the existing renderer, including the ordinary reader and live sessions.
export function readingViews(
  Original: ComponentType<ResearchPaneProps>,
  ArticlePane: ComponentType<ArticlePaneProps>,
  TimelinePane: ComponentType<TimelinePaneProps>,
): ComponentType<ResearchPaneProps> {
  return function ReadingViews(props) {
    const { view, reading } = props
    if (reading && view.kind === "read" && reading.book.articles.has(view.nodeId))
      return <ArticlePane {...props} reading={reading} view={view} />
    if (reading && view.kind === "timeline")
      return (
        <TimelinePane
          {...props}
          reading={reading}
          view={{ kind: "timeline", revealId: view.revealId }}
        />
      )
    return <Original {...props} />
  }
}
