/** `timeZone` にいる人が、暦と時計で読む日時。 */
export interface LocalDate {
  readonly year: number
  /** 1 から 12。 */
  readonly month: number
  readonly day: number
  /** 0 が日曜。 */
  readonly weekday: number
  /** 0 から 23。 */
  readonly hour: number
  /** 0 が 1 月 1 日。 */
  readonly dayOfYear: number
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

const formatters = new Map<string, Intl.DateTimeFormat>()

const formatterFor = (timeZone: string): Intl.DateTimeFormat => {
  let formatter = formatters.get(timeZone)
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      hourCycle: "h23",
      weekday: "short",
    })
    formatters.set(timeZone, formatter)
  }
  return formatter
}

/** 知らないタイムゾーンなら `RangeError` を投げる。 */
export const assertTimeZone = (timeZone: string): void => {
  formatterFor(timeZone)
}

export const systemTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Unix 秒を `timeZone` の日時として読む。 */
export const localDate = (unixSeconds: number, timeZone: string): LocalDate => {
  const parts: Record<string, string> = {}
  for (const part of formatterFor(timeZone).formatToParts(new Date(unixSeconds * 1000))) parts[part.type] = part.value
  const year = Number(parts.year)
  const month = Number(parts.month)
  const day = Number(parts.day)
  return {
    year,
    month,
    day,
    weekday: WEEKDAYS.indexOf(parts.weekday ?? ""),
    hour: Number(parts.hour) % 24,
    dayOfYear: Math.round((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86_400_000),
  }
}

/**
 * どのタイムゾーンでも、その年が始まるより前になる Unix 秒。これより前に最後に更新されたページには、
 * その年に書いた行は無い。
 */
export const yearCutoff = (year: number): number => Date.UTC(year, 0, 1) / 1000 - 86_400
