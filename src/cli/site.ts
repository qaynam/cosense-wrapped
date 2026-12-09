import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { createReadStream } from "node:fs"
import { access, cp, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { extname, join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

import { Data, Effect } from "effect"

import { HEADER_CSP } from "../csp.js"
import type { WrappedData } from "../model/wrapped.js"

export class SiteError extends Data.TaggedError("SiteError")<{ readonly message: string; readonly cause?: unknown }> {}

// `node dist/cli.mjs` と `bun src/cli/main.ts` の両方から動くので、どちらの置き場所も探す。
const builtSiteCandidates = (): string[] => {
  const here = fileURLToPath(new URL(".", import.meta.url))
  return [join(here, "site"), join(here, "..", "..", "dist", "site"), join(here, "..", "dist", "site")]
}

export const findBuiltSite = Effect.gen(function* () {
  for (const candidate of builtSiteCandidates()) {
    const found = yield* Effect.option(Effect.tryPromise(() => access(join(candidate, "index.html"))))
    if (found._tag === "Some") return candidate
  }
  return yield* Effect.fail(
    new SiteError({ message: "ビルド済みのページが見つかりません。先に `pnpm build` を実行してください。" }),
  )
})

// 集めたものは、ページが同じオリジンから fetch で読む JSON にする。スクリプト (data.js) にすると、
// ほかのサイトのページが <script src> で読み込んで中身を取り出せる。
export const DATA_FILE = "data.json"

// 書き出したフォルダに置く印。次に書き出すとき、印のあるフォルダだけを中身ごと置き換える。
export const OUT_MARKER = ".cosense-wrapped"

const MARKER_TEXT = "cosense-wrapped が書き出したフォルダです。次に書き出すとき、このフォルダを中身ごと置き換えます。\n"

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException | null)?.code === "ENOENT"

export interface WriteSiteOptions {
  // 印が無くても置き換えてよいか。既定の出力先はキャッシュの中の決まった場所なので、前の版が印を置かずに
  // 書いたものでも置き換える。--out で渡された場所は、打ち間違いで ~ などを消さないように置き換えない。
  readonly replaceUnmarked: boolean
  // 写すビルド済みのページ。省くと、このパッケージの中から探す。
  readonly built?: string
}

// 書き出す前に、出力先を空のフォルダにする。消してよいのは、印のあるフォルダと空のフォルダだけ。
const clearOutDir = async (outDir: string, { replaceUnmarked }: WriteSiteOptions): Promise<string | null> => {
  const entries = await readdir(outDir).catch((error: unknown) => {
    if (isMissing(error)) return null
    throw error
  })
  if (entries === null || entries.length === 0) return null
  if (!entries.includes(OUT_MARKER) && !replaceUnmarked) {
    return `出力先のフォルダが空ではなく、cosense-wrapped が書き出したものでもないので、消さずに止めました: ${outDir}\n空のフォルダか、まだ無いフォルダを --out に渡してください。`
  }
  await rm(outDir, { recursive: true, force: true })
  return null
}

export const writeSite = (data: WrappedData, outDir: string, options: WriteSiteOptions): Effect.Effect<void, SiteError> =>
  Effect.gen(function* () {
    const built = options.built ?? (yield* findBuiltSite)
    const refused = yield* Effect.tryPromise({
      try: () => clearOutDir(outDir, options),
      catch: (cause) => new SiteError({ message: `ページを出力できませんでした: ${outDir}`, cause }),
    })
    if (refused !== null) return yield* Effect.fail(new SiteError({ message: refused }))
    yield* Effect.tryPromise({
      try: async () => {
        await mkdir(outDir, { recursive: true, mode: 0o700 })
        await writeFile(join(outDir, OUT_MARKER), MARKER_TEXT, { mode: 0o600 })
        await cp(built, outDir, { recursive: true })
        await writeFile(join(outDir, DATA_FILE), JSON.stringify(data), { mode: 0o600 })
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
    decoded = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  // 印のファイルのような . で始まる名前は配らない。ページが使うものではないため。
  if (decoded.split("/").some((segment) => segment.startsWith("."))) return null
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

const SAFE_FETCH_SITES = new Set(["same-origin", "none"])

// どの応答にも付ける。ほかのオリジンのページから、読み込みも埋め込みもさせない。
const COMMON_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": HEADER_CSP,
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "no-referrer",
} as const

interface Gate {
  readonly token: string
  // listen が済むまでポートが決まらないので、要求のたびに読む。
  readonly port: () => number
}

// ほかのサイトのページからの要求を断る。断る理由を応答に書かないのは、相手に手がかりを渡さないため。
//   - Host を見るのは、DNS rebinding (相手のドメインを 127.0.0.1 に向け直す) で、同じオリジンのふりをさせないため。
//   - Sec-Fetch-Site と Origin を見るのは、ほかのサイトのページから <script> や fetch で読ませないため。
//     Sec-Fetch-Site が無い要求 (古いブラウザや curl) は通す。そのときも Host と、URL のトークンで止まる。
export const refusal = (headers: IncomingMessage["headers"], port: number): number | null => {
  const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`]
  if (!allowedHosts.includes((headers.host ?? "").toLowerCase())) return 403
  const site = headers["sec-fetch-site"]
  if (typeof site === "string" && !SAFE_FETCH_SITES.has(site.toLowerCase())) return 403
  const origin = headers.origin
  if (typeof origin === "string" && !allowedHosts.map((host) => `http://${host}`).includes(origin.toLowerCase())) return 403
  return null
}

const handle = (root: string, gate: Gate, seen: () => void) => (request: IncomingMessage, response: ServerResponse) => {
  void (async () => {
    const refused = refusal(request.headers, gate.port())
    if (refused !== null) {
      response.writeHead(refused, COMMON_HEADERS).end()
      return
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, COMMON_HEADERS).end()
      return
    }
    const path = (request.url ?? "/").split("?")[0]!
    const prefix = `/${gate.token}`
    // トークンの無い URL は、表示した URL を知らない相手からの要求なので、何も無いのと同じに答える。
    if (path === prefix) {
      response.writeHead(301, { ...COMMON_HEADERS, location: `${prefix}/` }).end()
      return
    }
    const file = path.startsWith(`${prefix}/`) ? await resolveInside(root, path.slice(prefix.length)) : null
    if (file === null) {
      response.writeHead(404, { ...COMMON_HEADERS, "content-type": "text/plain; charset=utf-8" }).end("not found")
      return
    }
    seen()
    response.writeHead(200, {
      ...COMMON_HEADERS,
      "content-type": CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    })
    if (request.method === "HEAD") response.end()
    else createReadStream(file).pipe(response)
  })()
}

// 見終わったあとも開いたままにしないため、この時間ページが読まれなければ止める。
export const IDLE_STOP_MS = 30 * 60 * 1000

export interface Serving {
  // 端末に出す URL。トークンはここにだけ載る。
  readonly url: string
  // 使われないまま IDLE_STOP_MS たって止まったときに終わる。
  readonly idle: Effect.Effect<void>
}

export const serve = (root: string, port: number, idleMs: number = IDLE_STOP_MS): Effect.Effect<Serving, SiteError> =>
  Effect.tryPromise({
    try: async () => {
      const token = randomBytes(24).toString("base64url")
      let actual = port
      let lastSeen = Date.now()
      const server = createServer(handle(resolve(root), { token, port: () => actual }, () => (lastSeen = Date.now())))
      actual = await listen(server, port).catch(async (error: NodeJS.ErrnoException) => {
        // 使われているポートで止めずに空いている番号にするのは、前に開いたままのものがあっても動くようにするため。
        if (error.code !== "EADDRINUSE" || port === 0) throw error
        return listen(server, 0)
      })
      const stopped = new Promise<void>((resolveStopped) => {
        const timer = setInterval(
          () => {
            if (Date.now() - lastSeen < idleMs) return
            clearInterval(timer)
            server.close(() => resolveStopped())
            // ブラウザがつないだままの接続があると close が終わらないので、こちらから切る。
            server.closeAllConnections()
          },
          Math.min(idleMs, 60_000),
        )
      })
      return { url: `http://127.0.0.1:${actual}/${token}/`, idle: Effect.promise(() => stopped) }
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
