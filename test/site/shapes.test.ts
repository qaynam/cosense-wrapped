import { describe, expect, it } from "vitest"

import {
  between,
  clearOf,
  columns,
  diagonal,
  fromLeft,
  rays,
  rows,
  shrinkInto,
} from "../../site/src/scripts/navigation/shapes.js"

const view = { width: 1000, height: 600 }

const numbers = (value: string): number[] => [...value.matchAll(/-?[\d.]+(?=px|%|deg)/g)].map((match) => Number(match[0]))

const pairs = (polygon: string): [number, number][] => {
  const values = numbers(polygon)
  return Array.from({ length: values.length / 2 }, (_, index) => [values[index * 2]!, values[index * 2 + 1]!])
}

describe("shrinkInto", () => {
  it("始めは画面いっぱいで、終わりは渡した枠の大きさと角の丸みになる", () => {
    const box = { left: 100, top: 50, width: 200, height: 120 }
    expect(numbers(shrinkInto(box, view, 0, 4))).toEqual([0, 0, 0, 0, 0])
    expect(numbers(shrinkInto(box, view, 1, 4))).toEqual([50, 700, 430, 100, 4])
  })
})

describe("between", () => {
  it("2 本の線のあいだだけを見せ、画面の外に出た線は画面の端で止める", () => {
    expect(numbers(between(300, 700, view))).toEqual([0, 300, 0, 300])
    expect(numbers(between(-40, 1200, view))).toEqual([0, 0, 0, 0])
  })
})

describe("fromLeft", () => {
  it("左からは、渡した x より左だけを見せる", () => {
    expect(numbers(fromLeft(250, view))).toEqual([0, 750, 0, 0])
  })
})

describe("rows", () => {
  it("行ごとに、渡した進み具合の分だけ左から伸びる", () => {
    const points = pairs(rows([1, 0.5, 0], view))
    expect(points).toEqual([
      [0, 0],
      [1000, 0],
      [1000, 200],
      [500, 200],
      [500, 400],
      [0, 400],
      [0, 600],
      [0, 600],
    ])
  })
})

describe("diagonal", () => {
  it("始めは左下の角にも届かず、終わりは右上の角を越える", () => {
    const start = pairs(diagonal(0, view))
    expect(start[1]![0]).toBeLessThanOrEqual(0)
    expect(start[2]![0]).toBeLessThanOrEqual(0)
    const end = pairs(diagonal(1, view))
    expect(end[1]![0]).toBeGreaterThanOrEqual(view.width)
  })
})

describe("columns", () => {
  it("柱ごとの進み具合の高さまで、下から見せる", () => {
    expect(columns([1, 0.5], view)).toBe("polygon(0px 600px, 0px 0px, 500px 0px, 500px 300px, 1000px 300px, 1000px 600px)")
    expect(columns([0, 0], view)).toBe("polygon(0px 600px, 0px 600px, 500px 600px, 500px 600px, 1000px 600px, 1000px 600px)")
  })
})

describe("clearOf", () => {
  it("同じ色のまま透明にする", () => {
    expect(clearOf("rgb(254, 254, 254)")).toBe("rgba(254, 254, 254, 0)")
    expect(clearOf("rgba(61, 114, 245, 0.5)")).toBe("rgba(61, 114, 245, 0)")
  })
})

describe("rays", () => {
  it("目盛りの向きを中心に筋を置き、15 度で全体を見せる", () => {
    expect(rays(3, { x: 100, y: 50 })).toBe(
      "repeating-conic-gradient(from 6deg at 100px 50px, #000 0deg 3deg, transparent 3deg 15deg)",
    )
    expect(rays(15, { x: 0, y: 0 })).toBe("none")
  })
})
