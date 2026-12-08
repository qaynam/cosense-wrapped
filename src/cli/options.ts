import { parseArgs } from "node:util"

import { Data, Effect, Either, Redacted } from "effect"

import { DEFAULT_CONCURRENCY } from "../collect/http.js"
import { isKnownTimeZone, systemTimeZone } from "../stats/time.js"

export class ConfigError extends Data.TaggedError("ConfigError")<{ readonly message: string }> {}

export interface Options {
  readonly help: boolean
  readonly demo: boolean
  readonly year: number
  readonly patArgument: Redacted.Redacted<string> | null
  readonly projects: readonly string[] | null
  readonly intervalMs: number
  readonly concurrency: number
  readonly timeZone: string
  readonly refresh: boolean
  readonly cacheDir: string | null
  readonly out: string | null
  readonly port: number
  readonly open: boolean
  readonly serve: boolean
  readonly origin: string
}

export const helpText = (cacheRoot: string): string => `cosense-wrapped — 1年ぶんの、自分の Cosense のふりかえり

使い方:
  cosense-wrapped [year] [pat] [options]
  cosense-wrapped --demo

引数:
  year   ふりかえる年。省くと今年
  pat    Cosense の Personal Access Token。省くと環境変数 COSENSE_PAT、
         それも無ければ端末で入力する（入力は表示しない）。
         発行: https://scrapbox.io/settings/personal-access-tokens

options:
  --demo               作り物のデータで画面を出す（トークン不要、Cosense に接続しない）
  --projects <a,b>     読むプロジェクトを名前で絞る
  --interval <ms>      同じ枠で次の要求を送るまでの間（既定 500、最小 200）
  --concurrency <n>    同時に送る要求の数（既定 ${DEFAULT_CONCURRENCY}、1 から ${DEFAULT_CONCURRENCY}）
  --tz <zone>          月・曜日・時刻を数えるタイムゾーン（既定はこの端末: ${systemTimeZone()}）
  --refresh            ページ一覧のキャッシュを使わずに読み直す
  --cache-dir <dir>    キャッシュの置き場所（既定 ${cacheRoot}）
  --out <dir>          ページの出力先（既定はキャッシュの中）
  --port <n>           ページを表示するサーバーのポート（既定 4519。使われていたら空いている番号）
  --no-open            ブラウザを開かない
  --no-serve           出力するだけで、サーバーを起動しない
  -h, --help           このヘルプ
`

const fail = (message: string) => Either.left(new ConfigError({ message }))

export const parseOptions = (argv: readonly string[], thisYear: number): Either.Either<Options, ConfigError> => {
  const parsed = Either.try({
    try: () =>
      parseArgs({
        args: [...argv],
        allowPositionals: true,
        allowNegative: true,
        options: {
          demo: { type: "boolean", default: false },
          projects: { type: "string" },
          interval: { type: "string", default: "500" },
          concurrency: { type: "string", default: String(DEFAULT_CONCURRENCY) },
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
      }),
    catch: (error) => new ConfigError({ message: error instanceof Error ? error.message : String(error) }),
  })
  if (Either.isLeft(parsed)) return Either.left(parsed.left)
  const { values, positionals } = parsed.right

  const year = positionals[0] === undefined ? thisYear : Number(positionals[0])
  // 受け取った値を文に入れないのは、年の代わりにトークンを渡されることがあるため。
  if (!Number.isInteger(year) || year < 2008 || year > thisYear) {
    return fail(`1つ目の引数には、ふりかえる年を 2008 から ${thisYear} までの数で渡してください。`)
  }
  const intervalMs = Number(values.interval)
  if (!Number.isFinite(intervalMs) || intervalMs < 200) return fail("--interval は 200 以上の数（ミリ秒）で渡してください。")
  const concurrency = Number(values.concurrency)
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > DEFAULT_CONCURRENCY) {
    return fail(`--concurrency は 1 から ${DEFAULT_CONCURRENCY} までの数で渡してください。`)
  }
  const port = Number(values.port)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) return fail("--port は 0 から 65535 までの数で渡してください。")
  const timeZone = values.tz ?? systemTimeZone()
  if (!isKnownTimeZone(timeZone)) return fail(`対応していないタイムゾーンです: ${timeZone}`)

  return Either.right({
    help: values.help,
    demo: values.demo,
    year,
    patArgument: positionals[1] === undefined ? null : Redacted.make(positionals[1].trim()),
    projects:
      values.projects
        ?.split(",")
        .map((name) => name.trim())
        .filter((name) => name !== "") ?? null,
    intervalMs,
    concurrency,
    timeZone,
    refresh: values.refresh,
    cacheDir: values["cache-dir"] ?? null,
    out: values.out ?? null,
    port,
    open: values.open,
    serve: values.serve,
    origin: values.origin.replace(/\/+$/, ""),
  })
}

export const loadOptions = (argv: readonly string[]): Effect.Effect<Options, ConfigError> =>
  Effect.flatMap(
    Effect.sync(() => new Date().getFullYear()),
    (thisYear) => parseOptions(argv, thisYear),
  )
