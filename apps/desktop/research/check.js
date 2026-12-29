// Used only by the hidden WebView with its own disposable profile.
export async function checkWindow(stage, counts, project = false) {
  const poll = async (find, what) => {
    for (let i = 0; i < 160; i++) {
      const v = find()
      if (v) return v
      await new Promise((r) => setTimeout(r, 60))
    }
    throw Error("窗口验证超时 · " + what)
  }
  const query = (s) => document.querySelector(s)
  const set = (el, value) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, value)
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }))
  }
  await poll(() => query(".cs-compose textarea") && query(".st-stage"), "对话与发展脉络")
  if (stage === "seed") {
    const list = await poll(() => query(".rl-row"), "研究列表")
    if (query('select[aria-label="研究范围"]').value) throw Error("默认不应聚焦单项研究")
    list.click()
    const article = await poll(() => query('select[aria-label="切换篇目"]'), "阅读器")
    if (article.options.length !== counts.pages) throw Error("研究篇目不同")
    const button = await poll(
      () => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "便笺"),
      "新建便笺",
    )
    button.click()
    set(await poll(() => query('[aria-label="随手记"]'), "便笺输入"), "仅限独立复验")
    await poll(() => query('[aria-label="随手记"]')?.value === "仅限独立复验", "便笺")
    const side=query(".aw-side-toggle")
    const hidden=side.getAttribute("aria-expanded")==="false"
    if(hidden) side.click()
    ;(await poll(()=>query('[aria-label="打开科研资产"],[aria-label="打开资料与方法"]'),"资产入口")).click()
    if(hidden)side.click()
    set(await poll(() => query('.asset-panel input[type="search"]'), "资产面板"), "A0016")
    const hit = await poll(() => query(".ap-hit"), "命中")
    hit.click()
    const read = await poll(
      () => query('.joint-reading[data-key="A0016"] .joint-primary'),
      "打开技术正文",
    )
    read.click()
    await poll(() => query(".joint-scroll")?.textContent.includes("A0016"), "技术章节")
    await new Promise((r) => setTimeout(r, 1400))
  } else if (stage === "restore") {
    await poll(() => query('[aria-label="随手记"]')?.value === "仅限独立复验", "重启后恢复便笺")
    await poll(() => query(".joint-scroll")?.textContent.includes("A0016"), "重启后恢复章节")
    if (query('.asset-panel input[type="search"]').value !== "A0016") throw Error("未恢复查询")
  } else throw Error("未知检查阶段")
  if (project && query(".cs-send")?.textContent.trim() !== "发送")
    throw Error("项目草稿未接入")
  return {
    stage,
    pages: counts.pages,
    items: counts.items,
    board: true,
    section: "A0016",
    mock: !project,
    sent: false,
  }
}
