import type { HttpClient, PageDetail } from "@cosense-toolbox/api/effect"
import { Effect, Option, type Redacted, Schema } from "effect"

import type { SourcePage } from "../model/source.js"
import { Cache } from "./cache.js"
import type { CacheWriteError, FetchError } from "./errors.js"
import { fetchListedPageAt, fetchPageListChunk, ListedPage, PAGE_LIST_LIMIT, type PageListChunk } from "./page-list.js"
import { CollectEvent, emit, type Progress } from "./progress.js"

// 1 つのプロジェクトで読む、その年から今日までに更新されたページの数の既定の上限。
export const DEFAULT_LIST_PAGES = 50 * PAGE_LIST_LIMIT

// 一覧は日に何度も変わるので 1 日で読み直す。それより短くしないのは、途中で止めて続きから読むとき、
// 読み終えたプロジェクトまで読み直さないため。
const LIST_MAX_AGE_MS = 24 * 3600 * 1000

export const ScanState = Schema.Struct({
  complete: Schema.Boolean,
  nextSkip: Schema.Number,
  total: Schema.Number,
  candidates: Schema.Array(ListedPage),
  // 前の版のキャッシュには無い。無いときに 0 とみなさないのは、上限より多く読んでいた途中のキャッシュから、
  // さらに上限の回数だけ読んでしまうため。
  reads: Schema.optional(Schema.Number),
  // 一覧の先頭から、その年より前に更新された最初のページの手前までの数。ピン留めのページも入る。
  // 全ページが上限より多いプロジェクトでだけ数える。
  yearPages: Schema.optional(Schema.Number),
})
export type ScanState = typeof ScanState.Type

export const readsOf = (state: ScanState): number => state.reads ?? Math.ceil(state.nextSkip / PAGE_LIST_LIMIT)

export const isCandidate =
  (meId: string, cutoff: number) =>
  (page: ListedPage): boolean =>
    page.updated >= cutoff && (page.creatorId === meId || page.editorIds.includes(meId))

export const mergeById = (known: readonly ListedPage[], found: readonly ListedPage[]): ListedPage[] => [
  ...new Map([...known, ...found].map((page) => [page.id, page])).values(),
]

// ピン留めしたページは、更新の古さと関係なく一覧の先頭に来る。終わりを決めるのに使うと、
// 古いピン留めのページを見ただけで読むのをやめてしまう。
export const isScanComplete = (chunk: PageListChunk, nextSkip: number, cutoff: number): boolean => {
  const oldestUnpinned = chunk.pages.filter((page) => page.pin === 0).at(-1)
  return (
    chunk.pages.length < PAGE_LIST_LIMIT ||
    nextSkip >= chunk.count ||
    (oldestUnpinned !== undefined && oldestUnpinned.updated < cutoff)
  )
}

export interface ScanRequest {
  readonly origin: string
  readonly pat: Redacted.Redacted<string>
  readonly project: string
  // 進み具合の表示で、どのプロジェクトの行かを示す番号。
  readonly index: number
  readonly cacheKey: readonly string[]
  readonly meId: string
  // 選んだ年の 1 月 1 日 0 時。一覧はここまで読む。
  readonly cutoff: number
  // その年から今日までに更新されたページの数の上限。PAGE_LIST_LIMIT の倍数。
  readonly listPages: number
  readonly refresh: boolean
}

// 書いたページの候補と、プロジェクトの全ページの数 (一覧の答えの count)。
export interface Scanned {
  readonly candidates: readonly ListedPage[]
  readonly total: number
  // その年から今日までに更新されたページが上限より多く、一覧を読み進めずに飛ばしたときの、数えたページ数。
  readonly skippedYearPages: number | null
}

const EMPTY_SCAN: ScanState = { complete: false, nextSkip: 0, total: 0, candidates: [], reads: 0 }

type ScanNeeds = HttpClient | Cache | Progress

const save = (request: ScanRequest, state: ScanState): Effect.Effect<void, CacheWriteError, Cache> =>
  Effect.flatMap(Cache, (cache) => cache.write(request.cacheKey, ScanState, state))

const readChunk = (request: ScanRequest, state: ScanState): Effect.Effect<ScanState, FetchError | CacheWriteError, ScanNeeds> =>
  Effect.gen(function* () {
    const chunk = yield* fetchPageListChunk({
      origin: request.origin,
      pat: request.pat,
      project: request.project,
      skip: state.nextSkip,
    })
    const nextSkip = state.nextSkip + chunk.pages.length
    const next: ScanState = {
      ...state,
      complete: isScanComplete(chunk, nextSkip, request.cutoff),
      nextSkip,
      total: chunk.count,
      candidates: mergeById(state.candidates, chunk.pages.filter(isCandidate(request.meId, request.cutoff))),
      reads: readsOf(state) + 1,
    }
    yield* save(request, next)
    yield* emit(CollectEvent.ListRead({ index: request.index, listed: Math.min(nextSkip, chunk.count), total: chunk.count }))
    return next
  })

// 上限の回数まで読んだら、境目に届いていなくても、そこで読み終える。その年のページが上限以下だと分かってから
// 読むので、届かないのは、読んでいるあいだに更新されたページの分だけ。読み終えた印 (complete) にしないのは、
// 上限を上げて動かしたときに続きを読むため。
const readOn = (request: ScanRequest, state: ScanState): Effect.Effect<ScanState, FetchError | CacheWriteError, ScanNeeds> =>
  state.complete || readsOf(state) >= request.listPages / PAGE_LIST_LIMIT
    ? Effect.succeed(state)
    : Effect.flatMap(readChunk(request, state), (next) => readOn(request, next))

// ピン留めのページは、更新の古さと関係なく一覧の先頭に来るので、その年のページの側に数える。
const isBeforeBoundary =
  (cutoff: number) =>
  (page: ListedPage): boolean =>
    page.pin !== 0 || page.updated >= cutoff

// lo より前はその年の側、hi から先は一覧の外と分かっている。そのあいだで、その年より前に更新された最初の
// ページを探し、その位置を返す。1 ページずつ読むのは、深い skip で 1,000 ページずつ読むより、サーバーに軽いため。
export const countYearPages = (
  request: ScanRequest,
  lo: number,
  hi: number,
): Effect.Effect<number, FetchError, HttpClient> =>
  lo >= hi
    ? Effect.succeed(lo)
    : Effect.gen(function* () {
        const middle = Math.floor((lo + hi) / 2)
        const page = yield* fetchListedPageAt({
          origin: request.origin,
          pat: request.pat,
          project: request.project,
          skip: middle,
        })
        // 数えているあいだにページが消えて一覧が短くなったら、無いところを一覧の終わりとみなす。
        return yield* Option.exists(page, isBeforeBoundary(request.cutoff))
          ? countYearPages(request, middle + 1, hi)
          : countYearPages(request, lo, middle)
      })

// 全ページが上限以下なら数えない。どこまで読んでも上限を超えないので、小さいプロジェクトに要求を足さない。
const withYearPages = (request: ScanRequest, state: ScanState): Effect.Effect<ScanState, FetchError | CacheWriteError, ScanNeeds> =>
  state.complete || state.total <= request.listPages || state.yearPages !== undefined
    ? Effect.succeed(state)
    : Effect.gen(function* () {
        yield* emit(CollectEvent.ListCounting({ index: request.index }))
        // 読んだところまでは、終わっていないので、その年の側にある。
        const next: ScanState = { ...state, yearPages: yield* countYearPages(request, state.nextSkip, state.total) }
        yield* save(request, next)
        return next
      })

// キャッシュに途中までの一覧があれば、その続きから読む。全ページの数は、最初の一覧の答えで分かる。
// 上限を超えたプロジェクトを途中まで読まずに飛ばすのは、一部だけを数えた振り返りにしないため。
export const scanProject = (request: ScanRequest): Effect.Effect<Scanned, FetchError | CacheWriteError, ScanNeeds> =>
  Effect.gen(function* () {
    const cache = yield* Cache
    const saved = request.refresh ? Option.none() : yield* cache.read(request.cacheKey, ScanState, LIST_MAX_AGE_MS)
    const start = Option.getOrElse(saved, () => EMPTY_SCAN)
    const first = readsOf(start) === 0 ? yield* readChunk(request, start) : start
    const counted = yield* withYearPages(request, first)
    if (!counted.complete && counted.yearPages !== undefined && counted.yearPages > request.listPages) {
      yield* emit(CollectEvent.ListSkipped({ index: request.index, yearPages: counted.yearPages, limit: request.listPages }))
      return { candidates: [], total: counted.total, skippedYearPages: counted.yearPages }
    }
    const state = yield* readOn(request, counted)
    return { candidates: state.candidates, total: state.total, skippedYearPages: null }
  })

export const toSourcePage = (project: string, detail: PageDetail, listed: ListedPage): SourcePage => ({
  project,
  id: detail.id,
  title: detail.title,
  created: detail.created,
  updated: detail.updated,
  views: detail.views,
  linkedFromCount: detail.linked,
  creatorId: detail.user?.id ?? listed.creatorId,
  lines: detail.lines.map((line) => ({ id: line.id, text: line.text, updated: line.updated, userId: line.userId })),
})
