export type Step = -1 | 0 | 1

export interface WheelState {
  readonly total: number
  readonly lastAt: number
  readonly spent: boolean
}

export const initialWheel: WheelState = { total: 0, lastAt: Number.NEGATIVE_INFINITY, spent: false }

export interface WheelOptions {
  readonly threshold: number
  readonly quietMs: number
}

export const WHEEL_DEFAULTS: WheelOptions = { threshold: 24, quietMs: 180 }

// 1 回進んだら、入力が quietMs 途切れるまで残りを捨てる。遷移の長さで区切らないのは、トラックパッドの
// 慣性が遷移より長く (1 秒以上) 続き、遷移が終わったところで 2 枚目に進んでしまうため。
export const stepWheel = (
  state: WheelState,
  deltaPx: number,
  now: number,
  options: WheelOptions = WHEEL_DEFAULTS,
): readonly [Step, WheelState] => {
  const fresh = now - state.lastAt >= options.quietMs
  const total = (fresh ? 0 : state.total) + deltaPx
  const spent = fresh ? false : state.spent
  if (spent || Math.abs(total) < options.threshold) return [0, { total, lastAt: now, spent }]
  return [total > 0 ? 1 : -1, { total: 0, lastAt: now, spent: true }]
}

export const wheelPixels = (delta: number, deltaMode: number, pageHeight: number): number =>
  deltaMode === 1 ? delta * 40 : deltaMode === 2 ? delta * pageHeight : delta

// 左へ払っても進むのは、ストーリーに慣れた人がそう払うため。距離だけで決めないのは、短く速く払うのも払ったうちに入れるため。
export const swipeStep = (dx: number, dy: number, ms: number): Step => {
  const distance = Math.max(Math.abs(dx), Math.abs(dy))
  const fast = distance >= 20 && distance / Math.max(ms, 1) > 0.45
  if (distance < 44 && !fast) return 0
  if (Math.abs(dy) >= Math.abs(dx)) return dy < 0 ? 1 : -1
  return dx < 0 ? 1 : -1
}

// 左の 3 割だけ戻るのは、ストーリーと同じく、どこを押しても進めつつ、戻る手段も残すため。
export const tapStep = (x: number, width: number): Step => (x < width * 0.3 ? -1 : 1)
