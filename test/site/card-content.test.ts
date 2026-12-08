import { describe, expect, it } from "vitest"

import {
  CARD_SIZES,
  cardContent,
  cardFileName,
  DEFAULT_CARD_OPTIONS,
  formatFor,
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

  it("既定でも、書いた日数・行数・連続で書いた日数・一番書き込んだ月と曜日の数字は入る", () => {
    const stats = cardContent(data, DEFAULT_CARD_OPTIONS).stats
    const value = (label: string) => stats.find((stat) => stat.label === label)?.value
    expect(value("書いた日数")).toBe(data.totals.activeDays.toLocaleString("ja-JP"))
    expect(value("書き残した行数")).toBe(data.totals.lines.toLocaleString("ja-JP"))
    expect(value("連続で書いた日数")).toBe(String(data.longestStreak?.days ?? 0))
    expect(value("一番書き込んだ月")).toMatch(/^\d{1,2}$/)
    expect(value("書き込みが多い曜日")).toMatch(/^[日月火水木金土]$/)
  })

  it("作ったページ数は、書き込んだページではなく、その年に新しく作ったページの数", () => {
    const stats = cardContent(data, DEFAULT_CARD_OPTIONS).stats
    expect(data.totals.pagesCreated).not.toBe(data.totals.pages)
    expect(stats.find((stat) => stat.label === "作ったページ数")?.value).toBe(data.totals.pagesCreated.toLocaleString("ja-JP"))
  })

  it("名前を入れると選んだときだけ、表示名が入る", () => {
    const content = cardContent(data, { ...DEFAULT_CARD_OPTIONS, includeName: true })
    expect(content.person?.displayName).toBe(data.user.displayName)
    expect(content.titles).toEqual([])
  })

  it("話題とページの名前を入れると選んだときだけ、話題・つながりの中心・プロジェクトが入る", () => {
    const content = cardContent(data, { ...DEFAULT_CARD_OPTIONS, includeTitles: true })
    expect(content.person).toBeNull()
    expect(content.titles.map((title) => title.label)).toEqual(["よく書いた話題", "つながりの中心", "一番多く書き込んだプロジェクト"])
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

  it("投稿の文では、数字のすぐ後ろに単位を続ける", () => {
    const n = (value: number): string => value.toLocaleString("ja-JP")
    expect(shareText(data)).toBe(
      `2026年の Cosense は ${n(data.totals.activeDays)}日書いて、最長 ${n(data.longestStreak!.days)}日連続。` +
        `${n(data.totals.lines)}行・${n(data.totals.chars)}文字。 #cosensewrapped`,
    )
  })

  it("続けて書いた日が 1日だけなら、投稿の文に最長の連続を入れない", () => {
    const text = shareText({ ...data, longestStreak: { days: 1, start: "2026-03-01", end: "2026-03-01" } })
    expect(text).toContain("日書いた。")
    expect(text).not.toContain("連続")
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

describe("formatFor", () => {
  it("横長の画面では横の画像、縦長の画面では縦の画像を選ぶ", () => {
    expect(formatFor(1440, 900)).toBe("landscape")
    expect(formatFor(390, 844)).toBe("portrait")
  })

  it("正方形の画面では横の画像を選ぶ", () => {
    expect(formatFor(800, 800)).toBe("landscape")
  })
})
