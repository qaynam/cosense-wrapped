#!/usr/bin/env node
import { homedir } from "node:os"
import { join, resolve } from "node:path"

import { Cause, Console, Effect, Exit, Layer, Option } from "effect"

import { Cache, defaultCacheRoot, FileCache } from "../collect/cache.js"
import { collect } from "../collect/collect.js"
import type { CacheWriteError, FetchError } from "../collect/errors.js"
import { PoliteHttpClient } from "../collect/http.js"
import type { WrappedData } from "../model/wrapped.js"
import { buildWrapped } from "../stats/analyze.js"
import { demoInput } from "../stats/demo.js"
import { COSENSE_ORIGIN, type ConfigError, helpText, loadOptions, type Options } from "./options.js"
import { resolvePat } from "./pat.js"
import { rehearseCollect } from "./rehearsal.js"
import { openBrowser, serve, type SiteError, writeSite } from "./site.js"
import { saveStandalone, standaloneFileName } from "./standalone.js"
import { Terminal, TerminalLive } from "./terminal/reporter.js"

type Failure = ConfigError | FetchError | CacheWriteError | SiteError

// 失敗の文に、要求の URL や応答の中身を入れない。トークンは入らないが、非公開のプロジェクトや
// ページの名前が端末の記録に残るため。
const describe = (failure: Failure): string => {
  switch (failure._tag) {
    case "ConfigError":
    case "SiteError":
      return failure.message
    case "AuthError":
      return "Personal Access Token が受け付けられませんでした。https://scrapbox.io/settings/personal-access-tokens で発行したものを渡してください。"
    case "RateLimitError":
      return "Cosense が混んでいて、待ってもやり直せませんでした。時間をおいて、もう一度動かしてください（読んだところから続けます）。"
    case "ServerError":
      return `Cosense がエラーを返しました（HTTP ${failure.status}）。時間をおいて、もう一度動かしてください（読んだところから続けます）。`
    case "NetworkError":
      return "Cosense に接続できませんでした。ネットワークを確かめて、もう一度動かしてください。"
    case "ParseError":
      return `${failure.what}を読み込めませんでした。Cosense の応答の形が変わったのかもしれません。`
    case "UnexpectedResponseError":
      return `Cosense から予期しない応答が返りました（HTTP ${failure.status}）。`
    case "CacheWriteError":
      return "キャッシュに書けませんでした。--cache-dir の場所に書けるか確かめてください。"
  }
}

const shortPath = (path: string): string => (path.startsWith(homedir()) ? `~${path.slice(homedir().length)}` : path)

const gather = (options: Options) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal
    if (options.demo) {
      const input = demoInput(options.year, options.timeZone)
      yield* rehearseCollect(input, terminal.traits.canRedraw)
      return { data: buildWrapped(input, { demo: true }), owner: "demo" }
    }
    if (options.patArgument !== null) {
      yield* terminal.notice(
        "引数で渡したトークンは、シェルの履歴に残ります。次からは引数を省いて、入力の求めで入れてください。",
      )
    }
    const pat = yield* resolvePat(options.patArgument, COSENSE_ORIGIN)
    const input = yield* collect({
      pat,
      year: options.year,
      timeZone: options.timeZone,
      origin: COSENSE_ORIGIN,
      refresh: options.refresh,
      onlyProjects: options.projects,
      concurrency: options.concurrency,
      listPages: options.listPages,
    }).pipe(
      Effect.provide(PoliteHttpClient({ concurrency: options.concurrency, intervalMs: options.intervalMs })),
    )
    return { data: buildWrapped(input), owner: input.me.id }
  })

const present = (options: Options, data: WrappedData, outDir: string) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal
    yield* terminal.counted(data)
    yield* writeSite(data, outDir, { replaceUnmarked: options.out === null })
    yield* terminal.written(shortPath(outDir))
    // 今いるフォルダに置く。出力先 (キャッシュの中) に置くと、同じ年を書き出し直したときやキャッシュを消したときに、
    // 一緒に消えてしまう。保存できなくても、ページは見られるので止めない。
    const saved = resolve(standaloneFileName(data))
    yield* saveStandalone(data, saved).pipe(
      Effect.matchEffect({
        onSuccess: () => terminal.saved(shortPath(saved)),
        onFailure: (failure) => terminal.notice(failure.message),
      }),
    )
    if (!options.serve) return
    const { url, idle } = yield* serve(outDir, options.port)
    yield* terminal.serving(url)
    if (options.open) yield* openBrowser(url)
    yield* idle
    yield* terminal.notice("30分使われなかったので、ページを表示するサーバーを止めました。")
  })

const program = (options: Options) =>
  Effect.gen(function* () {
    const terminal = yield* Terminal
    yield* terminal.intro(options.year, options.demo)
    const cache = yield* Cache
    const { data, owner } = yield* gather(options)
    const outDir = options.out ?? join(cache.root, owner, String(options.year), "site")
    yield* present(options, data, outDir)
  }).pipe(Effect.tapError((failure: Failure) => Effect.flatMap(Terminal, (terminal) => terminal.failed(describe(failure)))))

const main = Effect.gen(function* () {
  const options = yield* loadOptions(process.argv.slice(2)).pipe(
    Effect.tapError((failure) => Effect.sync(() => process.stderr.write(`${failure.message}\n`))),
  )
  const cacheRoot = options.cacheDir ?? defaultCacheRoot()
  if (options.help) return yield* Console.log(helpText(cacheRoot))
  yield* program(options).pipe(Effect.provide(Layer.merge(TerminalLive(), FileCache(cacheRoot))))
})

// SIGINT を受けて自分で exit するのは、Node の既定のままだと exit の後片付け (カーソルを戻すなど) が走らないため。
process.once("SIGINT", () => process.exit(130))

// 失敗の文はもう表示しているので、ここでは型で拾えなかった不具合 (defect) だけを出す。
void Effect.runPromiseExit(main).then((exit) => {
  if (Exit.isSuccess(exit)) return
  if (Option.isNone(Cause.failureOption(exit.cause))) process.stderr.write(`${Cause.pretty(exit.cause)}\n`)
  process.exitCode = 1
})
