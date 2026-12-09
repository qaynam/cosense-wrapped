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

// その年の 1 月 1 日 0 時 (timeZone の時刻) の UNIX 秒。
export const startOfYear = (year: number, timeZone: string): UnixSeconds => {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  })
  const offsetAt = (at: UnixSeconds): number => {
    const parts = Object.fromEntries(format.formatToParts(new Date(at * 1000)).map((part) => [part.type, Number(part.value)]))
    const { year: y, month, day, hour, minute, second } = parts
    return Date.UTC(Number(y), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)) / 1000 - at
  }
  const midnight = Date.UTC(year, 0, 1) / 1000
  // 時差は時刻で変わる (夏時間) ので、1 度目に求めた時刻での時差で求め直す。
  return midnight - offsetAt(midnight - offsetAt(midnight))
}
