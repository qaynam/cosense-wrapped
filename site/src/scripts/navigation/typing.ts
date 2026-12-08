// 文字を 1 文字ずつ打ち込む・消す演出。文字を 1 文字ずつの箱 (.ch) に分け、見せる・隠すを時刻ごとに切り替える。
// 文字そのものを書き換えないのは、まだ打っていない文字の幅を空けたまま隠せば、打つあいだに行の長さや折り返しが揺れないため。
// カーソルは、最後に出した文字の右に付ける印 (--caret) で見せる。

// アイコンと画像は、中に文字があっても 1 文字として出す。
const ATOM = "img, .icon"

// 1 文字の箱は span にしない。「.list span」のような、もとの行の中の span に向けた見た目が、全部の文字に付いてしまうため。
const wrapText = (node: Text): HTMLElement[] =>
  [...(node.textContent ?? "")].map((char) => {
    const box = document.createElement("type-ch")
    box.className = "ch"
    box.textContent = char
    return box
  })

// root の中の文字を、1 文字ずつの箱に分けて返す。2 度目からは、分けた箱をそのまま返す。
export const splitChars = (root: Element): HTMLElement[] => {
  if (root instanceof HTMLElement && root.dataset.split === "") return [...root.querySelectorAll<HTMLElement>(".ch")]
  const visit = (parent: Node): void => {
    for (const child of [...parent.childNodes]) {
      if (child instanceof Text) {
        // 要素のあいだの空白だけの文字は分けない。見えないので、打つ順に入れても間が空くだけになる。
        if (child.textContent?.trim() === "") continue
        child.replaceWith(...wrapText(child))
      } else if (child instanceof HTMLElement) {
        if (child.matches(ATOM)) child.classList.add("ch")
        else if (!child.matches("[data-typing-skip]")) visit(child)
      }
    }
  }
  visit(root)
  if (root instanceof HTMLElement) root.dataset.split = ""
  return [...root.querySelectorAll<HTMLElement>(".ch")]
}

// 決まった並びの数。Math.random を使わないのは、録画するたびに同じ打ち方にしたいため。
const jitter = (index: number, salt: number): number => {
  const value = Math.sin(index * 12.9898 + salt * 78.233) * 43_758.5453
  return value - Math.floor(value)
}

// 打つ間隔を少しずつ揺らす。同じ間隔だと、人が打っているように見えない。
const beats = (count: number, at: number, every: number, salt: number): number[] => {
  let time = at
  return Array.from({ length: count }, (_, index) => {
    const now = time
    time += every * (0.55 + jitter(index, salt) * 0.9)
    return now
  })
}

export interface Typed {
  // 最後の文字を出した時刻。
  readonly end: number
}

// chars を at から 1 文字ずつ出す。カーソルは出した文字の右に移っていき、打ち終えてから linger 秒で消える。
export const typeIn = (
  timeline: gsap.core.Timeline,
  chars: readonly HTMLElement[],
  at: number,
  { every = 0.06, salt = 0, linger = 0.5 }: { readonly every?: number; readonly salt?: number; readonly linger?: number } = {},
): Typed => {
  if (chars.length === 0) return { end: at }
  const times = beats(chars.length, at, every, salt)
  const end = times.at(-1)!
  // from は作ったときに 1 度描くので、打ち始める前の文字は、演出が始まる前から隠れている。
  timeline.from(chars, { autoAlpha: 0, duration: 0.001, ease: "none", stagger: (index: number) => times[index]! - at }, at)
  timeline.fromTo(
    chars,
    { "--caret": 0 },
    { "--caret": 1, duration: 0.001, ease: "none", stagger: (index: number) => times[index]! - at, immediateRender: false },
    at,
  )
  const off = (index: number): number => (index + 1 < times.length ? times[index + 1]! : end + linger) - at
  timeline.to(chars, { "--caret": 0, duration: 0.001, ease: "none", stagger: off }, at)
  return { end }
}

// chars を後ろから 1 文字ずつ消す。カーソルは、残っている最後の文字の右にいる。
export const typeOut = (
  timeline: gsap.core.Timeline,
  chars: readonly HTMLElement[],
  at: number,
  { every = 0.03, salt = 0 }: { readonly every?: number; readonly salt?: number } = {},
): Typed => {
  if (chars.length === 0) return { end: at }
  const backwards = chars.toReversed()
  const times = beats(backwards.length, at, every, salt)
  const end = times.at(-1)!
  timeline.set(chars.at(-1)!, { "--caret": 1 }, at)
  timeline.to(backwards, { autoAlpha: 0, duration: 0.001, ease: "none", stagger: (index: number) => times[index]! - at }, at)
  timeline.to(backwards, { "--caret": 0, duration: 0.001, ease: "none", stagger: (index: number) => times[index]! - at }, at)
  // 消した文字の 1 つ前の文字に、カーソルを渡す。
  const before = backwards.slice(1)
  timeline.to(before, { "--caret": 1, duration: 0.001, ease: "none", stagger: (index: number) => times[index]! - at }, at)
  return { end }
}
