// 書き出したページの Content-Security-Policy。ページの meta (site/src/layouts/Base.astro) と、
// 配るサーバーのヘッダ (src/cli/site.ts) の両方に付ける。
// 画像に https: を許すのは、行の中に Gyazo などの画像があるため。style に 'unsafe-inline' を許すのは、
// 画面の部品が style 属性で大きさや色を受け取るため。
export const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ")

// frame-ancestors は meta では効かないので、ヘッダにだけ足す。
export const HEADER_CSP = `${PAGE_CSP}; frame-ancestors 'none'`

// 保存した 1 つのファイルの Content-Security-Policy。ファイルを直接開くと 'self' は何も指さないので、
// スクリプトはその中身のハッシュで、フォントと画像は data: で許す。データはページの中にあるので、どこにも接続しない。
export const standaloneCsp = (scriptHashes: readonly string[]): string =>
  [
    "default-src 'none'",
    `script-src ${scriptHashes.map((hash) => `'${hash}'`).join(" ")}`,
    "style-src 'unsafe-inline'",
    "img-src data: https:",
    "font-src data:",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ")
