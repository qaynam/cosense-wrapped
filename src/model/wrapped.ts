// ページ (site/) はこのファイルの型だけを読む。effect や parser を画面の束に入れないため、
// ここには値を置かない。

export type UnixSeconds = number
export type IsoDate = `${number}-${number}-${number}`

export interface PageRef {
  readonly project: string
  readonly title: string
  readonly url: string
}

// ページの冒頭の 1 行。リンクにマウスを載せたときの Cosense の見本のように、字下げごと見せる。
export interface PreviewLine {
  readonly text: string
  readonly indent: number
}

// 一番リンクされたページにリンクしているページ。つながりの図の枝に名前を出し、指やマウスを置くと冒頭の行を出す。
export interface LinkingPage extends PageRef {
  readonly preview: readonly PreviewLine[]
}

export interface Ranked<T> {
  readonly item: T
  readonly count: number
}

export interface Topic {
  readonly name: string
  readonly kind: "link" | "hashtag"
  readonly count: number
}

export interface WrittenLine {
  readonly html: string
  readonly chars: number
  readonly at: UnixSeconds
  readonly page: PageRef
}

export interface ScriptRef extends PageRef {
  readonly fileName: string
  readonly kind: "script" | "css"
  readonly linesWritten: number
}

export interface Streak {
  readonly days: number
  readonly start: IsoDate
  readonly end: IsoDate
}

// 月や曜日ごとの数。棒に指やマウスを置いたときに出す。activeDays は書いた日の数、pagesCreated はそのあいだに作ったページの数。
export interface PeriodStats {
  readonly chars: number
  readonly lines: number
  readonly pages: number
  readonly pagesCreated: number
  readonly activeDays: number
}

// 議論のページで、ほかの人の行のすぐ下にあなたが書いた行 (返信) を、前後の行ごと抜き出した 1 行。
// text は Cosense の記法のままの文で、字下げと、書いた人の印に付けたアイコン ([name.icon]) を外してある。
export interface ExchangeLine {
  readonly text: string
  readonly indent: number
  readonly mine: boolean
  readonly author: string
  // 書いた人のアイコン (data: の URL)。読めなかったときは null で、頭文字の丸で出す。
  readonly icon: string | null
  // この行の前に、出していない行がある。
  readonly gap: boolean
}

// 一番多くのページを一緒に書いた人。pages と lines は、その年に 2 人とも書いたページと、そこに 2 人が書いた行の数。
// page は、そのうち 2 人の行が一番多いページで、lines はそのページの 2 人の行の数。
export interface Partner {
  readonly name: string
  readonly icon: string | null
  readonly pages: number
  readonly lines: number
  readonly page: (PageRef & { readonly lines: number; readonly preview: readonly PreviewLine[] }) | null
}

export interface NotationCounts {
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
  readonly linesByIndent: readonly number[]
}

// その年から今日までに更新されたページが上限 (limit) より多く、一覧を読まずに飛ばしたプロジェクトと、
// 数えたページの数。
export interface ListSkipped {
  readonly limit: number
  readonly projects: readonly { readonly name: string; readonly yearPages: number }[]
}

export interface WrappedData {
  readonly version: 1
  readonly year: number
  readonly timeZone: string
  readonly generatedAt: string
  readonly demo: boolean
  readonly user: {
    readonly name: string
    readonly displayName: string
    // URL ではなく data: にしている。別のオリジンの画像を canvas に描くと、カードを PNG に書き出せなくなる。
    readonly photoDataUrl: string | null
  }
  readonly totals: {
    readonly chars: number
    readonly lines: number
    readonly pages: number
    readonly pagesCreated: number
    readonly projects: number
    readonly projectsJoined: number
    readonly activeDays: number
    readonly coauthors: number
  }
  readonly charsByMonth: readonly number[]
  readonly charsByWeekday: readonly number[]
  readonly charsByHour: readonly number[]
  readonly charsByDayOfYear: readonly number[]
  readonly byMonth: readonly PeriodStats[]
  readonly byWeekday: readonly PeriodStats[]
  // 暦のマスに指を置いたときに出す。その日にたくさん書いたページから 3 つまで。
  readonly pagesByDayOfYear: readonly (readonly PageRef[])[]
  // 時計の棒に指やマウスを置いたときに出す。その時間帯にたくさん書いたページから 3 つまで。
  readonly pagesByHour: readonly (readonly PageRef[])[]
  // 書いた文字の画面の背景に流す。字下げを外した行の書き出しを、1年の中から均等に選んでいる。
  readonly lineSnippets: readonly string[]
  readonly topDay: { readonly date: IsoDate; readonly chars: number } | null
  readonly longestStreak: Streak | null
  readonly topPages: readonly Ranked<PageRef>[]
  readonly newPages: readonly PageRef[]
  readonly topics: readonly Topic[]
  // 「その年に一番リンクされた」の代わり。リンクを張った日時は Cosense に残らないので、
  // その年に書き換えられたページからのリンクを数えている。
  // linkedFrom は、その年に書き換えられたリンク元のページ。数えられなかったときは空。
  readonly mostLinked: readonly (Ranked<PageRef> & {
    readonly linkedFromCount: number
    readonly linkedFrom: readonly LinkingPage[]
  })[]
  // 「自分が一番見た」の代わり。自分が見た回数は Cosense に残らないので、全員の閲覧数で並べている。
  readonly mostViewed: readonly (Ranked<PageRef> & { readonly preview: readonly PreviewLine[] })[]
  readonly discussions: {
    readonly count: number
    // 先頭は、返信の一番多いページ。残りは、加わった人の多い順。
    readonly pages: readonly (Ranked<PageRef> & { readonly people: number })[]
    // 先頭のページのやり取り。返信が無ければ空。
    readonly exchange: readonly ExchangeLine[]
    readonly topics: readonly Topic[]
  }
  readonly userScripts: {
    readonly made: readonly ScriptRef[]
    // いま有効かは分からない。ユーザーページの script.js が読み込んでいるかを見ているだけ。
    readonly used: readonly PageRef[]
  }
  // count はその年に書いた文字、pages はその年に書いたページ、pagesCreated はその年に作ったページ。
  // projectPages と members はプロジェクトのいまの大きさで、その年の数ではない。読めなかったときは null。
  readonly projects: readonly (Ranked<string> & {
    readonly pages: number
    readonly pagesCreated: number
    readonly projectPages: number | null
    readonly members: number | null
  })[]
  // icon はその人のユーザーページのアイコン (data: の URL)。読めなかったときは null で、頭文字の丸で出す。
  readonly coauthors: readonly (Ranked<string> & { readonly icon: string | null })[]
  readonly partner: Partner | null
  readonly notation: NotationCounts
  readonly longestLine: WrittenLine | null
  readonly firstLine: WrittenLine | null
  readonly lastLine: WrittenLine | null
  // 一覧を読まずに飛ばしたプロジェクト。計算方法のページにだけ出し、振り返りの画面には出さない。
  readonly listSkipped: ListSkipped | null
}
