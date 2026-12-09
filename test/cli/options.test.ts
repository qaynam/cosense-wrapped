import { Either } from "effect"
import { describe, expect, it } from "vitest"

import { helpText, parseOptions } from "../../src/cli/options.js"

// 2026 年 6 月 1 日 (UTC)
const NOW = Date.UTC(2026, 5, 1) / 1000
const parse = (...argv: string[]) => parseOptions(argv, NOW)
const yearOf = (...argv: string[]) => Either.map(parse(...argv), (options) => options.year)
const messageOf = (...argv: string[]) => Either.match(parse(...argv), { onLeft: (error) => error.message, onRight: () => null })

describe("parseOptions", () => {
  it("ポートの既定は 0 にして、空いている番号を使う", () => {
    const options = parse("2026")
    expect(Either.isRight(options) && options.right.port).toBe(0)
  })

  it("トークンの送り先は引数で変えられない", () => {
    expect(Either.isLeft(parse("2026", "--origin", "https://attacker.example"))).toBe(true)
  })

  it("年は今年と去年だけを受け取り、省くと今年にする", () => {
    expect(yearOf()).toEqual(Either.right(2026))
    expect(yearOf("2026")).toEqual(Either.right(2026))
    expect(yearOf("2025")).toEqual(Either.right(2025))
    for (const year of ["2024", "2027", "2008", "last"]) {
      expect(messageOf(year)).toBe(
        "作れるのは 2025年と2026年の分だけです。それより前の年の分は、その年のうちに作って保存しておいてください。",
      )
    }
  })

  it("年を選べないときの文に、渡した値を入れない", () => {
    const token = `pat_${"0f".repeat(32)}`
    expect(messageOf(token)).not.toContain(token)
  })

  it("今年は --tz の時刻で決める", () => {
    // 日本では 2027 年 1 月 1 日 0 時 30 分、UTC ではまだ 2026 年
    const newYear = Date.UTC(2026, 11, 31, 15, 30) / 1000
    const year = (tz: string) => Either.map(parseOptions(["--tz", tz], newYear), (options) => options.year)
    expect(year("Asia/Tokyo")).toEqual(Either.right(2027))
    expect(year("UTC")).toEqual(Either.right(2026))
  })

  it("一覧を読む上限は既定で 50,000 ページにし、1,000 ごとの数だけを受け取る", () => {
    const listPages = (...argv: string[]) => Either.map(parse("2026", ...argv), (options) => options.listPages)
    expect(listPages()).toEqual(Either.right(50_000))
    expect(listPages("--list-pages", "30000")).toEqual(Either.right(30_000))
    for (const value of ["1500", "0", "-1000", "many"]) expect(Either.isLeft(listPages("--list-pages", value))).toBe(true)
  })
})

describe("helpText", () => {
  it("最初の例は npm から入れる形でトークンを引数に書かず、引数で渡すと履歴に残ることと、使い終わったら消すことを書く", () => {
    const help = helpText("~/.cache/cosense-wrapped")
    const firstExample = help.split("例:\n")[1]!.split("\n")[0]!
    expect(firstExample.trim()).toBe("npx cosense-wrapped")
    expect(help).toContain("履歴に残る")
    expect(help).toContain("使い終わったら")
    expect(help).not.toContain("--origin")
    expect(help).toContain("--list-pages <n>")
  })
})
