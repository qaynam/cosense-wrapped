#!/usr/bin/env node
import { join } from "node:path"
import { parseArgs } from "node:util"

import { buildWrapped } from "./analyze.js"
import { Cache, defaultCacheRoot } from "./cache.js"
import { collect, UserFacingError } from "./collect.js"
import { demoInput } from "./demo.js"
import { createProgress } from "./progress.js"
import { readSecret } from "./secret.js"
import { openBrowser, serve, writeSite } from "./site.js"
import { assertTimeZone, systemTimeZone } from "./time.js"

const HELP = `cosense-wrapped — 1 年分の、自分の Cosense の振り返り

使い方:
  cosense-wrapped [year] [pat] [options]
  cosense-wrapped --demo

引数:
  year   振り返る年。省くと今年
  pat    Cosense の Personal Access Token。省くと環境変数 COSENSE_PAT、
         それも無ければ端末で入力する (入力は表示しない)。
         発行: https://scrapbox.io/settings/personal-access-tokens

options:
  --demo               作り物のデータで画面を出す (トークン不要、通信しない)
  --projects <a,b>     読むプロジェクトを名前で絞る
  --interval <ms>      Cosense への要求の間隔 (既定 500、最小 200)
  --tz <zone>          月・曜日・時刻を数えるタイムゾーン (既定はこの端末: ${systemTimeZone()})
  --refresh            ページ一覧のキャッシュを使わずに読み直す
  --cache-dir <dir>    キャッシュの置き場所 (既定 ${defaultCacheRoot()})
  --out <dir>          ページを書き出す場所 (既定はキャッシュの中)
  --port <n>           配るポート (既定 4519。使われていたら空いている番号)
  --no-open            ブラウザを開かない
  --no-serve           書き出すだけで、配らない
  -h, --help           このヘルプ
`

const fail = (message: string): never => {
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

const main = async (): Promise<void> => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: {
      demo: { type: "boolean", default: false },
      projects: { type: "string" },
      interval: { type: "string", default: "500" },
      tz: { type: "string" },
      refresh: { type: "boolean", default: false },
      "cache-dir": { type: "string" },
      out: { type: "string" },
      port: { type: "string", default: "4519" },
      open: { type: "boolean", default: true },
      serve: { type: "boolean", default: true },
      origin: { type: "string", default: "https://scrapbox.io" },
      help: { type: "boolean", short: "h", default: false },
    },
  })
  if (values.help) {
    process.stdout.write(HELP)
    return
  }

  const thisYear = new Date().getFullYear()
  const year = positionals[0] === undefined ? thisYear : Number(positionals[0])
  if (!Number.isInteger(year) || year < 2008 || year > thisYear) {
    // 年の代わりにトークンを渡されたこともありうるので、受け取った値は表示しない。
    fail(`1 つめの引数には、振り返る年を 2008 から ${thisYear} までの数で渡してください。`)
  }
  const intervalMs = Number(values.interval)
  if (!Number.isFinite(intervalMs) || intervalMs < 200) fail("--interval は 200 以上の数 (ミリ秒) で渡してください")
  const port = Number(values.port)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) fail(`--port が数ではありません: ${values.port}`)
  const timeZone = values.tz ?? systemTimeZone()
  try {
    assertTimeZone(timeZone)
  } catch {
    fail(`知らないタイムゾーンです: ${timeZone}`)
  }
  const origin = values.origin.replace(/\/+$/, "")

  const progress = createProgress()
  const cacheRoot = values["cache-dir"] ?? defaultCacheRoot()
  let outDir: string
  let data: ReturnType<typeof buildWrapped>

  if (values.demo) {
    data = buildWrapped(demoInput(year, timeZone), { demo: true })
    outDir = values.out ?? join(cacheRoot, "demo", String(year), "site")
  } else {
    const pat = positionals[1] ?? process.env.COSENSE_PAT ?? (await readSecret("Personal Access Token: "))
    if (pat === undefined || pat.trim() === "") {
      fail(
        "Personal Access Token を渡してください (引数、環境変数 COSENSE_PAT、または端末での入力)。\n" +
          `発行: ${origin}/settings/personal-access-tokens`,
      )
    }
    const cache = new Cache(cacheRoot)
    const input = await collect({
      pat: pat!.trim(),
      year,
      timeZone,
      origin,
      intervalMs,
      cache,
      refresh: values.refresh,
      onlyProjects: values.projects
        ?.split(",")
        .map((name) => name.trim())
        .filter((name) => name !== ""),
      progress,
    })
    progress.update("集計しています…")
    data = buildWrapped(input)
    outDir = values.out ?? cache.path(input.me.id, String(year), "site")
  }

  await writeSite(data, outDir)
  progress.clear()
  progress.log(
    `${data.year} 年: ${data.totals.chars.toLocaleString("ja-JP")} 文字 / ${data.totals.pages.toLocaleString("ja-JP")} ページ`,
  )
  progress.log(`ページを書き出しました: ${outDir}`)
  if (!values.serve) return

  const { url } = await serve(outDir, port)
  progress.log(`${url} で開けます (止めるには Ctrl+C)`)
  if (values.open) openBrowser(url)
}

main().catch((error: unknown) => {
  if (error instanceof UserFacingError) fail(error.message)
  fail(error instanceof Error ? (error.stack ?? error.message) : String(error))
})
