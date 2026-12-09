import { Schema } from "effect"

import type { ListSkipped } from "./wrapped.js"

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

// Cosense の関連ページの答えに入っている、リンク元のページの名前と冒頭の数行。
export interface LinkingSource {
  readonly title: string
  readonly descriptions: readonly string[]
}

export interface IncomingLinks {
  readonly count: number
  // count のうち、図に名前を出す分だけ。
  readonly from: readonly LinkingSource[]
}

// プロジェクトのいまの大きさ。ページ数はページ一覧の答えの総数、人数は参加しているプロジェクトの一覧に出ている数。
// 読めなかったプロジェクトは null にする。0 にすると、空のプロジェクトと見分けられない。
export interface ProjectSize {
  readonly pages: number | null
  readonly members: number | null
}

// name はユーザーページのタイトルで、アイコン ([name.icon] と同じ画像) を読むのに使う。displayName は画面に出す名前。
export interface Person {
  readonly name: string
  readonly displayName: string
}

// アイコンの記法 [name.icon] が指すページ。プロジェクトと、小文字にして空白を _ にしたタイトルでつなぐ。
export type IconKey = `${string}/${string}`

export interface WrappedInput {
  readonly year: number
  readonly timeZone: string
  readonly origin: string
  readonly me: Me
  readonly projects: readonly string[]
  readonly pages: readonly SourcePage[]
  // 全ページは聞かない。1 ページに 1 回の要求が要るので、聞いた数ページだけが入り、
  // 残りは linkedFromCount だけで並べる。
  readonly linksFromThisYear: Readonly<Record<PageKey, IncomingLinks>>
  readonly userPages: readonly UserPageText[]
  // 一緒に書いた人。キーはユーザーの id。
  readonly people: Readonly<Record<string, Person>>
  // 引用する一行に出てくるアイコンと、一緒に書いた人・議論のやり取りに出る人のアイコンの画像 (data: の URL)。
  // 取れなかったアイコンは入らず、一行では名前の文字、人の丸では頭文字で出す。
  readonly iconImages: Readonly<Record<IconKey, string>>
  readonly projectSizes: Readonly<Record<string, ProjectSize>>
  // 飛ばしたプロジェクトが無ければ null。
  readonly listSkipped: ListSkipped | null
}
