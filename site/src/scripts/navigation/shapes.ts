// 切り替えで画面を切り抜く形 (clip-path と mask) の文字列を作る。
// 文字列を GSAP に補間させずに数から作り直すのは、ブラウザが inset(41% 38% 41% 38%) を inset(41% 38%) と
// 短くして返し、始めと終わりの数の並びがずれるため。

export interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export interface Size {
  readonly width: number
  readonly height: number
}

// 色を、同じ色のまま透明にする。rgb() と rgba() の形だけを受ける (getComputedStyle が返す形)。
export const clearOf = (color: string): string => {
  const parts = color.match(/[\d.]+/g)
  return parts === null || parts.length < 3 ? color : `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, 0)`
}

export const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

export const lerp = (from: number, to: number, t: number): number => from + (to - from) * t

const px = (value: number): string => `${Number(value.toFixed(2))}px`

// t が 0 で画面いっぱい、1 で box の大きさまで縮む。
export const shrinkInto = (box: Box, view: Size, t: number, radius: number): string => {
  const top = box.top * t
  const right = (view.width - box.left - box.width) * t
  const bottom = (view.height - box.top - box.height) * t
  const left = box.left * t
  return `inset(${px(top)} ${px(right)} ${px(bottom)} ${px(left)} round ${px(radius * t)})`
}

// 左右の 2 本の縦の線のあいだだけを見せる。次の画面を真ん中から左右へ開くときに使う。
export const between = (left: number, right: number, view: Size): string =>
  `inset(0px ${px(Math.max(0, view.width - right))} 0px ${px(Math.max(0, left))})`

export const fromTop = (t: number): string => `inset(0% 0% ${Number(((1 - clamp01(t)) * 100).toFixed(3))}% 0%)`

export const fromLeft = (x: number, view: Size): string => `inset(0px ${px(Math.max(0, view.width - x))} 0px 0px)`

// 行ごとに左から伸びる。行ごとの進み具合を受け取るので、上の行から順に書かれていくように見せられる。
export const rows = (progress: readonly number[], view: Size): string => {
  if (progress.length === 0) return "inset(0px)"
  const height = view.height / progress.length
  const edge = progress.flatMap((value, index) => {
    const x = px(clamp01(value) * view.width)
    return [`${x} ${px(index * height)}`, `${x} ${px((index + 1) * height)}`]
  })
  return `polygon(0px 0px, ${edge.join(", ")}, 0px ${px(view.height)})`
}

// 左下から右上へ、45 度の線が動く。t が 1 で、線は右上の角を越える。
export const diagonal = (t: number, view: Size): string => {
  const reach = clamp01(t) * (view.width + view.height)
  const far = view.width + view.height
  return `polygon(${px(-far)} 0px, ${px(reach - view.height)} 0px, ${px(reach)} ${px(view.height)}, ${px(-far)} ${px(view.height)})`
}

// 下から伸びる柱を左から並べた形。progress[i] が 1 のとき、i 本目の柱が画面の上まで届く。
export const columns = (progress: readonly number[], view: Size): string => {
  const width = view.width / Math.max(1, progress.length)
  const tops = progress.flatMap((value, index) => {
    const top = px(view.height * (1 - clamp01(value)))
    return [`${px(index * width)} ${top}`, `${px((index + 1) * width)} ${top}`]
  })
  return `polygon(0px ${px(view.height)}, ${tops.join(", ")}, ${px(view.width)} ${px(view.height)})`
}

// 時計の目盛りと同じ向き (24 本、15 度ごと、0 時の目盛りは真上から 7.5 度) に、幅 degrees の筋を並べた mask。
// 筋が 15 度まで太ると、すき間がなくなって全体が見える。
export const rays = (degrees: number, center: { readonly x: number; readonly y: number }): string => {
  if (degrees >= 15) return "none"
  const width = Number(Math.max(0, degrees).toFixed(2))
  const start = Number((7.5 - width / 2).toFixed(2))
  return `repeating-conic-gradient(from ${start}deg at ${px(center.x)} ${px(center.y)}, #000 0deg ${width}deg, transparent ${width}deg 15deg)`
}
