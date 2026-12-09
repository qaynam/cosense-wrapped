import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { Effect, Exit } from "effect"
import { describe, expect, it } from "vitest"

import { saveStandalone, standaloneFileName, standaloneHtml } from "../../src/cli/standalone.js"
import type { WrappedData } from "../../src/model/wrapped.js"
import { EMBEDDED_DATA_ID } from "../../src/standalone.js"

const PAGE_CSP = "default-src 'none'; script-src 'self'"
const FONT = Buffer.from([0x77, 0x4f, 0x46, 0x32, 1, 2, 3])
const SCRIPT = 'const tag = "</script>"; console.log("$& $\' $1", tag)'

// ビルドしたページと同じ形の、小さいページ。
const builtSite = (index?: string): string => {
  const built = mkdtempSync(join(tmpdir(), "wrapped-standalone-"))
  mkdirSync(join(built, "_astro"))
  writeFileSync(join(built, "_astro", "font.woff2"), FONT)
  writeFileSync(join(built, "_astro", "base.css"), "@font-face{src:url(../_astro/font.woff2) format(\"woff2\")}body{margin:0}")
  writeFileSync(join(built, "_astro", "page.js"), SCRIPT)
  writeFileSync(
    join(built, "index.html"),
    index ??
      `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}"><link rel="icon" href="data:image/svg+xml,x"><link rel="stylesheet" href="./_astro/base.css"></head><body><main data-slides></main><script type="module" src="./_astro/page.js"></script></body></html>`,
  )
  return built
}

const data = { year: 2026, demo: false, user: { displayName: "</script><script>alert(1)</script>" } } as unknown as WrappedData

const build = async (built = builtSite()) => Exit.getOrElse(await Effect.runPromiseExit(standaloneHtml(data, built)), () => "")

describe("standaloneHtml", () => {
  it("CSS・フォント・スクリプトを中に入れ、ページのファイルを 1 つも指さない", async () => {
    const html = await build()
    expect(html).not.toContain("./_astro/")
    expect(html).toContain(`url(data:font/woff2;base64,${FONT.toString("base64")})`)
    expect(html).toContain("<style>")
    expect(html).toContain('<script type="module">')
  })

  it("スクリプトの中の </script> と $& を、終わりや置き換えの記号にせず、そのまま動く形で入れる", async () => {
    const html = await build()
    const inline = /<script type="module">([\s\S]*?)<\/script>/.exec(html)?.[1]
    expect(inline).toBe(SCRIPT.replace("</script", "<\\/script"))
  })

  it("CSP は、入れたスクリプトだけをハッシュで許し、フォントと画像は data: で読み、どこにも接続しない", async () => {
    const html = await build()
    const inline = /<script type="module">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ""
    const hash = createHash("sha256").update(inline).digest("base64")
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)?.[1] ?? ""
    expect(csp).toContain(`script-src 'sha256-${hash}'`)
    expect(csp).not.toContain("'self'")
    expect(csp).toContain("font-src data:")
    expect(csp).toContain("connect-src 'none'")
    expect(html).not.toContain(PAGE_CSP)
  })

  it("データはページの中に JSON で置き、行の中の </script> でページの読み方を変えない", async () => {
    const html = await build()
    const pattern = new RegExp(`<script type="application/json" id="${EMBEDDED_DATA_ID}">([\\s\\S]*?)</script>`)
    const json = pattern.exec(html)?.[1] ?? ""
    expect(json).not.toContain("<")
    expect(JSON.parse(json)).toEqual(data)
  })

  it("ページのファイルを指したまま残るものがあれば、作らずに止める", async () => {
    const built = builtSite(
      `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}"></head><body><img src="./_astro/photo.png"></body></html>`,
    )
    expect(Exit.isFailure(await Effect.runPromiseExit(standaloneHtml(data, built)))).toBe(true)
  })
})

describe("saveStandalone", () => {
  it("本人だけが読めるファイルとして書く", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "wrapped-saved-")), standaloneFileName(data))
    await Effect.runPromise(saveStandalone(data, path, builtSite()))
    expect(readFileSync(path, "utf8")).toContain(EMBEDDED_DATA_ID)
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })
})

describe("standaloneFileName", () => {
  it("年を名前に入れ、作り物のデータは本物を上書きしない名前にする", () => {
    expect(standaloneFileName(data)).toBe("cosense-wrapped-2026.html")
    expect(standaloneFileName({ ...data, demo: true })).toBe("cosense-wrapped-2026-demo.html")
  })
})
