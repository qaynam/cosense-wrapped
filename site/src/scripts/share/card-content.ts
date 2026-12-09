import type { WrappedData } from "../../../../src/model/wrapped"

export type CardFormat = "landscape" | "portrait"

export const CARD_SIZES: Record<CardFormat, { readonly width: number; readonly height: number }> = {
  landscape: { width: 1200, height: 675 },
  portrait: { width: 1080, height: 1920 },
}

// 画像の形は、見ている画面の形に合わせる。横長の画面 (パソコン) なら横の画像、縦長の画面 (スマホ) ならストーリー向けの縦の画像。
export const formatFor = (width: number, height: number): CardFormat => (width >= height ? "landscape" : "portrait")

export interface CardOptions {
  readonly format: CardFormat
  readonly includeName: boolean
  readonly includeTitles: boolean
}

// 既定で名前を入れないのは、プロジェクトの多くが非公開で、ページ名や話題名から中身が知られてしまうため。
export const DEFAULT_CARD_OPTIONS: CardOptions = { format: "landscape", includeName: false, includeTitles: false }

export interface CardStat {
  readonly label: string
  readonly value: string
  readonly unit: string
}

export interface CardContent {
  readonly year: number
  readonly stats: readonly CardStat[]
  readonly person: { readonly displayName: string; readonly initial: string } | null
  readonly titles: readonly { readonly label: string; readonly value: string }[]
  readonly hashtag: string
}

export const HASHTAG = "#cosensewrapped"

export const CARD_CAPTION = "1年分の Cosense 振り返り"

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"]

const count = (value: number): string => Math.round(value).toLocaleString("ja-JP")

const peak = (values: readonly number[]): number =>
  values.reduce((best, value, index) => (value > (best < 0 ? 0 : values[best]!) ? index : best), -1)

export const cardContent = (d: WrappedData, options: CardOptions): CardContent => {
  const month = peak(d.charsByMonth)
  const weekday = peak(d.charsByWeekday)
  const hour = peak(d.charsByHour)
  const topic = d.topics[0]
  const linked = d.mostLinked[0]
  const project = d.projects[0]
  return {
    year: d.year,
    stats: [
      { label: "書いた日数", value: count(d.totals.activeDays), unit: "日" },
      { label: "連続で書いた日数", value: count(d.longestStreak?.days ?? 0), unit: "日" },
      { label: "書き残した行数", value: count(d.totals.lines), unit: "行" },
      { label: "書き残した文字数", value: count(d.totals.chars), unit: "文字" },
      // 書き込んだページの数 (totals.pages) ではない。「作った」と書く以上、その年に新しく作ったページだけを数える。
      { label: "作ったページ数", value: count(d.totals.pagesCreated), unit: "ページ" },
      { label: "一番書き込んだ月", value: month < 0 ? "-" : String(month + 1), unit: "月" },
      { label: "書き込みが多い曜日", value: weekday < 0 ? "-" : WEEKDAYS[weekday]!, unit: "曜" },
      { label: "よく書く時間帯", value: hour < 0 ? "-" : String(hour), unit: "時台" },
    ],
    person: options.includeName
      ? { displayName: d.user.displayName, initial: [...d.user.name.trim()][0]?.toUpperCase() ?? "?" }
      : null,
    titles: options.includeTitles
      ? [
          ...(topic ? [{ label: "よく書いた話題", value: topic.kind === "hashtag" ? `#${topic.name}` : topic.name }] : []),
          ...(linked ? [{ label: "つながりの中心", value: linked.item.title }] : []),
          ...(project ? [{ label: "一番多く書き込んだプロジェクト", value: `/${project.item}` }] : []),
        ]
      : [],
    hashtag: HASHTAG,
  }
}

// 投稿の文にも数字だけを入れる。画像の切り替えに合わせて名前を入れると、画像を外しても文に名前が残るため。
export const shareText = (d: WrappedData): string => {
  const days = d.longestStreak !== null && d.longestStreak.days > 1
    ? `${count(d.totals.activeDays)}日書いて、最長 ${count(d.longestStreak.days)}日連続`
    : `${count(d.totals.activeDays)}日書いた`
  return `${d.year}年の Cosense は ${days}。${count(d.totals.lines)}行・${count(d.totals.chars)}文字。 ${HASHTAG}`
}

export const xIntentUrl = (text: string): string => `https://x.com/intent/post?text=${encodeURIComponent(text)}`

export const cardFileName = (year: number, format: CardFormat): string =>
  `cosense-wrapped-${year}${format === "portrait" ? "-story" : ""}.png`
