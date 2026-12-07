/**
 * 事前に Astro でビルドしたページを出力先へ写し、集計を `data.js` として横に置き、
 * 127.0.0.1 で配る。
 */
import { spawn } from "node:child_process"
import { createReadStream } from "node:fs"
import { access, cp, mkdir, rm, stat, writeFile } from "node:fs/promises"
import { createServer, type Server } from "node:http"
import { extname, join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

import type { WrappedData } from "./types.js"

/**
 * ビルド済みのページの場所。`dist/cli.mjs` から動くときは `dist/site`、
 * `bun src/cli.ts` で動くときはリポジトリの `dist/site`。
 */
export const findBuiltSite = async (): Promise<string> => {
  const here = fileURLToPath(new URL(".", import.meta.url))
  for (const candidate of [join(here, "site"), join(here, "..", "dist", "site")]) {
    try {
      await access(join(candidate, "index.html"))
      return candidate
    } catch {
      // 次の候補へ
    }
  }
  throw new Error("ビルド済みのページが見つかりません。先に `pnpm build` を実行してください。")
}

/** `<script src>` で読む形。`fetch` を使わないので、ページの描画を JSON の読み込みで待たせない。 */
export const dataScript = (data: WrappedData): string =>
  `window.__WRAPPED__ = ${JSON.stringify(data).replaceAll("<", "\\u003c")};\n`

export const writeSite = async (data: WrappedData, outDir: string): Promise<void> => {
  const built = await findBuiltSite()
  await rm(outDir, { recursive: true, force: true })
  await mkdir(outDir, { recursive: true, mode: 0o700 })
  await cp(built, outDir, { recursive: true })
  await writeFile(join(outDir, "data.js"), dataScript(data), { mode: 0o600 })
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".txt": "text/plain; charset=utf-8",
}

/** `root` の中のファイルだけを返す。`..` などで外へ出る要求は 404 にする。 */
const resolveInside = async (root: string, urlPath: string): Promise<string | null> => {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0]!)
  } catch {
    return null
  }
  const target = resolve(root, `.${decoded}`)
  if (target !== root && !target.startsWith(root + sep)) return null
  try {
    const info = await stat(target)
    if (info.isDirectory()) {
      const index = join(target, "index.html")
      await access(index)
      return index
    }
    if (info.isFile()) return target
  } catch {
    // ディレクトリで、index.html が無いときも含む
  }
  try {
    const html = `${target}.html`
    await access(html)
    return html
  } catch {
    return null
  }
}

const listen = (server: Server, port: number): Promise<number> =>
  new Promise((resolvePort, reject) => {
    server.once("error", reject)
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject)
      const address = server.address()
      resolvePort(typeof address === "object" && address !== null ? address.port : port)
    })
  })

/** `root` を 127.0.0.1 で配る。`port` が使われていたら、空いている番号にする。 */
export const serve = async (root: string, port: number): Promise<{ url: string; server: Server }> => {
  const absoluteRoot = resolve(root)
  const server = createServer((request, response) => {
    void (async () => {
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405).end()
        return
      }
      const file = await resolveInside(absoluteRoot, request.url ?? "/")
      if (file === null) {
        response.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("not found")
        return
      }
      response.writeHead(200, {
        "content-type": CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      })
      if (request.method === "HEAD") response.end()
      else createReadStream(file).pipe(response)
    })()
  })
  let actual: number
  try {
    actual = await listen(server, port)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || port === 0) throw error
    actual = await listen(server, 0)
  }
  return { url: `http://127.0.0.1:${actual}/`, server }
}

/** 既定のブラウザで開く。開けなくても失敗にはしない (URL は表示している)。 */
export const openBrowser = (url: string): void => {
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", '""', url]]
        : ["xdg-open", [url]]
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true })
    child.on("error", () => undefined)
    child.unref()
  } catch {
    // ブラウザを開けない環境 (SSH 先など)
  }
}
