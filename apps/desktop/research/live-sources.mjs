import { watch } from "node:fs"

// Coalesce rename/save and multi-file publish bursts. One reader per host,
// never one model or one file watcher per open pane.
export function monitorSources({ home, assets, library }, refresh, problem) {
  const watchers = []
  let closed = false,
    timer,
    sequence = 0,
    running
  async function sync() {
    if (closed) return
    if (running) return running
    clearTimeout(timer)
    const id = sequence
    running = Promise.resolve()
      .then(refresh)
      .finally(() => {
        running = null
        if (!closed && sequence !== id) schedule()
      })
    return running
  }
  function schedule() {
    if (closed) return
    sequence++
    clearTimeout(timer)
    timer = setTimeout(() => void sync().catch(problem), 420)
  }
  function listen(dir, recursive, accept) {
    try {
      const w = watch(dir, { recursive, persistent: false }, (_, name) => {
        if (!name || accept(String(name).replaceAll("\\", "/"))) schedule()
      })
      w.on("error", problem)
      watchers.push(w)
    } catch (e) {
      problem(e)
    }
  }
  listen(
    home,
    true,
    (name) => name === "写入状态.json" || (/^研究\//.test(name) && /\.md$/i.test(name)),
  )
  listen(assets, true, (name) =>
    /^目录\/(asset-tree|research-links|文献用途)\.json$|^验收\/(本版阅读凭据\.json|临时运行\/视图刷新\/提交记录\.json)$|\.(md|tex)$/i.test(
      name,
    ),
  )
  listen(library, true, (name) => /^目录\/(library|原文标识)\.json$/i.test(name))
  return {
    sync,
    close() {
      closed = true
      clearTimeout(timer)
      for (const w of watchers) w.close()
    },
  }
}
