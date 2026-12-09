import { gsap } from "gsap"

import { num } from "../slides/format"
import { type Pause, splitChars, type Typed, typeIn } from "./typing"

// 決まった並びの数。Math.random を使わないのは、録画するたびに同じ動きにしたいため。
const noise = (index: number, salt: number): number => {
  const value = Math.sin(index * 12.9898 + salt * 78.233) * 43_758.5453
  return value - Math.floor(value)
}

interface LinkParts {
  // 打つ文字の入れ物。選んだ色 (--sel, --sel-on) と、リンクの色への変わり具合 (--linked) をここに付ける。
  readonly text: HTMLElement
  readonly marks: readonly Element[]
  // 括弧のあとのカーソルを出す要素。--blink が 1 のあいだ見える。
  readonly caret: HTMLElement
}

interface LinkTimes {
  // 最後の文字を打った時刻。
  readonly typed: number
  // 括弧で囲み、カーソルが閉じ括弧の右に出た時刻。
  readonly caret: number
}

// Cosense でリンクを書くところ: 1 文字ずつ打ち、全部を選び、括弧で囲む。括弧が付くと、選んだ色が消えて文字がリンクの色になり、
// カーソルが閉じ括弧の右に来る。カーソルを消すのは blinkOut。
const typeLink = (
  timeline: gsap.core.Timeline,
  { text, marks, caret }: LinkParts,
  at: number,
  { every, salt }: { readonly every: number; readonly salt: number },
): LinkTimes => {
  const chars = splitChars(text)
  const typed = typeIn(timeline, chars, at, { every, salt, linger: 0.3 })
  const select = typed.end + 0.25
  // 選ぶのは、Cosense で行の終わりから左へ選んでいくように、右から 1 文字ずつ広げる。
  timeline.fromTo(
    text,
    { "--sel": 0, "--sel-on": 1 },
    { "--sel": 1, duration: 0.3, ease: `steps(${Math.max(1, chars.length)})` },
    select,
  )
  const wrap = select + 0.5
  if (marks.length > 0) timeline.from(marks, { autoAlpha: 0, scale: 1.25, duration: 0.35, ease: "back.out(2)", stagger: 0.06 }, wrap)
  timeline.to(text, { "--sel-on": 0, duration: 0.2, ease: "none" }, wrap)
  timeline.fromTo(text, { "--linked": 0 }, { "--linked": 1, duration: 0.2, ease: "none" }, wrap)
  timeline.set(caret, { "--blink": 1 }, wrap + 0.3)
  return { typed: typed.end, caret: wrap + 0.3 }
}

// 点いているカーソルを、half 秒ごとに消す・点けるを times 回くり返してから消す。消えた時刻を返す。
// 点けっぱなしにしないのは、書き終えた行からカーソルが離れたところに見せるため。
const blinkOut = (timeline: gsap.core.Timeline, caret: HTMLElement, at: number, times = 3, half = 0.42): number => {
  for (let index = 0; index < times; index++) {
    timeline.set(caret, { "--blink": 0 }, at + half * (index * 2 + 1))
    if (index + 1 < times) timeline.set(caret, { "--blink": 1 }, at + half * (index * 2 + 2))
  }
  return at + half * (times * 2 - 1)
}

// 0 ちょうどに置かないのは、逆に流して 0 に戻ったときに、置いた値が確実に元へ戻るようにするため。
const FIRST_FRAME = 0.001

// 表紙と画像の画面の年のリンク。prefix は class の頭 (intro-br, share-text など)。
const linkIn = (section: HTMLElement, prefix: string): LinkParts | null => {
  const text = section.querySelector<HTMLElement>(`.${prefix}-text`)
  const caret = section.querySelector<HTMLElement>(`.${prefix}-caret`)
  if (text === null || caret === null) return null
  return { text, marks: [...section.querySelectorAll(`.${prefix}-br`)], caret }
}

// 見出しのリンクを順に打つための覚え。打つカーソルは 1 つなので、次のリンクは前のリンクを囲み終えてから打ち始める。
interface Typist {
  free: number
  last: { readonly parts: LinkParts; readonly caretAt: number } | null
  readonly links: LinkParts[]
}

// 一行のカードを打つ速さ (every は 1 文字のおよその秒数) と、手を止める具合。カードごとに別の人が打っているように変える。
const CARD_LANES: readonly { readonly every: number; readonly pause: Pause }[] = [
  { every: 0.17, pause: { chance: 0.45, seconds: 1.2 } },
  { every: 0.13, pause: { chance: 0.3, seconds: 1.6 } },
  { every: 0.21, pause: { chance: 0.5, seconds: 0.9 } },
]

// 打ち終えてから、カーソルと名前の札を残す秒数。すぐ消すと、名前を読む前に札が消える。
const CARD_LINGER = 2.4

interface TypedLink {
  readonly link: HTMLElement
  readonly marks: readonly HTMLElement[]
  // この文字を打ったところで、リンクの見た目にする。
  readonly trigger: HTMLElement | null
}

// 一行の中のリンクに、打つための括弧を足す。Cosense で書くときと同じく、[ から打ち、] を打ったところでリンクの色になる。
// ハッシュタグは括弧を使わないので、# の次の 1 文字を打ったところでリンクの色にする。アイコンは 1 文字として出すので括弧を足さない。
const bracketLinks = (root: HTMLElement): readonly { readonly link: HTMLElement; readonly marks: readonly HTMLElement[] }[] => {
  const mark = (char: string): HTMLElement => {
    const element = document.createElement("span")
    element.className = "link-mark"
    element.textContent = char
    return element
  }
  return [...root.querySelectorAll<HTMLElement>("a.link:not(.icon), a.hashtag")].map((link) => {
    if (!link.matches("a.link")) return { link, marks: [] }
    const marks = [mark("["), mark("]")]
    link.prepend(marks[0]!)
    link.append(marks[1]!)
    return { link, marks }
  })
}

const linkTriggers = (links: ReturnType<typeof bracketLinks>): TypedLink[] =>
  links.map(({ link, marks }) => {
    const chars = [...link.querySelectorAll<HTMLElement>(".ch")]
    return { link, marks, trigger: marks.length > 0 ? (chars.at(-1) ?? null) : (chars[1] ?? chars[0] ?? null) }
  })

// 打った時刻に合わせて、リンクの色を付け、カーソルが行を離れたところで括弧を消す (Cosense も、カーソルのない行では括弧を出さない)。
const settleTypedLinks = (
  timeline: gsap.core.Timeline,
  links: readonly TypedLink[],
  chars: readonly HTMLElement[],
  typed: Typed,
  leave: number,
): void => {
  for (const { link, marks, trigger } of links) {
    const index = trigger === null ? -1 : chars.indexOf(trigger)
    const at = index < 0 ? typed.end : typed.times[index]!
    timeline.fromTo(link, { "--linked": 0 }, { "--linked": 1, duration: 0.001, ease: "none" }, at)
    if (marks.length > 0) timeline.set(marks, { display: "none" }, leave)
  }
}

// 次に出すまでの間 (返り値の差) を空けているのは、要素が一度に出てきて急いでいるように見えないようにするため。
// order は、同じ画面の中で何番目の演出か。打ち込む行の速さを、行ごとに変えるのに使う。
const addMotion = (
  timeline: gsap.core.Timeline,
  element: HTMLElement,
  at: number,
  handed: ReadonlySet<Element>,
  order: number,
  typist: Typist,
): number => {
  switch (element.dataset.a) {
    case "rise":
      if (!handed.has(element)) timeline.from(element, { y: 30, autoAlpha: 0 }, at)
      return at + 0.14
    case "pop":
      if (!handed.has(element)) timeline.from(element, { scale: 0.5, autoAlpha: 0, ease: "back.out(1.6)", duration: 0.8 }, at)
      return at + 0.05
    case "tile":
      if (!handed.has(element)) timeline.from(element, { y: 60, rotate: gsap.utils.random(-6, 6), autoAlpha: 0 }, at)
      return at + 0.08
    case "bracket": {
      // 数字のリールを囲む括弧は、前の画面 (表紙) から運ばれてくる。回し方は spinReels。
      if (element.querySelector("[data-reel]") !== null) return at
      const text = element.querySelector<HTMLElement>(":scope > .br-text")
      if (text === null) return at
      const parts = { text, marks: [...element.querySelectorAll(":scope > .br-mark")], caret: element }
      const start = Math.max(at, typist.free)
      if (typist.last !== null) timeline.set(typist.last.parts.caret, { "--blink": 0 }, start)
      const caretAt = typeLink(timeline, parts, start, { every: 0.06 + noise(order, 5) * 0.03, salt: order }).caret
      typist.free = caretAt + 0.15
      typist.last = { parts, caretAt }
      typist.links.push(parts)
      return at + 0.2
    }
    case "grow-y":
      timeline.from(element, { scaleY: 0, transformOrigin: "50% 100%", duration: 0.8 }, at)
      return at + 0.03
    case "grow-x":
      timeline.from(element, { scaleX: 0, transformOrigin: "0% 50%" }, at)
      return at + 0.05
    case "cells":
      timeline.from(element.children, { scale: 0, autoAlpha: 0, duration: 0.4, stagger: 0.006 }, at)
      return at + 0.06
    case "draw": {
      // 線は外側の端を内側の端から伸ばして引く。点線の長さで引くと、縦横で縮み方の違う SVG では途中で切れて見える。
      if (element instanceof SVGLineElement) {
        const start = { x2: element.getAttribute("x1") ?? "0", y2: element.getAttribute("y1") ?? "0" }
        timeline.from(element, { attr: start, duration: 0.8, ease: "power2.out" }, at)
        return at + 0.03
      }
      const length = element instanceof SVGGeometryElement ? element.getTotalLength() : 200
      gsap.set(element, { strokeDasharray: length, strokeDashoffset: length })
      timeline.to(element, { strokeDashoffset: 0, duration: 0.8 }, at)
      return at + 0.03
    }
    case "sprout": {
      // 線の外側の端を内側の端から伸ばす。弾むように行き過ぎて戻るので、伸びた勢いが見える。
      const line = element as unknown as SVGLineElement
      const [x1, y1] = [line.getAttribute("x1") ?? "0", line.getAttribute("y1") ?? "0"]
      timeline.from(element, { attr: { x2: x1, y2: y1 }, duration: 1.3, ease: "elastic.out(1, 0.45)" }, at)
      return at + 0.03
    }
    case "said":
      // 議論のやり取りを、書き込みが届くように 1 行ずつ出す。
      timeline.from(element, { y: 12, autoAlpha: 0, duration: 0.5 }, at)
      return at + 0.26
    case "type":
      timeline.from(element, { clipPath: "inset(0 100% 0 0)", duration: 0.8, ease: "steps(18)" }, at)
      return at + 0.14
    case "typecard": {
      // 一行のカードの中身を、カードごとに違う速さで、同時に打つ。カーソルは名前の札つきで、見せ方は CSS (.peer-caret)。
      const index = Number(element.dataset.lane ?? 0)
      const lane = CARD_LANES[index % CARD_LANES.length]!
      const links = bracketLinks(element)
      const chars = splitChars(element)
      // カードの下で切れて見えない文字は打たずに、打ち終えたときに出す。長い一行は数百文字あり、見えないところを打つのを待たせないため。
      const bottom = element.getBoundingClientRect().bottom
      const cut = chars.findIndex((char) => char.getBoundingClientRect().top >= bottom)
      const shown = cut < 0 ? chars : chars.slice(0, cut)
      const typed = typeIn(timeline, shown, at + 0.3 + index * 0.35, { every: lane.every, salt: order, linger: CARD_LINGER, pause: lane.pause })
      if (shown.length < chars.length) timeline.from(chars.slice(shown.length), { autoAlpha: 0, duration: 0.001, ease: "none" }, typed.end)
      settleTypedLinks(timeline, linkTriggers(links), shown, typed, typed.end + CARD_LINGER)
      return at + 0.12
    }
    case "typeseq":
      // まとめて typeLines で打つ。
      return at
    default:
      return at
  }
}

// まとめのカードは、上の行から順に 1 つのカーソルで打つ。行を打ち始める前に、新しい行の点と印 (テロメア) を出し、
// 字下げする行は、Tab を押したように点を右へ寄せてから打つ。
const SUMMARY_PAUSE: Pause = { chance: 0.25, seconds: 0.9 }

const typeLines = (timeline: gsap.core.Timeline, lines: readonly HTMLElement[], at: number): void => {
  let time = at
  for (const [index, line] of lines.entries()) {
    timeline.fromTo(line, { "--fresh": 0 }, { "--fresh": 1, duration: 0.2, ease: "none" }, time)
    const indent = Number(line.style.getPropertyValue("--indent")) || 0
    if (indent > 0) timeline.fromTo(line, { "--tab": 0 }, { "--tab": 1, duration: 0.22, ease: "power2.out" }, time + 0.3)
    const last = index === lines.length - 1
    const typed = typeIn(timeline, splitChars(line), time + (indent > 0 ? 0.6 : 0.3), {
      every: 0.07,
      salt: index + 3,
      linger: last ? CARD_LINGER : 0.45,
      pause: SUMMARY_PAUSE,
    })
    time = typed.end + 0.45
  }
}

// 桁のリールを回す。最初は速く、終わりはゆっくりにして、札の 2 割だけ行き過ぎてから戻し、ピタッと止まって見えるようにする。
// 行き過ぎを back.out に任せないのは、行き過ぎが回る距離に比例して、札が何枚も空回りして見えるため。
// 左の桁から順に止める。止まった時刻を返す。
// 数字の幅ははじめから変えない。括弧は前の画面から、数字の幅の位置へまっすぐ運ばれてくる (handoff.ts の gate)。
const spinReels = (timeline: gsap.core.Timeline, reels: HTMLElement, at: number): number => {
  timeline.fromTo(reels, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.25, ease: "none" }, at)
  let end = at
  for (const [index, strip] of [...reels.querySelectorAll<HTMLElement>(".reel-strip")].entries()) {
    const step = strip.firstElementChild instanceof HTMLElement ? strip.firstElementChild.offsetHeight : 0
    const duration = 1.4 + index * 0.3
    timeline.fromTo(strip, { y: -(strip.children.length - 2) * step }, { y: step * 0.2, duration, ease: "power3.out" }, at)
    timeline.to(strip, { y: 0, duration: 0.3, ease: "back.out(3)" }, at + duration)
    end = Math.max(end, at + duration + 0.3)
  }
  return end
}

// リンクを書き終えてカーソルが離れたあと: 括弧を畳んで下線にし、文字を見出しの色に戻す。
// 表紙の年がリンクの色から黒に戻るのとそろえ、下線だけでリンクだと分かるようにする。
const settleLinks = (timeline: gsap.core.Timeline, links: readonly LinkParts[], at: number): void => {
  if (links.length === 0) return
  timeline.to(links.flatMap((link) => link.marks), { maxWidth: 0, duration: 0.6, ease: "power2.inOut" }, at)
  timeline.to(links.map((link) => link.caret), { "--view": 1, duration: 0.6, ease: "power2.inOut" }, at)
  timeline.to(links.map((link) => link.text), { "--linked": 0, duration: 1, ease: "power1.inOut" }, at)
}

// 画面が入ってくるときに 1 度だけ流す。スクロールの量に合わせて進めない (scrub にしない) のは、
// 指を止めたところで演出が途中のまま止まり、画面を下っている感じが出るため。
// handed は、前の画面から切り替えが運んでくる要素。ここで動かすと、運ばれてきたものと二重に出てくる。
export const buildTimeline = (section: HTMLElement, handed: readonly Element[] = []): gsap.core.Timeline => {
  const timeline = gsap.timeline({ paused: true, defaults: { ease: "power2.out", duration: 0.95 } })
  const skip = new Set(handed)
  const typist: Typist = { free: 0, last: null, links: [] }
  let at = 0
  for (const [order, element] of [...section.querySelectorAll<HTMLElement>("[data-a]")].entries()) {
    at = addMotion(timeline, element, at, skip, order, typist)
  }

  // 打ち込むリンクの中の数は数え上げない。打つ文字を数で書き換えると、1 文字ずつの箱が消える。
  for (const element of section.querySelectorAll<HTMLElement>("[data-count]")) {
    if (typist.links.some((link) => link.text.contains(element))) continue
    const target = Number(element.dataset.count)
    const counted = { value: 0 }
    timeline.to(
      counted,
      {
        value: target,
        duration: Math.max(1.4, at),
        ease: "power2.out",
        onUpdate: () => {
          element.textContent = num(counted.value)
        },
      },
      0.1,
    )
  }

  if (typist.last !== null) {
    const off = blinkOut(timeline, typist.last.parts.caret, typist.last.caretAt, 2)
    settleLinks(timeline, typist.links, off + 0.15)
  }

  const sequence = [...section.querySelectorAll<HTMLElement>('[data-a="typeseq"]')].filter((line) => !skip.has(line))
  if (sequence.length > 0) typeLines(timeline, sequence, 0.45)

  // 数字のリールは、止まるまでカーソルを点けたままにし、止まってから点滅させて消し、括弧を畳む。
  for (const reels of section.querySelectorAll<HTMLElement>("[data-reel]")) {
    const stopped = spinReels(timeline, reels, 0.1)
    const link = reels.closest<HTMLElement>(".br")
    if (link === null) continue
    timeline.set(link, { "--blink": 1 }, FIRST_FRAME)
    const off = blinkOut(timeline, link, stopped + 0.1, 2)
    timeline.to(link.querySelectorAll(":scope > .br-mark"), { maxWidth: 0, duration: 0.6, ease: "power2.inOut" }, off + 0.15)
    timeline.to(link, { "--view": 1, duration: 0.6, ease: "power2.inOut" }, off + 0.15)
  }

  const year = linkIn(section, "share")
  if (year !== null) {
    const caretAt = typeLink(timeline, year, 0.35, { every: 0.2, salt: 11 }).caret
    timeline.to(year.text, { "--linked": 0, duration: 1.2, ease: "power1.inOut" }, blinkOut(timeline, year.caret, caretAt, 3) + 0.15)
  }
  return timeline
}

// ページのカードを、画面の外から渦を巻くように寄せて、年のまわりを囲ませる。どのカードも同じ向きに回りながら近づく。
// 道筋は点を細かく打って近似する (キーフレームの配列は、最初の値を始まりの位置として扱う)。
const gatherTiles = (timeline: gsap.core.Timeline, section: HTMLElement, at: number): number => {
  const view = { width: window.innerWidth, height: window.innerHeight }
  const reach = Math.hypot(view.width, view.height) * 0.55
  const steps = 24
  let end = at
  for (const [index, tile] of [...section.querySelectorAll<HTMLElement>(".float-tile")].entries()) {
    const box = tile.getBoundingClientRect()
    const dx = box.left + box.width / 2 - view.width / 2
    const dy = box.top + box.height / 2 - view.height / 2
    const radius = Math.hypot(dx, dy)
    const angle = Math.atan2(dy, dx)
    const swirl = 1.2 + noise(index, 1) * 0.7
    const extra = reach * (0.85 + noise(index, 2) * 0.4)
    const tilt = (noise(index, 3) - 0.5) * 50
    const path = Array.from({ length: steps + 1 }, (_, step) => {
      const left = 1 - step / steps
      const r = radius + extra * left
      const a = angle - swirl * left
      return { x: Math.cos(a) * r - dx, y: Math.sin(a) * r - dy, rotation: tilt * left }
    })
    const begin = at + noise(index, 4) * 0.6
    const duration = 2.4 + noise(index, 6) * 1
    timeline.set(tile, { x: path[0]!.x, y: path[0]!.y, rotation: path[0]!.rotation, immediateRender: true }, 0)
    timeline.to(
      tile,
      {
        keyframes: {
          x: path.map((point) => point.x),
          y: path.map((point) => point.y),
          rotation: path.map((point) => point.rotation),
          easeEach: "none",
        },
        duration,
        ease: "power2.out",
      },
      begin,
    )
    end = Math.max(end, begin + duration)
  }
  return end
}

// 表紙: 年をゆっくり打ってリンクにする。打ち終わるころにページのカードが寄ってきて囲む。
// カーソルは何回か点滅して消え、そのあと年はリンクの色から黒へゆっくり戻る。
export const buildIntro = (section: HTMLElement): gsap.core.Timeline => {
  const timeline = gsap.timeline({ paused: true, defaults: { ease: "power2.out" } })
  timeline.from(section.querySelector(".intro-who"), { y: 22, autoAlpha: 0, duration: 0.9 }, 0.3)
  const year = linkIn(section, "intro")
  if (year === null) return timeline
  const times = typeLink(timeline, year, 0.7, { every: 0.26, salt: 3 })
  gatherTiles(timeline, section, times.typed - 0.2)
  timeline.from(section.querySelectorAll(".intro-lede, .scroll-hint"), { y: 16, autoAlpha: 0, duration: 0.9, stagger: 0.14 }, times.caret - 0.1)
  const off = blinkOut(timeline, year.caret, times.caret, 3)
  timeline.to(year.text, { "--linked": 0, duration: 1.4, ease: "power1.inOut" }, off + 0.15)
  return timeline
}
