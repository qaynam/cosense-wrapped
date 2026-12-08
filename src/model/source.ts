import { Schema } from "effect"

export const UnixSeconds = Schema.Number
export type UnixSeconds = typeof UnixSeconds.Type

export const SourceLine = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  updated: UnixSeconds,
  // 最初に書いた人ではない。Cosense は行ごとに、最後に書き換えた人しか持たない。
  userId: Schema.String,
})
export type SourceLine = typeof SourceLine.Type

export const SourcePage = Schema.Struct({
  project: Schema.String,
  id: Schema.String,
  title: Schema.String,
  created: UnixSeconds,
  updated: UnixSeconds,
  // 人ごとの数ではない。Cosense には、ページができてからの全員の閲覧数しか無い。
  views: Schema.Number,
  linkedFromCount: Schema.propertySignature(Schema.Number).pipe(Schema.fromKey("linked")),
  creatorId: Schema.String,
  lines: Schema.Array(SourceLine),
})
export type SourcePage = typeof SourcePage.Type

export interface Me {
  readonly id: string
  readonly name: string
  readonly displayName: string
  readonly photoDataUrl: string | null
}

export interface UserPageText {
  readonly project: string
  readonly text: string
}

export type PageKey = `${string}/${string}`

export const pageKey = (project: string, pageId: string): PageKey => `${project}/${pageId}`

export interface WrappedInput {
  readonly year: number
  readonly timeZone: string
  readonly origin: string
  readonly me: Me
  readonly projects: readonly string[]
  readonly pages: readonly SourcePage[]
  // 全ページは聞かない。1 ページに 1 回の要求が要るので、聞いた数ページだけが入り、
  // 残りは linkedFromCount だけで並べる。
  readonly linksFromThisYear: Readonly<Record<PageKey, number>>
  readonly userPages: readonly UserPageText[]
  readonly displayNames: Readonly<Record<string, string>>
}
