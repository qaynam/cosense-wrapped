import { describe, expect, it } from "vitest"

import { CollectEvent } from "../../src/collect/progress.js"
import { stripAnsi, truncate, widthOf, wrapToWidth } from "../../src/cli/terminal/columns.js"
import { detectTraits, paintFor, type TerminalTraits } from "../../src/cli/terminal/style.js"
import { buildWrapped } from "../../src/stats/analyze.js"
import { demoInput } from "../../src/stats/demo.js"
import {
  announce,
  initialView,
  introLines,
  liveLines,
  reduce,
  savedLines,
  summaryLines,
  type ViewState,
} from "../../src/cli/terminal/view.js"

const LIVE: TerminalTraits = { color: "truecolor", canRedraw: true, columns: 100 }
const PLAIN: TerminalTraits = { color: "none", canRedraw: false, columns: 80 }

const play = (events: readonly CollectEvent[], traits: TerminalTraits): { state: ViewState; printed: string[] } =>
  events.reduce(
    ({ state, printed }, event) => {
      const next = reduce(state, event)
      return { state: next, printed: [...printed, ...announce(state, event, next, paintFor(traits), traits)] }
    },
    { state: initialView, printed: [] as string[] },
  )

const SECRET_PROJECT = "secret-project-name"

const run: CollectEvent[] = [
  CollectEvent.Greeted({ displayName: "Example", projects: 2 }),
  CollectEvent.ProjectStarted({ index: 0, name: SECRET_PROJECT }),
  CollectEvent.ProjectStarted({ index: 1, name: "another-project" }),
  CollectEvent.ListRead({ index: 0, listed: 1000, total: 2400 }),
  CollectEvent.ProjectFinished({ index: 1, pages: 3 }),
]

describe("detectTraits", () => {
  it("パイプ・CI・TERM=dumb では描き直さない", () => {
    expect(detectTraits({ isTTY: false }, {}).canRedraw).toBe(false)
    expect(detectTraits({ isTTY: true }, { CI: "true" }).canRedraw).toBe(false)
    expect(detectTraits({ isTTY: true }, { TERM: "dumb" }).canRedraw).toBe(false)
    expect(detectTraits({ isTTY: true, columns: 120 }, {}).canRedraw).toBe(true)
  })

  it("NO_COLOR とパイプでは色を付けない", () => {
    expect(detectTraits({ isTTY: true }, { NO_COLOR: "1" }).color).toBe("none")
    expect(detectTraits({ isTTY: false }, {}).color).toBe("none")
  })
})

describe("進み具合の表示", () => {
  it("プロジェクト名は描き直す行にだけ出し、残る行には出さない", () => {
    const { state, printed } = play(run, LIVE)
    expect(printed.join("\n")).not.toContain(SECRET_PROJECT)
    expect(liveLines(state, 0, paintFor(LIVE), LIVE).join("\n")).toContain(SECRET_PROJECT)
  })

  it("描き直せない出力では、プロジェクト名も表示名も出さず、色の制御文字も出さない", () => {
    const { printed } = play(run, PLAIN)
    const text = printed.join("\n")
    expect(text).not.toContain(SECRET_PROJECT)
    expect(text).not.toContain("Example")
    expect(text).toBe(stripAnsi(text))
    expect(text).toContain("[1/2] 3ページ")
  })

  it("狭い端末では、プロジェクトごとの行を出さず 1 行にまとめる", () => {
    const narrow = { ...LIVE, columns: 40 }
    const { state } = play(run, narrow)
    const lines = liveLines(state, 0, paintFor(narrow), narrow)
    expect(lines).toHaveLength(1)
    expect(widthOf(lines[0]!)).toBeLessThan(40)
  })

  it("狭い端末でも、端末に折り返させず、どの行も幅に収める", () => {
    const narrow = { ...LIVE, columns: 40 }
    const paint = paintFor(narrow)
    const { state, printed } = play(run, narrow)
    const data = buildWrapped(demoInput(2026), { demo: true })
    const lines = [...introLines(2026, true, paint, narrow), ...printed, ...summaryLines(data, state, paint, narrow)]
    for (const line of lines) expect(widthOf(line)).toBeLessThanOrEqual(40)
  })

  it("挨拶を折り返した 2 行目にも、行の頭の印が付く", () => {
    const narrow = { ...LIVE, columns: 40 }
    const { printed } = play([CollectEvent.Greeted({ displayName: "Example", projects: 12 })], narrow)
    const greeting = printed.filter((line) => line !== "").map(stripAnsi)
    expect(greeting.length).toBeGreaterThan(2)
    for (const line of greeting) expect(line.trimStart().startsWith("│")).toBe(true)
  })

  it("読まずに飛ばしたプロジェクトは、名前を出さず、数と上限をまとめて 1 行で伝え、読んだ数に入れない", () => {
    const skipped: CollectEvent[] = [
      CollectEvent.Greeted({ displayName: "Example", projects: 3 }),
      CollectEvent.ProjectStarted({ index: 0, name: SECRET_PROJECT }),
      CollectEvent.ListCounting({ index: 0 }),
      CollectEvent.ListSkipped({ index: 0, yearPages: 62_000, limit: 50_000 }),
      CollectEvent.ProjectFinished({ index: 0, pages: 0 }),
      CollectEvent.ProjectStarted({ index: 1, name: "another-project" }),
      CollectEvent.ListSkipped({ index: 1, yearPages: 51_000, limit: 50_000 }),
      CollectEvent.ProjectFinished({ index: 1, pages: 0 }),
      CollectEvent.ProjectStarted({ index: 2, name: "small-project" }),
      CollectEvent.ProjectFinished({ index: 2, pages: 1 }),
    ]
    const plain = play(skipped, PLAIN).printed
    expect(plain.filter((line) => line.includes("--list-pages"))).toEqual([
      "! 振り返る年から今日までに 50,000ページより多く更新されたプロジェクトが 2個あったので、読みませんでした（--list-pages で増やせます）",
    ])
    expect(plain).toContain("✓ 1個のプロジェクトから、1ページを読みました")
    const live = play(skipped, LIVE).printed.map(stripAnsi).join("\n")
    expect(live).not.toContain(SECRET_PROJECT)
    expect(live).toContain("プロジェクトが 2個あったので")
  })

  it("429 で待つときは、待つ秒数と同時に読む本数を減らしたことを伝える", () => {
    const { printed } = play([CollectEvent.BackedOff({ status: 429, waitMs: 30_000, narrowedTo: 1 })], PLAIN)
    expect(printed).toEqual(["… Cosense が混んでいるので、30秒待ちます。同時に読むのを 1本に減らします"])
  })
})

describe("savedLines", () => {
  const file = "~/cosense-wrapped-2026.html"

  it("描き直せない出力では、保存した場所だけを 1 行で出す", () => {
    expect(savedLines(file, paintFor(PLAIN), PLAIN)).toEqual([`保存: ${file}`])
  })

  it("端末では、場所の下に、ネット無しで開けることを添える", () => {
    const lines = savedLines(file, paintFor(LIVE), LIVE).map(stripAnsi)
    expect(lines).toEqual([`  保存: ${file}`, "  ブラウザで開けば、あとからネット無しで見られます"])
  })

  it("場所が幅に入りきらなければ、パスの途中で折らずに次の行へ送る", () => {
    const narrow = { ...LIVE, columns: 30 }
    const lines = savedLines(file, paintFor(narrow), narrow).map(stripAnsi)
    expect(lines.slice(0, 2)).toEqual(["  保存:", `  ${file}`])
  })
})

describe("wrapToWidth", () => {
  it("幅を超える行を読点の後ろで分け、どの行も幅に収める", () => {
    expect(wrapToWidth("5個のプロジェクトから、今年あなたが書いた行を集めます", 30)).toEqual([
      "5個のプロジェクトから、",
      "今年あなたが書いた行を集めます",
    ])
  })

  it("読点があれば、それより後ろの空白より読点で分ける", () => {
    expect(wrapToWidth("書いた日は 242日、最長 18日連続", 28)).toEqual(["書いた日は 242日、", "最長 18日連続"])
  })

  it("区切りが無ければ幅で切り、文字を落とさない", () => {
    const lines = wrapToWidth("あいうえおかきくけこさしすせそ", 10)
    expect(lines.join("")).toBe("あいうえおかきくけこさしすせそ")
    for (const line of lines) expect(widthOf(line)).toBeLessThanOrEqual(10)
  })

  it("幅に収まる行は分けない", () => {
    expect(wrapToWidth("短い行", 40)).toEqual(["短い行"])
  })
})

describe("truncate", () => {
  it("全角の文字を 2 桁と数えて、端末の幅に収める", () => {
    expect(widthOf("日本語abc")).toBe(9)
    expect(widthOf(truncate("あいうえおかきくけこ", 9))).toBeLessThanOrEqual(9)
  })
})
