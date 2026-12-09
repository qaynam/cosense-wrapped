import { describe, expect, it } from "vitest"

import { startOfYear } from "../../src/stats/time.js"

const iso = (year: number, timeZone: string) => new Date(startOfYear(year, timeZone) * 1000).toISOString()

describe("startOfYear", () => {
  it("1 月 1 日 0 時を、そのタイムゾーンの時差で UTC にする", () => {
    expect(iso(2026, "UTC")).toBe("2026-01-01T00:00:00.000Z")
    expect(iso(2026, "Asia/Tokyo")).toBe("2025-12-31T15:00:00.000Z")
    expect(iso(2026, "America/New_York")).toBe("2026-01-01T05:00:00.000Z")
  })

  it("分の単位の時差と、1 月に夏時間のタイムゾーンでも合う", () => {
    expect(iso(2026, "Asia/Kolkata")).toBe("2025-12-31T18:30:00.000Z")
    expect(iso(2026, "Australia/Sydney")).toBe("2025-12-31T13:00:00.000Z")
  })
})
