import { Either } from "effect"
import { describe, expect, it } from "vitest"

import { helpText, parseOptions } from "../../src/cli/options.js"

const parse = (...argv: string[]) => parseOptions(argv, 2026)

describe("parseOptions", () => {
  it("ポートの既定は 0 にして、空いている番号を使う", () => {
    const options = parse("2026")
    expect(Either.isRight(options) && options.right.port).toBe(0)
  })

  it("トークンの送り先は引数で変えられない", () => {
    expect(Either.isLeft(parse("2026", "--origin", "https://attacker.example"))).toBe(true)
  })

  it("ページ一覧を読む上限は既定で 30,000 ページにし、1,000 ごとの数だけを受け取る", () => {
    const listPages = (...argv: string[]) => Either.map(parse("2026", ...argv), (options) => options.listPages)
    expect(listPages()).toEqual(Either.right(30_000))
    expect(listPages("--list-pages", "50000")).toEqual(Either.right(50_000))
    for (const value of ["1500", "0", "-1000", "many"]) expect(Either.isLeft(listPages("--list-pages", value))).toBe(true)
  })
})

describe("helpText", () => {
  it("最初の例は npm から入れる形でトークンを引数に書かず、引数で渡すと履歴に残ることと、使い終わったら消すことを書く", () => {
    const help = helpText("~/.cache/cosense-wrapped")
    const firstExample = help.split("例:\n")[1]!.split("\n")[0]!
    expect(firstExample.trim()).toBe("npx cosense-wrapped 2026")
    expect(help).toContain("履歴に残る")
    expect(help).toContain("使い終わったら")
    expect(help).not.toContain("--origin")
    expect(help).toContain("--list-pages <n>")
  })
})
