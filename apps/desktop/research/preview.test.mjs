import assert from "node:assert/strict"
import { chromium } from "playwright-core"
import { checkWindow } from "./check.js"

// Run against an already started preview. Browser state is isolated from the user's profile.
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" })
try {
  const page = await browser.newPage({ viewport: { width: 1480, height: 900 } })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on("pageerror", (err) => errors.push(err.message))
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text())
  })
  await page.goto("http://127.0.0.1:" + (process.env.PORT || 5173))
  await page.locator(".rl-row").first().waitFor()
  // The list hides proposals by default. The reader includes all three pages.
  assert.ok((await page.locator(".rl-row").count()) >= 2)
  assert.equal(await page.getByLabel("展开层级").inputValue(), "events")
  const pages = (await page.locator('select[aria-label="研究范围"] option').count()) - 1
  for (const stage of ["seed", "restore"]) {
    if (stage === "restore") await page.reload()
    const result = await page.evaluate(
      "(" + checkWindow.toString() + ")('" + stage + "',{pages:" + pages + ",items:2})",
    )
    assert.equal(result.stage, stage)
    console.log("PASS", stage)
  }
  const fresh = await browser.newPage({ viewport: { width: 1480, height: 900 } })
  fresh.setDefaultTimeout(5000)
  fresh.on("pageerror", (err) => errors.push(err.message))
  await fresh.goto(page.url())
  await fresh.locator(".rl-row").filter({ hasText: "问题甲" }).first().click()
  await fresh.locator(".ar-page p").nth(1).hover()
  await fresh.getByLabel("批注此处").click()
  await fresh.getByLabel("批注内容").fill("复核时保留原始时间戳")
  await fresh.getByText("保存批注", { exact: true }).click()
  await fresh.reload()
  await fresh.getByText("复核时保留原始时间戳", { exact: true }).waitFor()
  await fresh.getByText("本篇相关资产", { exact: true }).click()
  await fresh.locator(".ap-hit").first().waitFor()
  assert.equal(await fresh.locator(".ap-hit").count(), 1)
  await fresh.locator(".ap-hit").first().click()
  await fresh.locator('[data-key="A0016"] .joint-primary').click()
  await fresh.getByText("记录项目", { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log("PASS 批注恢复、资产反查与技术正文")
} finally {
  await browser.close()
}
