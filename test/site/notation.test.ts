import { describe, expect, it } from "vitest"

import { piecesOf } from "../../site/src/scripts/slides/notation.js"

describe("piecesOf", () => {
  it("括弧のリンクとハッシュタグをリンクの片にし、ほかは文字のまま残す", () => {
    expect(piecesOf("[設計メモ] を見直す #やってみた")).toEqual([
      { kind: "link", text: "設計メモ" },
      { kind: "text", text: " を見直す " },
      { kind: "link", text: "#やってみた" },
    ])
  })

  it("飾りの記法は中身を太字の片にし、アイコンは出さない", () => {
    expect(piecesOf("[* 大事] と [tsumugi.icon] と [/ 斜め]")).toEqual([
      { kind: "strong", text: "大事" },
      { kind: "text", text: " と  と " },
      { kind: "strong", text: "斜め" },
    ])
  })

  it("URL の付いたリンクは、タイトルだけを見せる", () => {
    expect(piecesOf("[公式 https://example.com/a] と [https://example.com/b]")).toEqual([
      { kind: "link", text: "公式" },
      { kind: "text", text: " と " },
      { kind: "link", text: "https://example.com/b" },
    ])
  })

  it("記法のふりをした HTML も、文字のまま返す", () => {
    expect(piecesOf("<b>太字</b> と [<i>x</i>]")).toEqual([
      { kind: "text", text: "<b>太字</b> と " },
      { kind: "link", text: "<i>x</i>" },
    ])
  })
})
