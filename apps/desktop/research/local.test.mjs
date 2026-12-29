import assert from "node:assert/strict"
import { chromium } from "playwright-core"
import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { join } from "node:path"
import { once } from "node:events"

const server = spawn(process.execPath, [join(import.meta.dirname, "preview.mjs"), "--test"], {
  env: { ...process.env, PORT: "0" },
  stdio: ["ignore", "pipe", "inherit"],
  windowsHide: true,
})
let browser, page
try {
  let url
  for await (const line of createInterface({ input: server.stdout })) {
    url = line.match(/http:\/\/127.0.0.1:\d+/)?.[0]
    if (url) break
  }
  assert.ok(url)
  assert.equal((await fetch(url + "/api", { method: "POST", body: "{}" })).status, 403)
  assert.equal((await fetch(url + "/.local/personal")).status, 404)
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" })
  page = await browser.newPage({ viewport: { width: 1540, height: 940 } })
  const errors = []
  page.on("pageerror", (err) => {
    console.log(err.message)
    errors.push(err.message)
  })
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 240))
  })
  page.setDefaultTimeout(4800)
  await page.goto(url)
  const text = (t) => page.getByText(t, { exact: true })
  const button = (name) => page.getByRole("button", { name, exact: true })
  const shot = async (name) => {
    if (process.env.WB_SHOTS)
      await page.screenshot({ path: join(process.env.WB_SHOTS, name + ".png") })
  }
  await button("新建项目").click()
  await page.getByLabel("项目名称").fill("春季旅行")
  await page.getByLabel("项目说明").fill("确定路线与预算，整理出行资料。")
  await shot("project")
  await button("创建并打开").click()
  await page.locator(".ar-page h1").filter({ hasText: "春季旅行" }).waitFor()
  await button("新建项目").click()
  await page.getByLabel("项目名称").fill("行程安排")
  await page.getByLabel("上级项目").selectOption({ label: "春季旅行" })
  await page.locator('select[name="form"]').selectOption({ label: "计划" })
  await button("创建并打开").click()
  await page.locator(".ar-page h1").filter({ hasText: "行程安排" }).waitFor()
  await page.reload()
  await page.locator(".ar-page h1").filter({ hasText: "行程安排" }).waitFor()
  console.log("PASS 项目、子项目与刷新恢复")
  await page.locator(".local-assets > button").click()
  await page.locator(".local-menu").getByText("文献库").click()
  await page.getByLabel("添加 PDF").waitFor()
  await shot("empty")
  const fixture = await browser.newPage()
  await fixture.setContent(
    "<title>Reading test</title><h1>Local library</h1><p>Sample text for PDF annotations.</p>",
  )
  const buffer = await fixture.pdf()
  await fixture.close()
  const upload = () =>
    page
      .locator('input[type="file"][accept*="pdf"]')
      .setInputFiles({ name: "测试样本.pdf", mimeType: "application/pdf", buffer })
  await upload()
  await button("核对题录").click()
  await page.getByLabel("原文题名").fill("本地阅读与批注测试")
  await page.getByLabel("标签", { exact: true }).fill("学习\n阅读")
  await page.getByLabel("春季旅行", { exact: true }).check()
  await page.getByLabel("确认题录", { exact: true }).check()
  await button("确认并保存").click()
  await button("编辑题录").waitFor()
  await upload()
  await page.getByText(/这份原文已在库内/).waitFor()
  await button("阅读 PDF").click()
  await page.locator(".pr-reader canvas").first().waitFor()
  await button("框选区域").click()
  const rect = await page.locator(".pr-reader canvas").first().boundingBox()
  await page.mouse.move(rect.x + 65, rect.y + 68)
  await page.mouse.down()
  await page.mouse.move(rect.x + 240, rect.y + 108, { steps: 8 })
  await page.mouse.up()
  await button("添加批注").click()
  await page.getByLabel("PDF 批注内容").fill("本机批注测试")
  await button("保存批注").click()
  await page.locator(".pr-editor").waitFor({ state: "hidden" })
  await page.reload()
  await page.getByLabel("第 1 页批注", { exact: true }).first().waitFor()
  await shot("pdf")
  console.log("PASS PDF 框选与批注恢复")
  await button("返回题录").click()
  const shelf = button("文献分类")
  if ((await shelf.getAttribute("aria-expanded")) === "false") await shelf.click()
  await button("新建合集").click()
  await page.getByLabel("合集名称").fill("参考材料")
  await button("创建").click()
  await text("参考材料").first().waitFor()
  await button("管理合集").click()
  await page.locator(".wp-members button").first().click()
  await page.locator('.wp-members [aria-pressed="true"]').first().waitFor()
  await button("关闭合集设置").click()
  await page.reload()
  await page.getByText("本地阅读与批注测试", { exact: true }).first().waitFor()
  await page.locator(".wp-links button").filter({ hasText: "春季旅行" }).waitFor()
  await button("筛选与排序").click()
  await page.getByLabel("文献用途范围").selectOption({ label: "春季旅行" })
  assert.equal(await page.locator(".wp-item").count(), 1)
  await button("筛选与排序").click()
  await shot("library")
  await page.locator('input[type="file"][accept*="pdf"]').setInputFiles([
    { name: "重复.pdf", mimeType: "application/pdf", buffer },
    {
      name: "新文档.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.concat([buffer, Buffer.from("\n")]),
    },
  ])
  await page.getByText(/新增 1 份，重复 1 份/).waitFor()
  console.log("PASS PDF 导入、查重、题录、标签、阅读、合集")
  await page.getByLabel("当前对话").selectOption({ value: "local-codex" })
  await button("发送到 Codex").waitFor()
  assert.equal(await page.locator(".cs-compose textarea:visible").count(), 1)
  assert.deepEqual(errors, [])
  console.log("PASS Codex 入口")
  if (process.env.WB_TEST_CODEX === "1") {
    await page.getByLabel("写给Codex · 临时对话").fill("只回复 WORKBENCH_OK")
    await button("发送到 Codex").click()
    await page
      .locator(".cs-reply")
      .filter({ hasText: /WORKBENCH_OK|发送失败/ })
      .waitFor({ timeout: 160000 })
    const answer = await page.locator(".cs-reply").last().innerText()
    assert.equal(answer.trim(), "WORKBENCH_OK")
    console.log("PASS Codex 真实对话")
  }
} catch (err) {
  if (page) {
    console.log((await page.locator("body").innerText()).slice(-900))
    if (process.env.WB_SHOTS)
      await page.screenshot({ path: join(process.env.WB_SHOTS, "error.png") })
  }
  throw err
} finally {
  await browser?.close()
  if (server.exitCode === null) {
    server.kill()
    await once(server, "exit")
  }
}
