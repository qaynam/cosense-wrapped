const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }

/** HTML に埋める前に、利用者のページから来た文字列を必ず通す。 */
export const esc = (value: string | number): string => String(value).replace(/[&<>"']/g, (char) => ESCAPES[char]!)

export const num = (value: number): string => Math.round(value).toLocaleString("ja-JP")

const WEEKDAY_NAMES = ["日", "月", "火", "水", "木", "金", "土"]

export const weekdayName = (index: number): string => WEEKDAY_NAMES[index] ?? ""

/** `2026-03-14` を `3月14日(土)` にする。 */
export const dayLabel = (isoDate: string): string => {
  const [year, month, day] = isoDate.split("-").map(Number) as [number, number, number]
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return `${month}月${day}日(${weekdayName(weekday)})`
}

/** Unix 秒を、そのタイムゾーンの `3月14日 22:05` にする。 */
export const momentLabel = (unixSeconds: number, timeZone: string): string =>
  new Intl.DateTimeFormat("ja-JP", {
    timeZone,
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(unixSeconds * 1000))

export const partOfDay = (hour: number): string => {
  if (hour < 5) return "深夜"
  if (hour < 10) return "朝"
  if (hour < 16) return "昼"
  if (hour < 19) return "夕方"
  return "夜"
}

/** 一番大きい値の位置。すべて 0 なら -1。 */
export const argmax = (values: readonly number[]): number =>
  values.reduce((best, value, index) => (value > (values[best] ?? 0) ? index : best), values.some((v) => v > 0) ? 0 : -1)

/** 文字数を、手で書いた量にたとえる。 */
export const charsLikened = (chars: number): string => {
  if (chars >= 100_000) return `文庫本 ${(chars / 100_000).toFixed(1)} 冊ぶん`
  return `原稿用紙 ${num(Math.max(1, Math.round(chars / 400)))} 枚ぶん`
}
