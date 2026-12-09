const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }

export const esc = (value: string | number): string => String(value).replace(/[&<>"']/g, (char) => ESCAPES[char]!)

export const num = (value: number): string => Math.round(value).toLocaleString("ja-JP")

const WEEKDAY_NAMES = ["日", "月", "火", "水", "木", "金", "土"]

export const weekdayName = (index: number): string => WEEKDAY_NAMES[index] ?? ""

export const dayLabel = (isoDate: string): string => {
  const [year, month, day] = isoDate.split("-").map(Number) as [number, number, number]
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return `${month}月${day}日(${weekdayName(weekday)})`
}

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
  if (hour < 11) return "朝"
  if (hour < 16) return "昼"
  if (hour < 19) return "夕方"
  return "夜"
}

export const argmax = (values: readonly number[]): number =>
  values.reduce((best, value, index) => (value > (values[best] ?? 0) ? index : best), values.some((v) => v > 0) ? 0 : -1)

export const charsLikened = (chars: number): string => {
  if (chars >= 100_000) return `文庫本 ${(chars / 100_000).toFixed(1)}冊分`
  return `原稿用紙 ${num(Math.max(1, Math.round(chars / 400)))}枚分`
}

// CSS の文字列 ("…") にする。content: var(--x) で出す名前を、style 属性に書くときに使う。
export const cssString = (value: string): string => `"${value.replace(/[\\"]/g, "\\$&").replace(/[\n\r\f]/g, " ")}"`
