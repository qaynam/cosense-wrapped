import { describe, expect, it } from "vitest"

import {
  CARD_SIZES,
  cardContent,
  cardFileName,
  DEFAULT_CARD_OPTIONS,
  shareText,
  xIntentUrl,
} from "../../site/src/scripts/share/card-content.js"
import { buildWrapped } from "../../src/stats/analyze.js"
import { demoInput } from "../../src/stats/demo.js"

const data = buildWrapped(demoInput(2026), { demo: true })

const names = [
  data.user.name,
  data.user.displayName,
  ...data.projects.map((entry) => entry.item),
  ...data.topics.map((topic) => topic.name),
  ...data.topPages.map((entry) => entry.item.title),
  ...data.mostLinked.map((entry) => entry.item.title),
]

const everyText = (value: unknown): string => JSON.stringify(value)

describe("cardContent", () => {
  it("既定では、名前・プロジェクト名・ページ名・話題を 1 つも含まない", () => {
    const text = everyText(cardContent(data, DEFAULT_CARD_OPTIONS))
    expect(names.length).toBeGreaterThan(5)
    for (const name of names) expect(text).not.toContain(name)
  })

  it("既定でも、書いた日・行・最長の連続・いちばん書いた月と曜日の数字は入る", () => {
    const stats = cardContent(data, DEFAULT_CARD_OPTIONS).stats
    const value = (label: string) => stats.find((stat) => stat.label === label)?.value
    expect(value("書いた日")).toBe(data.totals.activeDays.toLocaleString("ja-JP"))
    expect(value("書いた行")).toBe(data.totals.lines.toLocaleString("ja-JP"))
    expect(value("最長の連続")).toBe(String(data.longestStreak?.days ?? 0))
    expect(value("いちばん書いた月")).toMatch(/^\d{1,2}$/)
    expect(value("よく書いた曜日")).toMatch(/^[日月火水木金土]$/)
  })

  it("名前を入れると選んだときだけ、表示名が入る", () => {
    const content = cardContent(data, { ...DEFAULT_CARD_OPTIONS, includeName: true })
    expect(content.person?.displayName).toBe(data.user.displayName)
    expect(content.titles).toEqual([])
  })

  it("話題とページの名前を入れると選んだときだけ、話題・つながりの中心・プロジェクトが入る", () => {
    const content = cardContent(data, { ...DEFAULT_CARD_OPTIONS, includeTitles: true })
    expect(content.person).toBeNull()
    expect(content.titles.map((title) => title.label)).toEqual(["よく書いた話題", "つながりの中心", "いちばん書いたプロジェクト"])
    expect(everyText(content.titles)).toContain(data.projects[0]!.item)
  })
})

describe("shareText と xIntentUrl", () => {
  it("投稿の文は数字とハッシュタグだけで、名前を含まない", () => {
    const text = shareText(data)
    expect(text).toContain("#cosensewrapped")
    expect(text).toContain(data.totals.activeDays.toLocaleString("ja-JP"))
    for (const name of names) expect(text).not.toContain(name)
  })

  it("X の投稿画面へ、文を 1 つの text として渡す", () => {
    const url = new URL(xIntentUrl("2026 年 & #cosensewrapped"))
    expect(url.origin + url.pathname).toBe("https://x.com/intent/post")
    expect(url.searchParams.get("text")).toBe("2026 年 & #cosensewrapped")
    expect([...url.searchParams.keys()]).toEqual(["text"])
  })
})

describe("カードの大きさとファイル名", () => {
  it("横は 1200×675、縦は 1080×1920 で、PNG の名前で形が分かる", () => {
    expect(CARD_SIZES.landscape).toEqual({ width: 1200, height: 675 })
    expect(CARD_SIZES.portrait).toEqual({ width: 1080, height: 1920 })
    expect(cardFileName(2026, "landscape")).toBe("cosense-wrapped-2026.png")
    expect(cardFileName(2026, "portrait")).toBe("cosense-wrapped-2026-story.png")
  })
})
