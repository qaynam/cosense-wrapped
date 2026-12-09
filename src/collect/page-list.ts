import { HttpClient } from "@cosense-toolbox/api/effect"
import { Effect, Option, Redacted, Schema } from "effect"

import { type FetchError, fromStatus, NetworkError, ParseError } from "./errors.js"

export const ListedPage = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  created: Schema.Number,
  updated: Schema.Number,
  views: Schema.Number,
  linked: Schema.Number,
  pin: Schema.Number,
  creatorId: Schema.String,
  editorIds: Schema.Array(Schema.String),
})
export type ListedPage = typeof ListedPage.Type

const RawUser = Schema.Struct({ id: Schema.String })

const RawListedPage = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  created: Schema.Number,
  updated: Schema.Number,
  views: Schema.optionalWith(Schema.Number, { default: () => 0 }),
  linked: Schema.optionalWith(Schema.Number, { default: () => 0 }),
  pin: Schema.optionalWith(Schema.Number, { default: () => 0 }),
  user: Schema.optional(Schema.NullOr(RawUser)),
  users: Schema.optionalWith(Schema.Array(RawUser), { default: () => [] }),
})

const RawPageList = Schema.Struct({ count: Schema.Number, pages: Schema.Array(RawListedPage) })

export const PAGE_LIST_LIMIT = 1000

export interface PageListChunk {
  readonly count: number
  readonly pages: readonly ListedPage[]
}

export interface PageListRequest {
  readonly origin: string
  readonly pat: Redacted.Redacted<string>
  readonly project: string
  readonly skip: number
}

// toolbox の listPages を使わないのは、beta.10 の PageSummary が応答の users (そのページを書いた人) を
// 落とすため。users が無いと、10 万ページ級のプロジェクトで自分のページを探すのに、その年に更新された
// 全ページの本文を読むことになる。toolbox が users を返すようになったら、listPages に置き換える。
const fetchPageList = (request: PageListRequest, limit: number): Effect.Effect<PageListChunk, FetchError, HttpClient> =>
  Effect.gen(function* () {
    const http = yield* HttpClient
    const url = `${request.origin}/api/pages/${encodeURIComponent(request.project)}?sort=updated&limit=${limit}&skip=${request.skip}`
    const response = yield* http
      .fetch(url, { headers: { "x-personal-access-token": Redacted.value(request.pat) }, redirect: "manual" })
      .pipe(Effect.mapError((error) => new NetworkError({ cause: error.cause })))
    if (!response.ok) {
      yield* Effect.promise(() => response.body?.cancel().catch(() => undefined) ?? Promise.resolve())
      return yield* Effect.fail(fromStatus(response.status))
    }
    const body = yield* Effect.tryPromise({
      try: () => response.json() as Promise<unknown>,
      catch: (cause) => new ParseError({ what: "ページ一覧", cause }),
    })
    const list = yield* Schema.decodeUnknown(RawPageList)(body).pipe(
      Effect.mapError((cause) => new ParseError({ what: "ページ一覧", cause })),
    )
    return {
      count: list.count,
      pages: list.pages.map((page) => ({
        id: page.id,
        title: page.title,
        created: page.created,
        updated: page.updated,
        views: page.views,
        linked: page.linked,
        pin: page.pin,
        creatorId: page.user?.id ?? "",
        editorIds: page.users.map((user) => user.id).filter((id) => id !== ""),
      })),
    }
  })

export const fetchPageListChunk = (request: PageListRequest): Effect.Effect<PageListChunk, FetchError, HttpClient> =>
  fetchPageList(request, PAGE_LIST_LIMIT)

// 一覧の skip 番目のページ。一覧がそれより短ければ無い。
export const fetchListedPageAt = (request: PageListRequest): Effect.Effect<Option.Option<ListedPage>, FetchError, HttpClient> =>
  Effect.map(fetchPageList(request, 1), (chunk) => Option.fromNullable(chunk.pages[0]))
