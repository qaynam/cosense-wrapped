import { parseArgs } from "node:util"

import { Data, Effect, Either, Redacted } from "effect"

import { DEFAULT_CONCURRENCY } from "../collect/http.js"
import { PAGE_LIST_LIMIT } from "../collect/page-list.js"
import { DEFAULT_LIST_PAGES } from "../collect/scan.js"
import { isKnownTimeZone, systemTimeZone } from "../stats/time.js"

export class ConfigError extends Data.TaggedError("ConfigError")<{ readonly message: string }> {}

// トークンを送る先。引数で変えられるようにしないのは、変えた行をコピーして動かすと、トークンをほかの送り先へ渡してしまうため。
export const COSENSE_ORIGIN = "https://scrapbox.io"

export interface Options {
  readonly help: boolean
  readonly demo: boolean
  readonly year: number
  readonly patArgument: Redacted.Redacted<string> | null
  readonly projects: readonly string[] | null
  readonly intervalMs: number
  readonly concurrency: number
  readonly listPages: number
  readonly timeZone: string
  readonly refresh: boolean
  readonly cacheDir: string | null
  readonly out: string | null
  readonly port: number
  readonly open: boolean
  readonly serve: boolean
}

export const helpText = (cacheRoot: string): string => `cosense-wrapped — 1年分の、自分の Cosense の振り返り

使い方:
  cosense-wrapped [year] [options]
  cosense-wrapped --demo

例:
  npx cosense-wrapped 2026

引数:
  year   振り返る年。省くと今年

トークン (Personal Access Token):
  端末で入力する（入力は表示しない）。環境変数 COSENSE_PAT でも渡せる。
  2 つ目の引数でも渡せるが、シェルの履歴に残るので勧めない。
  発行と削除: ${COSENSE_ORIGIN}/settings/personal-access-tokens
  使い終わったら、このページで消す。

options:
  --demo               作り物のデータで画面を出す（トークン不要、Cosense に接続しない）
  --projects <a,b>     読むプロジェクトを名前で絞る
  --interval <ms>      同じ枠で次の要求を送るまでの間（既定 500、最小 200）
  --concurrency <n>    同時に送る要求の数（既定 ${DEFAULT_CONCURRENCY}、1 から ${DEFAULT_CONCURRENCY}）
  --list-pages <n>     1つのプロジェクトで、ページ一覧を更新が新しい順に読むページ数の上限
                       （既定 ${DEFAULT_LIST_PAGES}、${PAGE_LIST_LIMIT} ごと）
  --tz <zone>          月・曜日・時刻を数えるタイムゾーン（既定はこの端末: ${systemTimeZone()}）
  --refresh            ページ一覧のキャッシュを使わずに読み直す
  --cache-dir <dir>    キャッシュの置き場所（既定 ${cacheRoot}）
  --out <dir>          ページの出力先（既定はキャッシュの中）。まだ無いか空のフォルダか、
                       前に書き出したフォルダを渡す（ほかのフォルダは消さずに止める）
  --port <n>           ページを表示するサーバーのポート（既定は空いている番号）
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
          "list-pages": { type: "string", default: String(DEFAULT_LIST_PAGES) },
          tz: { type: "string" },
          refresh: { type: "boolean", default: false },
          "cache-dir": { type: "string" },
          out: { type: "string" },
          port: { type: "string", default: "0" },
          open: { type: "boolean", default: true },
          serve: { type: "boolean", default: true },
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
    return fail(`1つ目の引数には、振り返る年を 2008 から ${thisYear} までの数で渡してください。`)
  }
  const intervalMs = Number(values.interval)
  if (!Number.isFinite(intervalMs) || intervalMs < 200) return fail("--interval は 200 以上の数（ミリ秒）で渡してください。")
  const concurrency = Number(values.concurrency)
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > DEFAULT_CONCURRENCY) {
    return fail(`--concurrency は 1 から ${DEFAULT_CONCURRENCY} までの数で渡してください。`)
  }
  const listPages = Number(values["list-pages"])
  if (!Number.isInteger(listPages) || listPages < PAGE_LIST_LIMIT || listPages % PAGE_LIST_LIMIT !== 0) {
    return fail(`--list-pages は ${PAGE_LIST_LIMIT} ごとの数（${PAGE_LIST_LIMIT} 以上）で渡してください。`)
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
    listPages,
    timeZone,
    refresh: values.refresh,
    cacheDir: values["cache-dir"] ?? null,
    out: values.out ?? null,
    port,
    open: values.open,
    serve: values.serve,
  })
}

export const loadOptions = (argv: readonly string[]): Effect.Effect<Options, ConfigError> =>
  Effect.flatMap(
    Effect.sync(() => new Date().getFullYear()),
    (thisYear) => parseOptions(argv, thisYear),
  )
