import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { build, createServer, preview } from 'vite'

const root = new URL('../', import.meta.url).pathname
let browser
let server
let url
before(async () => {
  server = await createServer({ root, server: { host: '127.0.0.1', port: 0 } })
  await server.listen()
  url = server.resolvedUrls.local[0]
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

async function demo(t, viewport = { width: 1190, height: 673 }) {
  const page = await browser.newPage({ viewport, acceptDownloads: true })
  t.after(() => page.close())
  await page.goto(url + '?demo=1')
  await page.getByRole('heading', { name: 'เครื่องทั้งหมด', level: 1 }).waitFor()
  return page
}

test('keyboard opens and closes the mobile detail and preserves usable search', async (t) => {
  const page = await demo(t, { width: 384, height: 844 })
  const row = page.getByRole('button', { name: 'airraikordee-02', exact: true })
  await row.focus()
  await page.keyboard.press('Enter')
  const detail = page.getByRole('complementary', { name: 'รายละเอียดเครื่อง' })
  await detail.getByRole('heading', { name: 'airraikordee-02' }).waitFor()
  assert.equal(await detail.evaluate((element) => element === document.activeElement), true)
  await page.getByRole('button', { name: 'ปิดรายละเอียด' }).click()
  assert.equal(await row.evaluate((element) => element === document.activeElement), true)
  const search = page.getByRole('textbox', { name: 'ค้นหา ID เครื่อง' })
  await search.fill('absent')
  await page.getByText('ไม่พบเครื่อง').waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 384)
})

test('the shared session asks who is using it once and the audit page lists names', async (t) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  t.after(() => page.close())
  await page.goto(url + '?demo=1&who=1')
  await page.getByRole('heading', { name: 'ใครกำลังใช้' }).waitFor()
  const start = page.getByRole('button', { name: 'เริ่มใช้งาน' })
  assert.equal(await start.isDisabled(), true)
  assert.equal(await page.getByRole('button').count(), 1)
  await page.getByRole('textbox', { name: 'ชื่อของคุณ' }).fill('Lee')
  await start.click()
  await page.getByRole('heading', { name: 'เครื่องทั้งหมด', level: 1 }).waitFor()
  await page.getByRole('navigation').getByRole('button', { name: /ประวัติ/ }).click()
  await page.getByText('สร้างรหัสผูกเครื่อง').waitFor()
  assert.match(await page.getByRole('region', { name: 'ประวัติการใช้งาน' }).innerText(), /Cho/)
  await page.reload()
  await page.getByRole('heading', { name: 'เครื่องทั้งหมด', level: 1 }).waitFor()
})

test('provision shows and downloads transient Jetson data and a printable QR', async (t) => {
  const page = await demo(t)
  await page.getByRole('button', { name: 'ออกเครื่องใหม่' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'ยืนยัน' }).click()
  const env = dialog.locator('pre')
  await env.waitFor()
  assert.match(await env.innerText(), /^DEVICE_ID=airraikordee-11\nDEVICE_PASSWORD=demo-/)
  const [envDownload] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'ดาวน์โหลด .env' }).click()])
  assert.equal(envDownload.suggestedFilename(), 'airraikordee-11.env')
  assert.match(await readFile(await envDownload.path(), 'utf8'), /DEVICE_PASSWORD=demo-/)
  await dialog.getByRole('img', { name: 'QR ลงทะเบียนผ่าน LINE' }).waitFor()
  const [png] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('link', { name: 'PNG' }).click()])
  assert.equal((await readFile(await png.path())).subarray(1, 4).toString(), 'PNG')
  const [svg] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'SVG' }).click()])
  assert.match(await readFile(await svg.path(), 'utf8'), /<svg/)
  const pdf = await page.pdf({ preferCSSPageSize: true })
  const size = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf.toString('latin1'))
  assert.ok(size, 'print page exists')
  assert.ok(Math.abs(Number(size[1]) - 50 * 72 / 25.4) < 1.5)
  assert.ok(Math.abs(Number(size[2]) - 30 * 72 / 25.4) < 1.5)
  await dialog.getByRole('button', { name: 'ปิด', exact: true }).click()
  assert.equal(await env.count(), 0)
  await page.getByRole('heading', { name: 'airraikordee-11' }).waitFor()
})

test('handles note, expiry, CSV and revocation in device details', async (t) => {
  const page = await demo(t)
  await page.getByRole('button', { name: 'เพิ่มผู้ใช้ด้วยรหัส' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('หมายเหตุ').fill('ทดสอบ')
  await dialog.getByLabel('หมดอายุใน (วัน)').fill('3')
  await dialog.getByRole('button', { name: 'ยืนยัน' }).click()
  await dialog.getByRole('img').waitFor()
  await dialog.getByRole('button', { name: 'ปิด', exact: true }).click()
  const entry = page.locator('.claim-entry').filter({ hasText: 'ทดสอบ' })
  await entry.waitFor()
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'CSV' }).click()])
  assert.match(await readFile(await csv.path(), 'utf8'), /ทดสอบ/)
  await entry.getByRole('button', { name: /ยกเลิก/ }).click()
  await dialog.getByRole('button', { name: 'ยืนยัน' }).click()
  await entry.waitFor({ state: 'detached' })
})

test('requires the typed phrase before releasing a last link or stopping a device', async (t) => {
  const page = await demo(t)
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: 'airraikordee-04', exact: true }).click()
  await page.getByRole('button', { name: /^ปลด / }).click()
  const confirm = dialog.getByRole('button', { name: 'ยืนยัน' })
  assert.equal(await confirm.isDisabled(), true)
  await dialog.getByRole('textbox').fill('release device')
  assert.equal(await confirm.isDisabled(), true)
  await dialog.getByRole('checkbox', { name: 'รับทราบผลต่อเครื่องจริง' }).check()
  await confirm.click()
  await page.getByText('ยังไม่มีผู้ใช้ที่ผูกกับเครื่องนี้').waitFor()
  await page.getByRole('button', { name: 'airraikordee-01', exact: true }).click()
  await page.getByRole('button', { name: 'ตั้งค่า', exact: true }).click()
  await page.getByText(/เครื่องนี้ได้รับการป้องกัน/).waitFor()
  assert.equal(await page.getByRole('button', { name: 'ระงับเครื่อง', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'ออกรหัสผ่านเครื่องใหม่', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'airraikordee-07', exact: true }).click()
  await page.getByRole('button', { name: 'ตั้งค่า', exact: true }).click()
  await page.getByRole('button', { name: 'ระงับเครื่อง', exact: true }).click()
  const stop = dialog.getByRole('button', { name: 'ระงับเครื่อง', exact: true })
  assert.equal(await stop.isDisabled(), true)
  await dialog.getByRole('textbox').fill('airraikordee-07')
  assert.equal(await stop.isDisabled(), true)
  await dialog.getByRole('checkbox', { name: 'รับทราบผลต่อเครื่องจริง' }).check()
  await stop.click()
  await page.getByRole('button', { name: 'เปิดใช้เครื่อง', exact: true }).waitFor()
})

test('switches LINE and AI directly and edits the daily LINE cap', async (t) => {
  const page = await demo(t, { width: 384, height: 844 })
  await page.getByRole('button', { name: 'โควตา', exact: true }).click()
  const line = page.getByRole('region', { name: /ข้อความ LINE push/ })
  const ai = page.getByRole('region', { name: /AI ทั้งระบบ/ })
  await line.getByText('ปิดแล้วแอปยังแสดงแจ้งเตือนตามปกติ').waitFor()
  await line.getByText('12 / 50').waitFor()
  await line.getByText('87 / 250').waitFor()
  for (const card of [line, ai]) {
    const control = card.getByRole('switch')
    assert.equal(await control.getAttribute('aria-checked'), 'true')
    await control.focus()
    await page.keyboard.press('Space')
    await card.getByRole('switch', { checked: false }).waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0)
    await control.click()
    await card.getByRole('switch', { checked: true }).waitFor()
  }
  await line.getByRole('button', { name: 'ตั้งเพดาน' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('spinbutton', { name: 'เพดานรายวัน' }).fill('25')
  await dialog.getByRole('button', { name: 'ยืนยัน' }).click()
  await line.getByText('12 / 25').waitFor()
  await line.getByText('87 / 250').waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 384)
})

test('resets a project counter only after the typed phrase', async (t) => {
  const page = await demo(t, { width: 384, height: 844 })
  await page.getByRole('button', { name: 'โควตา', exact: true }).click()
  const card = page.getByRole('region', { name: 'AI ทั้งระบบ (วันนี้)' })
  await card.getByRole('button', { name: 'รีเซ็ตตัวนับ' }).click()
  const dialog = page.getByRole('dialog')
  const confirm = dialog.getByRole('button', { name: 'ยืนยัน' })
  assert.equal(await confirm.isDisabled(), true)
  await dialog.getByRole('textbox').fill('reset ai')
  await confirm.click()
  await card.getByText('0', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 384)
})

test('searches accounts by LINE and keeps mutations disabled while offline', async (t) => {
  const page = await demo(t)
  await page.getByRole('button', { name: 'ผู้ใช้', exact: true }).click()
  await page.getByRole('textbox', { name: 'ค้นหาชื่อ อีเมล LINE หรือ ID เครื่อง' }).fill('Udemo010')
  await page.getByRole('button', { name: /ณัฐชา วัฒนกุล/ }).click()
  await page.getByRole('button', { name: 'ระงับบัญชี' }).waitFor()
  await page.context().setOffline(true)
  await page.getByText('ออฟไลน์ · แสดงข้อมูลล่าสุดที่โหลดไว้').waitFor()
  assert.equal(await page.getByRole('button', { name: 'ระงับบัญชี' }).isDisabled(), true)
  await page.context().setOffline(false)
  await page.getByText('ออฟไลน์ · แสดงข้อมูลล่าสุดที่โหลดไว้').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'ระงับบัญชี' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('natcha.01@example.com')
  await page.getByRole('dialog').getByRole('button', { name: 'ระงับบัญชี' }).click()
  await page.getByRole('button', { name: 'เปิดใช้บัญชี' }).waitFor()
})

test('a normal launch reports loading and a missing hosting configuration', async (t) => {
  const page = await browser.newPage()
  t.after(() => page.close())
  let release
  const waiting = new Promise((resolve) => { release = resolve })
  await page.route('**/__/firebase/init.json', async (route) => {
    await waiting
    await route.fulfill({ status: 404, body: '' })
  })
  await page.goto(url)
  await page.getByRole('status').getByText('กำลังโหลด…').waitFor()
  release()
  await page.getByRole('alert').getByText('ยังไม่ได้ตั้งค่า Firebase').waitFor()
})

test('the built console runs under the hosting security headers', async (t) => {
  const hosting = JSON.parse(await readFile(new URL('../firebase.json', import.meta.url), 'utf8')).hosting
  const { headers } = hosting.headers.find((rule) => rule.source === '**')
  await build({ root, logLevel: 'silent' })
  const site = await preview({ root, logLevel: 'silent', preview: { host: '127.0.0.1', port: 0,
    headers: Object.fromEntries(headers.map(({ key, value }) => [key, value])) } })
  t.after(() => site.close())
  const page = await browser.newPage()
  t.after(() => page.close())
  const blocked = []
  page.on('console', (message) => { if (message.text().includes('Content Security Policy')) blocked.push(message.text()) })
  await page.goto(site.resolvedUrls.local[0] + '?demo=1')
  await page.getByRole('button', { name: 'ออกเครื่องใหม่' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'ยืนยัน' }).click()
  await page.getByRole('dialog').getByRole('img').waitFor()
  assert.deepEqual(blocked, [])
})

test('clicking anywhere on a table row selects it', async (t) => {
  const page = await demo(t)
  const row = page.locator('.device-table tbody tr').nth(1)
  await row.locator('td').last().click()
  await row.locator('.row-button[aria-pressed="true"]').waitFor()
  await page.getByRole('button', { name: 'ผู้ใช้', exact: true }).click()
  const account = page.locator('.account-table tbody tr').nth(1)
  await account.locator('td').nth(2).click()
  await account.locator('.row-button[aria-pressed="true"]').waitFor()
})
