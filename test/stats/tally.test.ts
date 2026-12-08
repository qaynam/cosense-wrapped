import { describe, expect, it } from "vitest"

import { argmax, histogram, longestRun, maxBy, tally, topEntries } from "../../src/stats/tally.js"

describe("集計の道具", () => {
  it("同じ数のものは、先に数えたものを上に並べる", () => {
    expect(topEntries(tally(["b", "a", "a", "b", "c"], (x) => x), 2)).toEqual([
      ["b", 2],
      ["a", 2],
    ])
  })

  it("いちばん大きいものが複数あれば、先のものを選ぶ", () => {
    expect(maxBy([{ id: 1, v: 3 }, { id: 2, v: 3 }], (x) => x.v)?.id).toBe(1)
    expect(argmax([0, 4, 4])).toBe(1)
  })

  it("すべて 0 なら、いちばん大きい位置は無い (-1)", () => {
    expect(argmax([0, 0, 0])).toBe(-1)
  })

  it("範囲の外に振り分けた値は数えない", () => {
    expect(histogram([1, 5, -1], 3, (x) => x)).toEqual([0, 1, 0])
  })

  it("続いた区間は、同じ長さなら先のものを選ぶ", () => {
    expect(longestRun([1, 1, 0, 1, 1, 0])).toEqual({ start: 0, length: 2 })
    expect(longestRun([0, 0])).toBeNull()
  })

  it("受け取った配列を書き換えない", () => {
    const values = Object.freeze([3, 1, 2])
    expect(() => topEntries(tally(values, (x) => x), 3)).not.toThrow()
  })
})
