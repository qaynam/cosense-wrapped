import { describe, expect, it } from "vitest"

import { charsLikened, cssString, partOfDay } from "../../site/src/scripts/slides/format.js"

describe("partOfDay", () => {
  it("5〜10時台を朝、11〜15時台を昼とする", () => {
    expect([4, 5, 10, 11, 15, 16, 18, 19].map(partOfDay)).toEqual(["深夜", "朝", "朝", "昼", "昼", "夕方", "夕方", "夜"])
  })
})

describe("charsLikened", () => {
  it("10万文字未満は原稿用紙の枚数、それ以上は文庫本の冊数にし、数字と単位を離さない", () => {
    expect(charsLikened(57_079)).toBe("原稿用紙 143枚分")
    expect(charsLikened(1_733_763)).toBe("文庫本 17.3冊分")
  })
})

describe("cssString", () => {
  it("名前を CSS の文字列にするとき、引用符と \\ を逃がし、改行は空白にする", () => {
    expect(cssString("example-user")).toBe('"example-user"')
    expect(cssString('a"b\\c')).toBe('"a\\"b\\\\c"')
    expect(cssString("a\nb")).toBe('"a b"')
  })
})
