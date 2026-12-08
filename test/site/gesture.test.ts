import { describe, expect, it } from "vitest"

import {
  initialWheel,
  type Step,
  stepWheel,
  swipeStep,
  tapStep,
  WHEEL_DEFAULTS,
  type WheelState,
  wheelPixels,
} from "../../site/src/scripts/navigation/gesture.js"

const steps = (events: readonly (readonly [deltaPx: number, atMs: number])[]): Step[] => {
  let state: WheelState = initialWheel
  return events.map(([delta, at]) => {
    const [step, next] = stepWheel(state, delta, at)
    state = next
    return step
  })
}

// トラックパッドを 1 回払ったときの形: 強い入力のあと、16ms ごとに少しずつ弱まる慣性が 1.5 秒続く。
const flick = (startMs: number, direction: 1 | -1 = 1): [number, number][] =>
  Array.from({ length: 90 }, (_, index) => [direction * Math.max(1, 60 * 0.95 ** index), startMs + index * 16])

describe("stepWheel", () => {
  it("1 回払ったぶんの慣性が続いても、1 画面しか進まない", () => {
    const result = steps(flick(0))
    expect(result.filter((step) => step !== 0)).toEqual([1])
  })

  it("入力が途切れてから払い直すと、もう 1 画面進む", () => {
    const first = flick(0)
    const second = flick(first.at(-1)![1] + WHEEL_DEFAULTS.quietMs + 20)
    const result = steps([...first, ...second])
    expect(result.filter((step) => step !== 0)).toEqual([1, 1])
  })

  it("上へ払うと戻る", () => {
    expect(steps(flick(0, -1)).filter((step) => step !== 0)).toEqual([-1])
  })

  it("しきい値に届かない小さな揺れでは進まない", () => {
    expect(steps([[5, 0], [6, 16], [-4, 32], [7, 48]])).toEqual([0, 0, 0, 0])
  })

  it("マウスのホイール 1 刻みでも 1 画面進む", () => {
    expect(steps([[100, 0]])).toEqual([1])
  })
})

describe("wheelPixels", () => {
  it("行単位とページ単位の量を、ピクセルに直す", () => {
    expect(wheelPixels(3, 0, 800)).toBe(3)
    expect(wheelPixels(3, 1, 800)).toBe(120)
    expect(wheelPixels(1, 2, 800)).toBe(800)
  })
})

describe("swipeStep", () => {
  it("上か左へ払うと進み、下か右へ払うと戻る", () => {
    expect(swipeStep(0, -120, 200)).toBe(1)
    expect(swipeStep(-120, 0, 200)).toBe(1)
    expect(swipeStep(0, 120, 200)).toBe(-1)
    expect(swipeStep(120, 0, 200)).toBe(-1)
  })

  it("ゆっくり少しだけ動かしたのは、払ったことにしない", () => {
    expect(swipeStep(0, -30, 600)).toBe(0)
  })

  it("短くても速く払えば数える", () => {
    expect(swipeStep(0, -30, 40)).toBe(1)
  })
})

describe("tapStep", () => {
  it("左の 3 割を押すと戻り、それより右なら進む", () => {
    expect(tapStep(100, 400)).toBe(-1)
    expect(tapStep(119, 400)).toBe(-1)
    expect(tapStep(120, 400)).toBe(1)
    expect(tapStep(390, 400)).toBe(1)
  })
})
