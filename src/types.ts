/**
 * CLI (集めて数える側) とページ (数字を見せる側) が共有する形。
 * ページは、CLI が `data.js` に書いた `window.__WRAPPED__` から {@link WrappedData} を読む。
 */

/** Cosense の API が返す、ページの 1 行。 */
export interface SourceLine {
  readonly id: string
  readonly text: string
  /** 最後に書き換えた日時 (Unix 秒)。 */
  readonly updated: number
  /** 最後に書き換えた人。 */
  readonly userId: string
}

/** 全文を読んだページ。数えるのに要る項目だけを持つ。 */
export interface SourcePage {
  readonly project: string
  readonly id: string
  readonly title: string
  /** Unix 秒。 */
  readonly created: number
  /** Unix 秒。 */
  readonly updated: number
  /** 全員の閲覧数 (ページができてから)。人ごとの数は Cosense に無い。 */
  readonly views: number
  /** 今このページにリンクしているページの数。 */
  readonly linked: number
  /** ページを作った人。 */
  readonly creatorId: string
  readonly lines: readonly SourceLine[]
}

/** 数えるもとになるもの。集めたもの、またはデモの作り物。 */
export interface WrappedInput {
  readonly year: number
  /** 行を月・日・時刻に振り分けるタイムゾーン (IANA の名前)。 */
  readonly timeZone: string
  readonly origin: string
  readonly me: { readonly id: string; readonly name: string; readonly displayName: string }
  readonly projects: readonly string[]
  readonly pages: readonly SourcePage[]
  /**
   * 一部のページについて、その年に書き換えられたページのうち何ページがリンクしているか。
   * キーは {@link pageKey}。無いページは `linked` だけで並べる。
   */
  readonly incomingThisYear: Readonly<Record<string, number>>
  /** 各プロジェクトの自分のユーザーページ (タイトルがユーザー名) の本文。 */
  readonly userPages: readonly { readonly project: string; readonly text: string }[]
  /** ほかの人の表示名。キーはユーザー id。無い人は "someone" と出す。 */
  readonly userNames: Readonly<Record<string, string>>
}

export const pageKey = (project: string, pageId: string): string => `${project}/${pageId}`

/** スライドに出すページ。 */
export interface PageRef {
  readonly project: string
  readonly title: string
  readonly url: string
}

export interface Ranked<T> {
  readonly item: T
  readonly count: number
}

export interface Topic {
  /** 書かれたままのリンク先かタグ。 */
  readonly name: string
  readonly kind: "link" | "hashtag"
  readonly count: number
}

export interface WrittenLine {
  /** `@cosense-toolbox/parser` の `toHtml` で描いた行。`.page` に包まれている。 */
  readonly html: string
  readonly chars: number
  /** Unix 秒。 */
  readonly at: number
  readonly page: PageRef
}

export interface ScriptRef extends PageRef {
  /** コードブロックのファイル名。`script.js` や `style.css` など。 */
  readonly fileName: string
  readonly kind: "script" | "css"
  /** ブロックのうち、その年に自分が書いた行の数。 */
  readonly lines: number
}

/** ページが見せるものすべて。`buildWrapped` が {@link WrappedInput} から作る。 */
export interface WrappedData {
  readonly version: 1
  readonly year: number
  readonly timeZone: string
  readonly generatedAt: string
  readonly demo: boolean
  readonly user: { readonly name: string; readonly displayName: string }
  readonly totals: {
    /** その年に自分が最後に書いた行の文字数。 */
    readonly chars: number
    readonly lines: number
    /** そうした行が 1 行でもあるページの数。 */
    readonly pages: number
    /** その年に作ったページの数。 */
    readonly pagesCreated: number
    /** そうした行が 1 行でもあるプロジェクトの数。 */
    readonly projects: number
    /** 入っているプロジェクトの数。 */
    readonly projectsJoined: number
    /** そうした行を書いた日の数。 */
    readonly activeDays: number
    /** 同じページにその年に書いた、ほかの人の数。 */
    readonly coauthors: number
  }
  /** 月ごとの文字数。1 月から。 */
  readonly byMonth: readonly number[]
  /** 曜日ごとの文字数。日曜から。 */
  readonly byWeekday: readonly number[]
  /** 時刻ごとの文字数。0 時から 23 時。 */
  readonly byHour: readonly number[]
  /** 日ごとの文字数。0 番目が 1 月 1 日。 */
  readonly byDay: readonly number[]
  readonly topDay: { readonly date: string; readonly chars: number } | null
  readonly longestStreak: { readonly days: number; readonly start: string; readonly end: string } | null
  /** 書いた文字の多いページ。 */
  readonly topPages: readonly Ranked<PageRef>[]
  /** その年に作ったページ。新しい順。 */
  readonly newPages: readonly PageRef[]
  readonly topics: readonly Topic[]
  /** その年に書き換えられたページから、多くリンクされた自分のページ。 */
  readonly mostLinked: readonly (Ranked<PageRef> & { readonly linkedTotal: number })[]
  /** その年に書いた自分のページのうち、全員の閲覧数 (ページができてから) が多いもの。 */
  readonly mostViewed: readonly Ranked<PageRef>[]
  readonly discussions: {
    /** ほかの人が作ったページで、その年に自分が行を書いたもの。 */
    readonly count: number
    readonly pages: readonly (Ranked<PageRef> & { readonly people: number })[]
    /** それらのページのリンクとタグ。 */
    readonly topics: readonly Topic[]
  }
  readonly userScripts: {
    /** その年に自分が書いたコードブロック (`script.js`、`style.css`、ほかの `.js` / `.css`)。 */
    readonly made: readonly ScriptRef[]
    /** 自分のユーザーページの `script.js` / `style.css` が読み込んでいるページ。 */
    readonly used: readonly PageRef[]
  }
  readonly projects: readonly (Ranked<string> & { readonly pages: number })[]
  readonly coauthors: readonly Ranked<string>[]
  /** その年に自分が書いた行での、記法ごとの数。 */
  readonly notation: {
    readonly links: number
    readonly hashtags: number
    readonly projectLinks: number
    readonly externalLinks: number
    readonly icons: number
    readonly images: number
    readonly bold: number
    readonly inlineCode: number
    readonly formulas: number
    readonly codeLines: number
    readonly tableLines: number
    readonly quotes: number
    /** 字下げの深さごとの行数。0 番目は字下げなし。 */
    readonly indents: readonly number[]
  }
  readonly longestLine: WrittenLine | null
  readonly firstLine: WrittenLine | null
  readonly lastLine: WrittenLine | null
}

declare global {
  interface Window {
    __WRAPPED__?: WrappedData
  }
}
