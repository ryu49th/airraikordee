import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "../emulator/node_modules/playwright-core/index.mjs";

const browser = await chromium.launch({ channel: "chromium" });
try {
  for (const [state, height] of [["before", 1686], ["after", 843]]) {
    const page = await browser.newPage({ viewport: { width: 2500, height }, deviceScaleFactor: 1 });
    await page.goto(new URL(`./richmenu.html?state=${state}`, import.meta.url).href);
    await page.evaluate(() => document.fonts.ready);

    const png = await page.screenshot();
    if (png.length >= 1_000_000) throw new Error(`The ${state} menu exceeds LINE's image size limit`);

    for (const directory of ["./", "../../docs/screenshots/line/"]) {
      const output = new URL(`${directory}richmenu-${state}.png`, import.meta.url);
      await writeFile(output, png);
      console.log(fileURLToPath(output));
    }
    await page.close();
  }
} finally {
  await browser.close();
}
