// README の一番上の画像 (.github/assets/hero.png) を、同じフォルダの hero.html から作る。
// 使い方: node scripts/hero/render.mjs  (pnpm install のあと。この端末の Google Chrome で描く)
// playwright-core が持ってくる Chromium を使わないのは、画像 1 枚のために、ブラウザを別に落とさずに済ませるため。
import { readFileSync, writeFileSync } from "node:fs"
import { relative } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { chromium } from "playwright-core"

const html = fileURLToPath(new URL("./hero.html", import.meta.url))
const out = fileURLToPath(new URL("../../.github/assets/hero.png", import.meta.url))
// 1280×640 を 1.25 倍で描く。2 倍だと文字は細かくなるが、300 KB を大きく越える。
const VIEWPORT = { width: 1280, height: 640 }
const SCALE = 1.25

// PNG の描くのに要るチャンクだけを残す。作ったソフトや日時などのメタデータを配らないため。
const KEPT_CHUNKS = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"])
const stripMetadata = (png) => {
  const parts = [png.subarray(0, 8)]
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset)
    const end = offset + 12 + length
    if (KEPT_CHUNKS.has(png.toString("latin1", offset + 4, offset + 8))) parts.push(png.subarray(offset, end))
    offset = end
  }
  return Buffer.concat(parts)
}

const browser = await chromium.launch({ channel: "chrome" })
try {
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: SCALE })
  await page.goto(pathToFileURL(html).href)
  await page.evaluate(() => document.fonts.ready)
  const unloaded = await page.evaluate(() => [...document.fonts].filter((font) => font.status !== "loaded").length)
  if (unloaded > 0) throw new Error("書体を読めなかった。pnpm install してから動かす。")
  writeFileSync(out, stripMetadata(await page.screenshot({ type: "png" })))
} finally {
  await browser.close()
}
console.log(`${relative(process.cwd(), out)} を書いた (${readFileSync(out).length} バイト)`)
