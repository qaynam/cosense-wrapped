import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { dirname, extname, join } from "node:path"

import { Effect } from "effect"

import { standaloneCsp } from "../csp.js"
import type { WrappedData } from "../model/wrapped.js"
import { EMBEDDED_DATA_ID } from "../standalone.js"
import { findBuiltSite, SiteError } from "./site.js"

export const standaloneFileName = (data: WrappedData): string =>
  `cosense-wrapped-${data.year}${data.demo ? "-demo" : ""}.html`

const MEDIA_TYPES: Record<string, string> = {
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".png": "image/png",
}

const STYLESHEET = /<link rel="stylesheet" href="([^"]+)">/g
const MODULE_SCRIPT = /<script type="module" src="([^"]+)"><\/script>/g
const CSP_META = /<meta http-equiv="Content-Security-Policy" content="[^"]*">/
// ページのファイル (./_astro/ など) を指したまま残った属性。data: と、ページの中の # は外を指さない。
const LOCAL_REFERENCE = /\s(?:src|href)="(?!data:|#|https:)[^"]*"/

const dataUrlOf = async (path: string): Promise<string> => {
  const type = MEDIA_TYPES[extname(path)]
  if (type === undefined) throw new Error(`埋め込めない種類のファイルです: ${path}`)
  return `data:${type};base64,${(await readFile(path)).toString("base64")}`
}

// CSS の url() は、CSS のファイルの場所から見たパスになっている。
const inlineCss = async (cssPath: string): Promise<string> => {
  const css = await readFile(cssPath, "utf8")
  const urls = [...new Set(Array.from(css.matchAll(/url\(([^)"']+)\)/g), (match) => match[1] ?? ""))].filter(
    (url) => url !== "" && !url.startsWith("data:"),
  )
  const inlined = await Promise.all(urls.map(async (url) => [url, await dataUrlOf(join(dirname(cssPath), url))] as const))
  return inlined.reduce((text, [url, dataUrl]) => text.replaceAll(`url(${url})`, `url(${dataUrl})`), css)
}

// <script> の中に </script> があると、そこでスクリプトが終わってしまう。
const asScriptText = (text: string): string => text.replaceAll("</script", "<\\/script")

// < を書き換えておけば、行の中に </script> や <!-- があっても、ページの読み方が変わらない。
const asJsonText = (data: WrappedData): string => JSON.stringify(data).replaceAll("<", "\\u003c")

const sha256 = (text: string): string => `sha256-${createHash("sha256").update(text).digest("base64")}`

// 置き換えは関数で渡す。文字列で渡すと、中身の $& や $' が置き換えの記号として読まれる。
const replaceOnce = (text: string, target: string, replacement: string): string => text.replace(target, () => replacement)

const assemble = async (built: string, data: WrappedData): Promise<string> => {
  const html = await readFile(join(built, "index.html"), "utf8")
  const styles = await Promise.all(
    Array.from(html.matchAll(STYLESHEET), async ([tag, href]) => ({ tag, inline: `<style>${await inlineCss(join(built, href ?? ""))}</style>` })),
  )
  const scripts = await Promise.all(
    Array.from(html.matchAll(MODULE_SCRIPT), async ([tag, src]) => ({ tag, text: asScriptText(await readFile(join(built, src ?? ""), "utf8")) })),
  )
  if (!CSP_META.test(html)) throw new Error("ページに CSP の meta がありません")
  // 中身を入れる前に確かめる。入れたあとは、スクリプトの中の文字列 (リンクの HTML など) と見分けられない。
  const withoutAssets = [...styles, ...scripts].reduce((page, { tag }) => replaceOnce(page, tag, ""), html)
  const leftover = LOCAL_REFERENCE.exec(withoutAssets)
  if (leftover !== null) throw new Error(`ページのファイルを入れきれませんでした:${leftover[0]}`)

  const csp = `<meta http-equiv="Content-Security-Policy" content="${standaloneCsp(scripts.map(({ text }) => sha256(text)))}">`
  const dataTag = `<script type="application/json" id="${EMBEDDED_DATA_ID}">${asJsonText(data)}</script>`
  return [
    ...styles.map(({ tag, inline }) => [tag, inline] as const),
    ...scripts.map(({ tag, text }) => [tag, `<script type="module">${text}</script>`] as const),
  ].reduce(
    (page, [tag, inline]) => replaceOnce(page, tag, inline),
    replaceOnce(replaceOnce(html, CSP_META.exec(html)?.[0] ?? "", csp), "</head>", `${dataTag}</head>`),
  )
}

// ページのファイル・フォント・データを 1 つの HTML に入れる。CLI もネットも無しで、ファイルを開くだけで見られる。
export const standaloneHtml = (data: WrappedData, built?: string): Effect.Effect<string, SiteError> =>
  Effect.gen(function* () {
    const root = built ?? (yield* findBuiltSite)
    return yield* Effect.tryPromise({
      try: () => assemble(root, data),
      catch: (cause) => new SiteError({ message: "保存するファイルを作れませんでした。", cause }),
    })
  })

export const saveStandalone = (data: WrappedData, path: string, built?: string): Effect.Effect<void, SiteError> =>
  Effect.flatMap(standaloneHtml(data, built), (html) =>
    Effect.tryPromise({
      try: () => writeFile(path, html, { mode: 0o600 }),
      catch: (cause) => new SiteError({ message: `ファイルを保存できませんでした: ${path}`, cause }),
    }),
  )
