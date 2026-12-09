import type { HttpClient, PageDetail } from "@cosense-toolbox/api/effect"
import { Effect, Option, type Redacted, Schema } from "effect"

import type { SourcePage } from "../model/source.js"
import { Cache } from "./cache.js"
import type { CacheWriteError, FetchError } from "./errors.js"
import { fetchPageListChunk, ListedPage, PAGE_LIST_LIMIT, type PageListChunk } from "./page-list.js"
import { CollectEvent, emit, type Progress } from "./progress.js"

// 1 つのプロジェクトで、ページ一覧を新しい順に読む既定の上限 (ページ数)。
export const DEFAULT_LIST_PAGES = 30 * PAGE_LIST_LIMIT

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
})
export type ScanState = typeof ScanState.Type

export const readsOf = (state: ScanState): number => state.reads ?? Math.ceil(state.nextSkip / PAGE_LIST_LIMIT)

// 上限で止めたかを、別の印にして覚えない。上限は動かすたびに変えられるので、止めたかは、
// 読んだ回数をそのときの上限と比べて決める。印にすると、上限を上げて動かしても続きを読まなくなる。
export type ScanStatus = "complete" | "capped" | "partial"

export const scanStatus = (state: ScanState, maxReads: number): ScanStatus =>
  state.complete ? "complete" : readsOf(state) >= maxReads ? "capped" : "partial"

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
  readonly cutoff: number
  readonly maxReads: number
  readonly refresh: boolean
}

// 書いたページの候補と、プロジェクトの全ページの数 (一覧の答えの count)。
export interface Scanned {
  readonly candidates: readonly ListedPage[]
  readonly total: number
  readonly capped: boolean
}

const EMPTY_SCAN: ScanState = { complete: false, nextSkip: 0, total: 0, candidates: [], reads: 0 }

type ScanNeeds = HttpClient | Cache | Progress

const readOn = (request: ScanRequest, state: ScanState): Effect.Effect<ScanState, FetchError | CacheWriteError, ScanNeeds> =>
  scanStatus(state, request.maxReads) !== "partial"
    ? Effect.succeed(state)
    : Effect.gen(function* () {
        const chunk = yield* fetchPageListChunk({
          origin: request.origin,
          pat: request.pat,
          project: request.project,
          skip: state.nextSkip,
        })
        const nextSkip = state.nextSkip + chunk.pages.length
        const next: ScanState = {
          complete: isScanComplete(chunk, nextSkip, request.cutoff),
          nextSkip,
          total: chunk.count,
          candidates: mergeById(state.candidates, chunk.pages.filter(isCandidate(request.meId, request.cutoff))),
          reads: readsOf(state) + 1,
        }
        yield* Effect.flatMap(Cache, (cache) => cache.write(request.cacheKey, ScanState, next))
        yield* emit(CollectEvent.ListRead({ index: request.index, listed: Math.min(nextSkip, chunk.count), total: chunk.count }))
        return yield* readOn(request, next)
      })

// キャッシュに途中までの一覧があれば、その続きから読む。
export const scanProject = (request: ScanRequest): Effect.Effect<Scanned, FetchError | CacheWriteError, ScanNeeds> =>
  Effect.gen(function* () {
    const cache = yield* Cache
    const saved = request.refresh ? Option.none() : yield* cache.read(request.cacheKey, ScanState, LIST_MAX_AGE_MS)
    const state = yield* readOn(request, Option.getOrElse(saved, () => EMPTY_SCAN))
    const capped = scanStatus(state, request.maxReads) === "capped"
    if (capped) yield* emit(CollectEvent.ListCapped({ index: request.index, listed: state.nextSkip }))
    return { candidates: state.candidates, total: state.total, capped }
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
