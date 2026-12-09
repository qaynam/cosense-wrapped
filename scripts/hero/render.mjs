// README の一番上の画像 (.github/assets/hero.png) を、同じフォルダの hero.html から作る。
// 使い方: node scripts/hero/render.mjs  (pnpm install のあと。この端末の Google Chrome で描く)
// playwright-core が持ってくる Chromium を使わないのは、画像 1 枚のために、ブラウザを別に落とさずに済ませるため。
import { readFileSync, writeFileSync } from "node:fs"
import { relative } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { parse } from "@cosense-toolbox/parser"
import { toHtml } from "@cosense-toolbox/parser/html"
import { chromium } from "playwright-core"

const html = fileURLToPath(new URL("./hero.html", import.meta.url))
const out = fileURLToPath(new URL("../../.github/assets/hero.png", import.meta.url))
// GitHub の Social preview で勧める大きさ。リンクを共有したときの画像 (OG 画像) にも、そのまま使える。
const VIEWPORT = { width: 1280, height: 640 }
// hero.html が使う書体
const FAMILIES = ["Open Sans Variable", "Noto Sans JP Variable", "Noto Sans Mono Variable"]

// 真ん中のページに書く中身 (Cosense の記法)。1 行目がタイトルになる。
const PAGE_TEXT = [
  "Cosense Wrapped",
  "1年の[Cosense]履歴を[振り返ろう]",
  " コマンド一つであなたがCosenseをどう使っていたかがわかる。",
  " % npx cosense-wrapped <year>",
].join("\n")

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
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 })
  await page.goto(pathToFileURL(html).href)
  // 手で HTML を書かずに toolbox で描くのは、Cosense の表示と同じ形にするため。
  await page.evaluate((markup) => {
    document.getElementById("sheet").innerHTML = markup
  }, toHtml(parse(PAGE_TEXT)))
  await page.evaluate(() => document.fonts.ready)
  // 書体は文字の範囲ごとに分かれていて、使う範囲だけが読まれる。なので、全部が読めたかは見ない。
  // document.fonts.check も使わない。空白のように多くの範囲に入る文字があると、読まれていない範囲のせいで偽になるため。
  // 読めなかったもの (error) が無く、使う書体ごとに読めたものが 1 つはあるかを見る。
  const faces = await page.evaluate(() => [...document.fonts].map((font) => ({ family: font.family.replaceAll('"', ""), status: font.status })))
  const missing = FAMILIES.filter((family) => !faces.some((face) => face.family === family && face.status === "loaded"))
  if (missing.length > 0 || faces.some((face) => face.status === "error")) {
    throw new Error(`書体を読めなかった (${missing.join(", ")})。pnpm install してから動かす。`)
  }
  writeFileSync(out, stripMetadata(await page.screenshot({ type: "png" })))
} finally {
  await browser.close()
}
console.log(`${relative(process.cwd(), out)} を書いた (${readFileSync(out).length} バイト)`)
