import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { request } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { Effect, Exit } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { DATA_FILE, OUT_MARKER, serve, type Serving, writeSite } from "../../src/cli/site.js"
import type { WrappedData } from "../../src/model/wrapped.js"

const root = mkdtempSync(join(tmpdir(), "wrapped-site-"))
const built = join(root, "built")
mkdirSync(join(built, "_astro"), { recursive: true })
writeFileSync(join(built, "index.html"), "<!doctype html><title>t</title>")
writeFileSync(join(built, "_astro", "page.js"), "export {}")

const data = { year: 2026, demo: true, note: "</script>" } as unknown as WrappedData

let dirCount = 0
const freshDir = () => join(root, `out-${dirCount++}`)

const write = (outDir: string, replaceUnmarked = false) =>
  Effect.runPromiseExit(writeSite(data, outDir, { replaceUnmarked, built }))

interface Reply {
  readonly status: number
  readonly headers: Record<string, string | string[] | undefined>
  readonly body: string
}

// fetch は Host や Sec-Fetch-Site を自分で決めて上書きさせないので、node:http で送る。
const send = (port: number, path: string, headers: Record<string, string> = {}): Promise<Reply> =>
  new Promise((resolveReply, reject) => {
    const req = request({ host: "127.0.0.1", port, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let body = ""
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => (body += chunk))
      res.on("end", () => resolveReply({ status: res.statusCode ?? 0, headers: res.headers, body }))
    })
    req.on("error", reject)
    req.end()
  })

describe("writeSite", () => {
  it("集めたものはスクリプトでなく JSON に書き、書き出したしるしを置く", async () => {
    const outDir = freshDir()
    expect(Exit.isSuccess(await write(outDir))).toBe(true)
    expect(JSON.parse(readFileSync(join(outDir, DATA_FILE), "utf8"))).toEqual(data)
    expect(existsSync(join(outDir, "data.js"))).toBe(false)
    expect(existsSync(join(outDir, OUT_MARKER))).toBe(true)
  })

  it("しるしのあるフォルダは、中身ごと置き換える", async () => {
    const outDir = freshDir()
    await write(outDir)
    writeFileSync(join(outDir, "old.txt"), "old")
    expect(Exit.isSuccess(await write(outDir))).toBe(true)
    expect(existsSync(join(outDir, "old.txt"))).toBe(false)
  })

  it("空のフォルダには書き出す", async () => {
    const outDir = freshDir()
    mkdirSync(outDir)
    expect(Exit.isSuccess(await write(outDir))).toBe(true)
  })

  it("しるしの無い、空でないフォルダは消さずに止める", async () => {
    const outDir = freshDir()
    mkdirSync(outDir)
    writeFileSync(join(outDir, "keep.txt"), "keep")
    expect(Exit.isFailure(await write(outDir))).toBe(true)
    expect(readFileSync(join(outDir, "keep.txt"), "utf8")).toBe("keep")
  })

  it("既定の出力先だけは、しるしが無くても置き換える", async () => {
    const outDir = freshDir()
    mkdirSync(outDir)
    writeFileSync(join(outDir, "data.js"), "old")
    expect(Exit.isSuccess(await write(outDir, true))).toBe(true)
    expect(existsSync(join(outDir, "data.js"))).toBe(false)
  })
})

describe("serve", () => {
  let serving: Serving
  let port: number
  let token: string

  beforeAll(async () => {
    const outDir = freshDir()
    await write(outDir)
    serving = await Effect.runPromise(serve(outDir, 0))
    const url = new URL(serving.url)
    port = Number(url.port)
    token = url.pathname.split("/")[1]!
  })

  it("端末に出す URL は、127.0.0.1 の空いているポートの、推測できないトークンの下を指す", () => {
    expect(serving.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9_-]{32}\/$/)
    expect(port).toBeGreaterThan(0)
  })

  it("トークンの下では、ページと JSON を配る", async () => {
    const page = await send(port, `/${token}/`, { "sec-fetch-site": "none" })
    expect(page.status).toBe(200)
    const json = await send(port, `/${token}/${DATA_FILE}`, {
      "sec-fetch-site": "same-origin",
      origin: `http://127.0.0.1:${port}`,
    })
    expect(json.status).toBe(200)
    expect(json.headers["content-type"]).toContain("application/json")
    expect(JSON.parse(json.body)).toEqual(data)
    expect((await send(port, `/${token}/`, { host: `localhost:${port}` })).status).toBe(200)
  })

  it("トークンの最後の / が無ければ、ある URL へ送る", async () => {
    const reply = await send(port, `/${token}`)
    expect(reply.status).toBe(301)
    expect(reply.headers.location).toBe(`/${token}/`)
  })

  it("どの応答にも CSP (frame-ancestors 'none') と、ほかのオリジンに読ませない指定を付ける", async () => {
    for (const reply of [await send(port, `/${token}/`), await send(port, "/"), await send(port, "/", { host: "evil.example" })]) {
      expect(reply.headers["content-security-policy"]).toContain("frame-ancestors 'none'")
      expect(reply.headers["content-security-policy"]).toContain("connect-src 'self'")
      expect(reply.headers["cross-origin-resource-policy"]).toBe("same-origin")
      expect(reply.headers["x-content-type-options"]).toBe("nosniff")
    }
  })

  it("Host が 127.0.0.1 と localhost のこのポートでなければ断る (DNS rebinding)", async () => {
    for (const host of ["attacker.example", `attacker.example:${port}`, `127.0.0.1:${port + 1}`, "127.0.0.1"]) {
      expect((await send(port, `/${token}/${DATA_FILE}`, { host })).status).toBe(403)
    }
  })

  it("ほかのサイトから読み込ませる要求は、Sec-Fetch-Site で断る (XSSI)", async () => {
    for (const site of ["cross-site", "same-site"]) {
      expect((await send(port, `/${token}/${DATA_FILE}`, { "sec-fetch-site": site })).status).toBe(403)
    }
  })

  it("ほかのオリジンから送られた要求は、Origin で断る", async () => {
    for (const origin of ["https://attacker.example", `http://127.0.0.1:${port + 1}`, "null"]) {
      expect((await send(port, `/${token}/${DATA_FILE}`, { origin })).status).toBe(403)
    }
  })

  it("トークンの無い URL・違うトークン・しるしのファイル・外へ出るパスには、何も無いと答える", async () => {
    const paths = [
      `/${DATA_FILE}`,
      "/",
      `/${"x".repeat(token.length)}/${DATA_FILE}`,
      `/${token}/${OUT_MARKER}`,
      `/${token}/..%2f..%2fbuilt%2findex.html`,
    ]
    for (const path of paths) {
      const reply = await send(port, path)
      expect(reply.status, path).toBe(404)
      expect(reply.body).not.toContain("2026")
    }
  })

  it("GET と HEAD のほかのメソッドは受け付けない", async () => {
    const reply = await new Promise<number>((resolveStatus, reject) => {
      const req = request(
        { host: "127.0.0.1", port, path: `/${token}/`, method: "POST", headers: { host: `127.0.0.1:${port}` } },
        (res) => {
          res.resume()
          resolveStatus(res.statusCode ?? 0)
        },
      )
      req.on("error", reject)
      req.end()
    })
    expect(reply).toBe(405)
  })
})

describe("serve を放っておいたとき", () => {
  let stopped: Serving

  afterAll(async () => {
    await Effect.runPromise(stopped.idle)
  })

  it("決めた時間ページが読まれなければ、サーバーを止める", async () => {
    const outDir = freshDir()
    await write(outDir)
    stopped = await Effect.runPromise(serve(outDir, 0, 50))
    const port = Number(new URL(stopped.url).port)
    await Effect.runPromise(stopped.idle.pipe(Effect.timeout("5 seconds")))
    await expect(send(port, new URL(stopped.url).pathname)).rejects.toThrow()
  })
})
