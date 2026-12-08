import type { IsoDate, UnixSeconds } from "../model/wrapped.js"

export interface LocalDate {
  readonly year: number
  readonly month1to12: number
  readonly day: number
  readonly weekdaySunday0: number
  readonly hour0to23: number
  readonly dayOfYear0: number
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

// 行は数万になるので、タイムゾーンごとの Intl.DateTimeFormat を作り直さずに使い回す。
const formatters = new Map<string, Intl.DateTimeFormat>()

const formatterFor = (timeZone: string): Intl.DateTimeFormat => {
  const cached = formatters.get(timeZone)
  if (cached !== undefined) return cached
  const created = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    hourCycle: "h23",
    weekday: "short",
  })
  formatters.set(timeZone, created)
  return created
}

export const isKnownTimeZone = (timeZone: string): boolean => {
  try {
    formatterFor(timeZone)
    return true
  } catch {
    return false
  }
}

export const systemTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

export const localDate = (at: UnixSeconds, timeZone: string): LocalDate => {
  const parts = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(new Date(at * 1000))
      .map((part) => [part.type, part.value]),
  )
  const year = Number(parts.year)
  const month1to12 = Number(parts.month)
  const day = Number(parts.day)
  return {
    year,
    month1to12,
    day,
    weekdaySunday0: WEEKDAYS.indexOf(parts.weekday ?? ""),
    hour0to23: Number(parts.hour) % 24,
    dayOfYear0: Math.round((Date.UTC(year, month1to12 - 1, day) - Date.UTC(year, 0, 1)) / 86_400_000),
  }
}

export const isoDateOfDayIndex = (year: number, dayOfYear0: number): IsoDate =>
  new Date(Date.UTC(year, 0, 1 + dayOfYear0)).toISOString().slice(0, 10) as IsoDate

export const daysInYear = (year: number): number =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365

// その年の 1 月 1 日 0 時ちょうどにしないのは、タイムゾーンによっては前の日の UTC にその年の行があるため。
// 一日早めれば、どのタイムゾーンでもその年の行を取りこぼさない。
export const yearCutoff = (year: number): UnixSeconds => Date.UTC(year, 0, 1) / 1000 - 86_400
