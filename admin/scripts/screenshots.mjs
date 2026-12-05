import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const directory = new URL('../../docs/screenshots/admin/', import.meta.url)
const sizes = [[384, 844], [744, 1120], [1190, 673], [1280, 800], [1920, 1080]]
const server = await createServer({ root: new URL('../', import.meta.url).pathname, server: { host: '127.0.0.1', port: 0 } })
await server.listen()
try {
  await mkdir(directory, { recursive: true })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    for (const [width, height] of sizes) {
      const page = await browser.newPage({ viewport: { width, height } })
      await page.goto(server.resolvedUrls.local[0] + '?demo=1')
      await page.getByRole('heading', { level: 1, name: 'เครื่องทั้งหมด' }).waitFor()
      await page.evaluate(() => document.fonts.ready)
      if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) {
        throw new Error(`Horizontal overflow at ${width}px`)
      }
      await page.screenshot({ path: new URL(`${width}x${height}.png`, directory).pathname })
      await page.close()
    }
  } finally {
    await browser.close()
  }
} finally {
  await server.close()
}
