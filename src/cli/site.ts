import { spawn } from "node:child_process"
import { createReadStream } from "node:fs"
import { access, cp, mkdir, rm, stat, writeFile } from "node:fs/promises"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { extname, join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

import { Data, Effect } from "effect"

import type { WrappedData } from "../model/wrapped.js"

export class SiteError extends Data.TaggedError("SiteError")<{ readonly message: string; readonly cause?: unknown }> {}

// `node dist/cli.mjs` と `bun src/cli/main.ts` の両方から動くので、どちらの置き場所も探す。
const builtSiteCandidates = (): string[] => {
  const here = fileURLToPath(new URL(".", import.meta.url))
  return [join(here, "site"), join(here, "..", "..", "dist", "site"), join(here, "..", "dist", "site")]
}

const findBuiltSite = Effect.gen(function* () {
  for (const candidate of builtSiteCandidates()) {
    const found = yield* Effect.option(Effect.tryPromise(() => access(join(candidate, "index.html"))))
    if (found._tag === "Some") return candidate
  }
  return yield* Effect.fail(
    new SiteError({ message: "ビルド済みのページが見つかりません。先に `pnpm build` を実行してください。" }),
  )
})

// fetch で JSON を読まずに script で読み込むのは、file:// でなくても data.js を待つ一手を省けるため。
// `<` を逃がすのは、ページの文字列に `</script>` があっても、読み込み側の HTML を壊さないため。
export const dataScript = (data: WrappedData): string =>
  `window.__WRAPPED__ = ${JSON.stringify(data).replaceAll("<", "\\u003c")};\n`

export const writeSite = (data: WrappedData, outDir: string): Effect.Effect<void, SiteError> =>
  Effect.gen(function* () {
    const built = yield* findBuiltSite
    yield* Effect.tryPromise({
      try: async () => {
        await rm(outDir, { recursive: true, force: true })
        await mkdir(outDir, { recursive: true, mode: 0o700 })
        await cp(built, outDir, { recursive: true })
        await writeFile(join(outDir, "data.js"), dataScript(data), { mode: 0o600 })
      },
      catch: (cause) => new SiteError({ message: `ページを出力できませんでした: ${outDir}`, cause }),
    })
  })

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

const resolveInside = async (root: string, urlPath: string): Promise<string | null> => {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0]!)
  } catch {
    return null
  }
  const target = resolve(root, `.${decoded}`)
  // `..` で書き出し先の外 (キャッシュのほかのファイルなど) を配らないため。
  if (target !== root && !target.startsWith(root + sep)) return null
  const candidates = [target, join(target, "index.html"), `${target}.html`]
  for (const candidate of candidates) {
    try {
      if ((await stat(candidate)).isFile()) return candidate
    } catch {}
  }
  return null
}

const listen = (server: Server, port: number): Promise<number> =>
  new Promise((resolvePort, reject) => {
    server.once("error", reject)
    // 127.0.0.1 だけで待つのは、集めたものを同じネットワークのほかの端末から読めないようにするため。
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject)
      const address = server.address()
      resolvePort(typeof address === "object" && address !== null ? address.port : port)
    })
  })

const handle = (root: string) => (request: IncomingMessage, response: ServerResponse) => {
  void (async () => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405).end()
      return
    }
    const file = await resolveInside(root, request.url ?? "/")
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
}

export const serve = (root: string, port: number): Effect.Effect<string, SiteError> =>
  Effect.tryPromise({
    try: async () => {
      const server = createServer(handle(resolve(root)))
      const actual = await listen(server, port).catch(async (error: NodeJS.ErrnoException) => {
        // 使われているポートで止めずに空いている番号にするのは、前に開いたままのものがあっても動くようにするため。
        if (error.code !== "EADDRINUSE" || port === 0) throw error
        return listen(server, 0)
      })
      return `http://127.0.0.1:${actual}/`
    },
    catch: (cause) => new SiteError({ message: "ページを表示するサーバーを起動できませんでした", cause }),
  })

// 開けなくても失敗にしないのは、SSH 先などブラウザの無い環境でも、表示した URL を手で開けるため。
export const openBrowser = (url: string): Effect.Effect<void> =>
  Effect.sync(() => {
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
    } catch {}
  })
