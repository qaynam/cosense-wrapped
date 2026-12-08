import { describe, expect, it } from "vitest"

import { insetAt } from "../../site/src/scripts/navigation/deck.js"

const insets = (clip: string): number[] => [...clip.matchAll(/([\d.]+)%/g)].map((match) => Number(match[1]))

describe("insetAt", () => {
  it("閉じているときは真ん中の小さな枠、開ききると画面いっぱいになる", () => {
    expect(insets(insetAt(0))).toEqual([41, 38, 41, 38])
    expect(insets(insetAt(1))).toEqual([0, 0, 0, 0])
  })

  it("途中でも上と下、左と右の余白が等しく、真ん中から広がる", () => {
    for (const open of [0.1, 0.35, 0.5, 0.8]) {
      const [top, right, bottom, left] = insets(insetAt(open))
      expect(top).toBeCloseTo(bottom!)
      expect(left).toBeCloseTo(right!)
    }
  })
})
