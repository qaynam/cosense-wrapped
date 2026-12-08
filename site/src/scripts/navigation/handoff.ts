// 画面の切り替え。前の画面にあった要素を写した影 (ghost) を画面の上の層に置き、次の画面の要素の位置まで運ぶ。
// 運んでいるあいだに、次の画面をその組に合った形で見せていく。どの組も、前へ進む向きで作り、戻るときは逆に流す。
import { gsap } from "gsap"

import {
  type Box,
  between,
  clamp01,
  clearOf,
  diagonal,
  fromBottom,
  fromLeft,
  fromTop,
  lerp,
  rays,
  rows,
  type Size,
  shrinkInto,
  sweep,
} from "./shapes"

export interface Stage {
  readonly from: HTMLElement
  readonly to: HTMLElement
  readonly layer: HTMLElement
  readonly view: Size
  readonly phone: boolean
}

export interface Handoff {
  readonly timeline: gsap.core.Timeline
  // 次の画面の要素のうち、切り替えが運んでくるもの。画面の中の演出 (motion.ts) では動かさない。
  readonly handed: readonly Element[]
  // 前へ進むときに、次の画面の中の演出を始める時刻。
  readonly buildAt: number
}

type Make = (stage: Stage) => Handoff | null

// 0 ちょうどに置かないのは、逆に流して 0 に戻ったときに、置いた値が確実に元へ戻るようにするため。
export const FIRST = 0.001

// 動き出しはすぐで、着くところでゆっくりになる。押してから動くまでの遅れを感じさせないため。
const SETTLE = "power2.out"
const settle = gsap.parseEase(SETTLE)
const glide = gsap.parseEase("sine.inOut")

const SVG = "http://www.w3.org/2000/svg"

const boxOf = (element: Element): DOMRect => element.getBoundingClientRect()

const isShown = (element: Element): boolean => {
  const box = boxOf(element)
  return box.width > 0 && box.height > 0
}

// 狭い画面で隠している要素 (.extra) は大きさが 0 なので、ここで除く。
const shown = <T extends Element = HTMLElement>(root: ParentNode, selector: string): T[] =>
  [...root.querySelectorAll<T>(selector)].filter(isShown)

const first = (root: ParentNode, selector: string): HTMLElement | null => shown(root, selector)[0] ?? null

const center = (box: Box): { readonly x: number; readonly y: number } => ({
  x: box.left + box.width / 2,
  y: box.top + box.height / 2,
})

const innerOf = (section: HTMLElement): HTMLElement | null => section.querySelector<HTMLElement>(".slide-inner")

// 背景に散らした要素 (最初の画面のタイル、書いた文字の画面の行) は画面に付けて置いているので、中身から外す。
const contentOf = (section: HTMLElement): HTMLElement[] =>
  [...(innerOf(section)?.children ?? [])].filter(
    (element): element is HTMLElement => element instanceof HTMLElement && !element.matches(".float-field, .flow"),
  )

const themeOf = (section: HTMLElement): string => [...section.classList].find((name) => name.startsWith("theme-")) ?? ""

const zoomOf = (section: HTMLElement): number => Number.parseFloat(innerOf(section)?.style.zoom ?? "") || 1

const backgroundOf = (element: Element): string => getComputedStyle(element).backgroundColor

const colorOf = (element: Element): string => getComputedStyle(element).color

const fontPx = (element: Element, section: HTMLElement): number =>
  Number.parseFloat(getComputedStyle(element).fontSize) * zoomOf(section)

// 決まった並びの数。Math.random を使わないのは、録画するたびに同じ動きにしたいため。
const noise = (index: number, salt: number): number => {
  const value = Math.sin(index * 12.9898 + salt * 78.233) * 43_758.5453
  return value - Math.floor(value)
}

const spread = <T>(items: readonly T[], count: number): T[] =>
  count <= 0 || items.length === 0
    ? []
    : Array.from({ length: count }, (_, index) => items[Math.floor(((index + 0.5) * items.length) / count)]!)

const place = (element: HTMLElement | SVGElement, box: Box): void => {
  element.style.left = `${box.left}px`
  element.style.top = `${box.top}px`
  element.style.width = `${box.width}px`
  element.style.height = `${box.height}px`
}

const block = (layer: HTMLElement, box: Box, css = ""): HTMLElement => {
  const element = document.createElement("div")
  element.className = "ghost"
  element.style.cssText = css
  place(element, box)
  layer.append(element)
  return element
}

interface Copied {
  readonly holder: HTMLElement
  readonly face: HTMLElement
}

// 要素を写して層に置く。親の class でしか付かない見た目 (.list li など) は、context に親の class を渡して保つ。
// frame にすると、背景と角と影を外側の箱に移す。外側の箱の大きさを変えると、中身を残したまま別の形に変わっていくため。
const copy = (
  layer: HTMLElement,
  element: HTMLElement,
  section: HTMLElement,
  { context = "", frame = false }: { readonly context?: string; readonly frame?: boolean } = {},
): Copied => {
  const box = boxOf(element)
  const zoom = zoomOf(section)
  const computed = getComputedStyle(element)
  const holder = block(
    layer,
    box,
    frame
      ? `background:${computed.backgroundColor};border-radius:${computed.borderRadius};box-shadow:${computed.boxShadow};overflow:hidden`
      : "",
  )
  holder.classList.add("ghost-copy", ...`${themeOf(section)} ${context}`.split(" ").filter(Boolean))
  const face = element.cloneNode(true) as HTMLElement
  face.removeAttribute("id")
  face.style.cssText = [
    element.style.cssText,
    "position:static;margin:0;inset:auto;translate:none;transform:none;rotate:none;scale:none;clip-path:none",
    "opacity:1;visibility:visible;max-width:none;animation:none",
    `display:${computed.display === "inline" ? "block" : computed.display};flex-direction:${computed.flexDirection};gap:${computed.gap}`,
    `width:${box.width / zoom}px;height:${box.height / zoom}px;zoom:${zoom}`,
    `font-size:${computed.fontSize};font-weight:${computed.fontWeight};line-height:${computed.lineHeight};color:${computed.color}`,
    frame ? "background:transparent;box-shadow:none" : "",
  ].join(";")
  holder.append(face)
  return { holder, face }
}

interface Glyph {
  readonly element: HTMLElement
  readonly size: number
  readonly width: number
}

// 括弧 1 文字の影。size を大きめに取って縮めて使うのは、拡大して使うと文字がにじむため。
const glyph = (layer: HTMLElement, char: string, like: Element, section: HTMLElement, size = fontPx(like, section)): Glyph => {
  const computed = getComputedStyle(like)
  const element = document.createElement("span")
  element.className = "ghost ghost-glyph"
  element.textContent = char
  element.style.cssText = `left:0;top:0;font-family:${computed.fontFamily};font-size:${size}px;font-weight:${computed.fontWeight};font-stretch:${computed.getPropertyValue("font-stretch")};color:${computed.color}`
  layer.append(element)
  return { element, size, width: boxOf(element).width }
}

const pose = (target: Glyph, x: number, y: number, size: number): void => {
  target.element.style.transform = `translate(${x}px, ${y}px) scale(${size / target.size})`
}

// 画面を覆う大きさの括弧の文字の大きさ。狭い画面で高さに合わせると、括弧の太さで画面が埋まるので、幅でも抑える。
const tallBracket = (like: Element, section: HTMLElement, view: Size, ofHeight: number, ofWidth: number): number => {
  const ratio = boxOf(like).width / fontPx(like, section) || 0.35
  return Math.min(view.height * ofHeight, (view.width * ofWidth) / Math.max(ratio, 0.2))
}

interface Brackets {
  readonly open: HTMLElement
  readonly close: HTMLElement
  readonly text: HTMLElement
}

const bracketsIn = (section: HTMLElement): Brackets | null => {
  const intro = [...section.querySelectorAll<HTMLElement>(".intro-br")]
  if (intro.length === 2 && intro[0]!.parentElement !== null) {
    return { open: intro[0]!, close: intro[1]!, text: intro[0]!.parentElement }
  }
  const link = shown(section, ".br")[0]
  if (link === undefined) return null
  const part = (name: string): HTMLElement | null => link.querySelector<HTMLElement>(`:scope > .${name}`)
  const [open, text, close] = [part("br-open"), part("br-text"), part("br-close")]
  return open === null || text === null || close === null ? null : { open, close, text }
}

// 畳まれた括弧は幅が 0 なので、リンクの文字の両端から出てくるように置く。
const bracketStart = (marks: Brackets, side: "open" | "close", width: number, size: number) => {
  const mark = boxOf(marks[side])
  if (mark.width > 1) return { x: mark.left + (mark.width - width) / 2, y: center(mark).y - size / 2, folded: false }
  const text = boxOf(marks.text)
  return { x: side === "open" ? text.left - width : text.right, y: center(text).y - size / 2, folded: true }
}

const bracketEnd = (mark: HTMLElement, section: HTMLElement, width: number, size: number) => {
  const box = boxOf(mark)
  const endSize = fontPx(mark, section)
  return { x: box.left + (box.width - (width * endSize) / size) / 2, y: center(box).y - endSize / 2, size: endSize }
}

// 前の見出しを囲んでいた括弧を、次の見出しの括弧の位置まで運ぶ。運んだ括弧は handed として返す。
const carryBrackets = (timeline: gsap.core.Timeline, { from, to, layer }: Stage, at: number, duration: number): Element[] => {
  const source = bracketsIn(from)
  const target = bracketsIn(to)
  if (source === null || target === null || target.open.classList.contains("intro-br")) return []
  return (["open", "close"] as const).map((side) => {
    const ghost = glyph(layer, side === "open" ? "[" : "]", source[side], from)
    const start = bracketStart(source, side, ghost.width, ghost.size)
    const end = bracketEnd(target[side], to, ghost.width, ghost.size)
    gsap.set(ghost.element, { x: start.x, y: start.y, scale: 1, autoAlpha: start.folded ? 0 : 1 })
    timeline.set(source[side], { autoAlpha: 0 }, FIRST)
    timeline.set(target[side], { autoAlpha: 0 }, FIRST)
    if (start.folded) timeline.to(ghost.element, { autoAlpha: 1, duration: 0.18, ease: "none" }, at)
    timeline.to(ghost.element, { x: end.x, duration, ease: SETTLE }, at)
    timeline.to(
      ghost.element,
      { y: end.y, scale: end.size / ghost.size, color: colorOf(target[side]), duration, ease: "power2.inOut" },
      at,
    )
    timeline.set(target[side], { autoAlpha: 1 }, at + duration)
    timeline.set(ghost.element, { autoAlpha: 0 }, at + duration)
    return target[side]
  })
}

// 数を 1 つ動かし、その値から形を書き直す。最初の形はすぐに書くので、次の画面が一瞬だけ全部見えることはない。
const drive = (
  timeline: gsap.core.Timeline,
  at: number,
  duration: number,
  apply: (t: number) => void,
  ease = "none",
): void => {
  const state = { t: 0 }
  apply(0)
  timeline.to(state, { t: 1, duration, ease, onUpdate: () => apply(state.t) }, at)
}

const clip = (section: HTMLElement, value: string): void => {
  section.style.clipPath = value
}

const mask = (section: HTMLElement, value: string): void => {
  section.style.setProperty("mask-image", value)
  section.style.setProperty("-webkit-mask-image", value)
}

export const clearShapes = (section: HTMLElement): void => {
  for (const name of ["clip-path", "mask-image", "-webkit-mask-image"]) section.style.removeProperty(name)
}

// 次の画面を、覆い終わった時刻 at で前の画面と入れ替える。
const swap = (timeline: gsap.core.Timeline, { from, to }: Stage, at: number): void => {
  timeline.set(to, { autoAlpha: 0 }, FIRST)
  timeline.set(to, { autoAlpha: 1 }, at)
  timeline.set(from, { autoAlpha: 0 }, at)
}

// 次の画面の色の円を、いくつかの点から広げて画面を覆う。div を大きくすると重いので、1 枚の svg に描く。
const bubbles = (layer: HTMLElement, view: Size, points: readonly { x: number; y: number }[], color: string): SVGCircleElement[] => {
  const svg = document.createElementNS(SVG, "svg")
  svg.classList.add("ghost")
  place(svg, { left: 0, top: 0, width: view.width, height: view.height })
  layer.append(svg)
  return points.map((point) => {
    const circle = document.createElementNS(SVG, "circle")
    circle.setAttribute("cx", String(point.x))
    circle.setAttribute("cy", String(point.y))
    circle.setAttribute("r", "0")
    circle.setAttribute("fill", color)
    svg.append(circle)
    return circle
  })
}

const morph = (
  timeline: gsap.core.Timeline,
  ghost: Copied,
  target: Box,
  at: number,
  extra: gsap.TweenVars = {},
): void => {
  ghost.holder.style.overflow = "hidden"
  // 透明 (黒の透明) から色へ補間すると途中で灰色を通るので、同じ色の透明から始める。
  if (typeof extra.backgroundColor === "string" && getComputedStyle(ghost.holder).backgroundColor === "rgba(0, 0, 0, 0)") {
    ghost.holder.style.backgroundColor = clearOf(extra.backgroundColor)
  }
  timeline.to(
    ghost.holder,
    { left: target.left, top: target.top, width: target.width, height: target.height, duration: 0.95, ease: SETTLE, ...extra },
    at,
  )
  timeline.to(ghost.face, { autoAlpha: 0, duration: 0.35, ease: "power1.out" }, at + 0.15)
}

// 次の画面が下から上がってきて、前の画面に重なる。組を決めていないときにも使う。
const sheet = (stage: Stage): Handoff => {
  const { from, to } = stage
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2, boxShadow: "0 -24px 60px rgb(0 0 0 / 22%)" }, 0)
  timeline.fromTo(to, { yPercent: 100 }, { yPercent: 0, duration: 1.1, ease: SETTLE, immediateRender: false }, 0)
  timeline.to(from, { yPercent: -18, duration: 1.1, ease: SETTLE }, 0)
  timeline.to(contentOf(from), { autoAlpha: 0.2, duration: 0.6, ease: "power1.out" }, 0)
  const handed = carryBrackets(timeline, stage, 0.02, 1)
  return { timeline, handed, buildAt: 0.35 }
}

// 最初の画面 → 書いた文字: 年を囲む括弧が門のように左右へ開き、そのあいだから次の画面が見え、
// 開ききった括弧が戻ってきて大きな数字を囲む。
const gate: Make = (stage) => {
  const { from, to, layer, view } = stage
  const source = bracketsIn(from)
  const target = bracketsIn(to)
  if (source === null || target === null || !source.open.classList.contains("intro-br")) return null
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  const duration = 1.2
  const tall = tallBracket(source.open, from, view, 1.15, 0.24)
  const sides = (["open", "close"] as const).map((side) => {
    const ghost = glyph(layer, side === "open" ? "[" : "]", source[side], from, tall)
    const startSize = fontPx(source[side], from)
    const width = (ghost.width * startSize) / tall
    const start = boxOf(source[side])
    const end = bracketEnd(target[side], to, ghost.width, tall)
    return {
      side,
      ghost,
      start: { x: start.left + (start.width - width) / 2, y: center(start).y - startSize / 2, size: startSize },
      edge: { x: side === "open" ? -ghost.width * 0.3 : view.width - ghost.width * 0.7, y: (view.height - tall) / 2, size: tall },
      end,
      edgeLine: side === "open" ? start.left + (start.width + width) / 2 : start.left + (start.width - width) / 2,
    }
  })
  // 括弧のあいだは、真ん中の線から開いていく。年の数字の幅で始めると、数字が一度に次の画面の色で隠れてしまう。
  const middle = (sides[0]!.edgeLine + sides[1]!.edgeLine) / 2
  drive(timeline, 0, duration, (t) => {
    const out = settle(clamp01(t / 0.55))
    const back = glide(clamp01((t - 0.45) / 0.55))
    for (const side of sides) {
      const at = (key: "x" | "y" | "size"): number => lerp(lerp(side.start[key], side.edge[key], out), side.end[key], back)
      pose(side.ghost, at("x"), at("y"), at("size"))
    }
    clip(to, between(lerp(middle, 0, out), lerp(middle, view.width, out), view))
  })
  for (const side of sides) {
    timeline.set(source[side.side], { autoAlpha: 0 }, FIRST)
    timeline.set(target[side.side], { autoAlpha: 0 }, FIRST)
    timeline.to(side.ghost.element, { color: colorOf(target[side.side]), duration: 0.2, ease: "none" }, 0.08)
    timeline.set(target[side.side], { autoAlpha: 1 }, duration)
    timeline.set(side.ghost.element, { autoAlpha: 0 }, duration)
  }
  // ページのタイルは、開いていく括弧に押されて外へ散る。
  for (const tile of shown(from, ".float-tile")) {
    const spot = center(boxOf(tile))
    timeline.to(
      tile,
      { x: (spot.x - view.width / 2) * 0.5, y: (spot.y - view.height / 2) * 0.5, autoAlpha: 0, duration: 0.8, ease: SETTLE },
      0,
    )
  }
  timeline.to(contentOf(from), { autoAlpha: 0, duration: 0.35, ease: "power1.out" }, 0)
  return { timeline, handed: [target.open, target.close], buildAt: 0.45 }
}

// 書いた文字 → ページ: 画面ごと縮んで、次の画面のいちばん書いたページのタイルに収まる。
const intoTile: Make = ({ from, to, view }) => {
  const tile = first(to, ".tiles > li")
  const face = tile?.querySelector(".tile-link")
  if (tile === null || face === null || face === undefined) return null
  const box = boxOf(face)
  const timeline = gsap.timeline({ paused: true })
  timeline.set(from, { zIndex: 2 }, 0).set(to, { zIndex: 1 }, 0)
  drive(timeline, 0, 1.05, (t) => clip(from, shrinkInto(box, view, t, 4)), SETTLE)
  const mega = from.querySelector<HTMLElement>(".mega")
  if (mega !== null) {
    const spot = boxOf(mega)
    timeline.to(
      mega,
      {
        x: center(box).x - center(spot).x,
        y: center(box).y - center(spot).y,
        scale: Math.min(1, box.width / spot.width),
        duration: 1.05,
        ease: SETTLE,
      },
      0,
    )
  }
  timeline.to(
    contentOf(from).filter((element) => element !== mega),
    { autoAlpha: 0, duration: 0.35, ease: "power1.out" },
    0,
  )
  timeline.set(tile, { autoAlpha: 0 }, FIRST)
  timeline.to(tile, { autoAlpha: 1, duration: 0.3, ease: "none" }, 0.85)
  timeline.to(from, { autoAlpha: 0, duration: 0.3, ease: "none" }, 0.85)
  return { timeline, handed: [tile], buildAt: 0.15 }
}

// ページ → 書いた日: 暦のマスの形で次の画面の色が広がり、ページのタイルは縮んで、たくさん書いた日のマスに収まる。
const tilesToCells: Make = (stage) => {
  const { from, to, layer, view, phone } = stage
  const faces = shown(from, ".tiles .tile-link").slice(0, phone ? 4 : 8)
  const cells = [...to.querySelectorAll<HTMLElement>(".cell")]
  if (faces.length === 0 || cells.length === 0) return null
  const strong = cells.filter((cell) => cell.classList.contains("l4") && !cell.classList.contains("cell-top"))
  const top = to.querySelector<HTMLElement>(".cell-top") ?? strong[0] ?? cells[0]!
  const picks = [top, ...spread(strong, faces.length - 1)]
  const timeline = gsap.timeline({ paused: true })
  swap(timeline, stage, 0.8)

  const columns = phone ? 6 : 12
  const size = Math.ceil(view.width / columns)
  const origin = center(boxOf(faces[0]!))
  const far = Math.hypot(view.width, view.height)
  const color = backgroundOf(to)
  const squares: HTMLElement[] = []
  for (let row = 0; row * size < view.height; row++) {
    for (let column = 0; column < columns; column++) {
      const square = block(layer, { left: column * size, top: row * size, width: size + 1, height: size + 1 }, `background:${color}`)
      gsap.set(square, { scale: 0 })
      const distance = Math.hypot(column * size + size / 2 - origin.x, row * size + size / 2 - origin.y) / far
      timeline.to(square, { scale: 1, duration: 0.45, ease: "power2.out" }, 0.05 + distance * 0.32)
      squares.push(square)
    }
  }
  timeline.set(squares, { autoAlpha: 0 }, 0.82)

  for (const [index, face] of faces.entries()) {
    const target = boxOf(picks[index] ?? top)
    const start = boxOf(face)
    const ghost = copy(layer, face, from)
    ghost.holder.style.borderRadius = "4px"
    ghost.holder.style.overflow = "hidden"
    const fill = document.createElement("div")
    fill.className = "ghost-fill"
    fill.style.background = backgroundOf(picks[index] ?? top)
    fill.style.opacity = "0"
    ghost.holder.append(fill)
    const at = 0.04 + index * 0.03
    timeline.set(face, { autoAlpha: 0 }, FIRST)
    timeline.to(
      ghost.holder,
      {
        x: target.left - start.left,
        y: target.top - start.top,
        scaleX: target.width / start.width,
        scaleY: target.height / start.height,
        transformOrigin: "0 0",
        duration: 0.95,
        ease: SETTLE,
      },
      at,
    )
    timeline.to(fill, { opacity: 1, duration: 0.45, ease: "power1.in" }, at + 0.06)
    timeline.to(ghost.holder, { autoAlpha: 0, duration: 0.2, ease: "none" }, at + 0.96)
  }
  return { timeline, handed: [], buildAt: 0.72 }
}

// 書いた日 → 月と曜日: 書いた日のマスがばらけて、月ごと・曜日ごとの棒のところへ集まる。
const cellsToBars: Make = ({ from, to, layer, phone }) => {
  const cells = spread(shown(from, ".cell:not(.l0)"), phone ? 48 : 96)
  const months = [...to.querySelectorAll<HTMLElement>(".bars-12 .bar-fill")]
  const weekdays = [...to.querySelectorAll<HTMLElement>(".bars-7 .bar-fill")]
  if (cells.length === 0 || months.length === 0) return null
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  drive(timeline, 0.05, 0.95, (t) => clip(to, fromBottom(t)), SETTLE)
  for (const [index, cell] of cells.entries()) {
    const bar = index % 2 === 1 ? weekdays[Number(cell.dataset.weekday)] : months[Number(cell.dataset.month)]
    if (bar === undefined) continue
    const start = boxOf(cell)
    const target = boxOf(bar)
    const x = target.left + noise(index, 1) * Math.max(0, target.width - start.width)
    const y = target.bottom - start.height - noise(index, 2) * Math.max(0, target.height - start.height)
    const ghost = block(layer, start, `background:${backgroundOf(cell)};border-radius:2px`)
    timeline.set(cell, { autoAlpha: 0 }, FIRST)
    timeline.to(ghost, { x: x - start.left, y: y - start.top, duration: 0.85, ease: SETTLE }, 0.04 + noise(index, 3) * 0.16)
    timeline.to(ghost, { backgroundColor: backgroundOf(bar), duration: 0.5, ease: "none" }, 0.3)
    timeline.to(ghost, { autoAlpha: 0, duration: 0.3, ease: "none" }, 0.95)
  }
  return { timeline, handed: [], buildAt: 0.4 }
}

// 月と曜日 → 時刻: いちばん高い月の棒が時計の針になり、ひと回りしながら次の画面を見せていく。
const barToHand: Make = ({ from, to, layer }) => {
  const bar = first(from, ".bars-12 .bar-top .bar-fill") ?? first(from, ".bars-12 .bar-fill")
  const face = to.querySelector<SVGSVGElement>(".clock")
  const ring = to.querySelector(".clock circle")
  if (bar === null || face === null || ring === null) return null
  const unit = boxOf(face).width / 360
  const middle = center(boxOf(ring))
  const length = 150 * unit
  const width = Math.max(4, 8 * unit)
  const spoke = to.querySelector(".spoke-top")
  const hand = block(layer, boxOf(bar), `background:${backgroundOf(bar)};border-radius:${width / 2}px;transform-origin:50% 100%`)
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  timeline.set(bar, { autoAlpha: 0 }, FIRST)
  timeline.to(hand, { left: middle.x - width / 2, top: middle.y - length, width, height: length, duration: 0.42, ease: SETTLE }, 0)
  drive(
    timeline,
    0.34,
    0.74,
    (t) => {
      hand.style.rotate = `${t * 360}deg`
      mask(to, sweep(t * 360, middle))
    },
    "sine.inOut",
  )
  if (spoke !== null) timeline.to(hand, { backgroundColor: getComputedStyle(spoke).stroke, duration: 0.5, ease: "none" }, 0.45)
  timeline.to(hand, { autoAlpha: 0, duration: 0.25, ease: "none" }, 1)
  return { timeline, handed: [], buildAt: 0.55 }
}

// 時刻 → 話題: 時計の目盛りが画面の端まで伸び、太くなってすき間を埋め、次の画面になる。
const spokesToRays: Make = (stage) => {
  const { from, to } = stage
  const ring = from.querySelector(".clock circle")
  if (ring === null) return null
  const middle = center(boxOf(ring))
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  // 細い筋から始めるのは、押してすぐに目盛りの延長が見えるようにするため。
  drive(timeline, 0, 1.15, (t) => mask(to, rays(lerp(0.8, 15, t), middle)), "power2.in")
  const handed = carryBrackets(timeline, stage, 0.05, 1)
  timeline.to(contentOf(from), { autoAlpha: 0, duration: 0.5, ease: "power1.in" }, 0.45)
  return { timeline, handed, buildAt: 0.45 }
}

// 話題 → リンク: 話題の札が飛んで、つながりの図の点になる。点のところから次の画面の色がにじんで広がる。
const chipsToNodes: Make = (stage) => {
  const { from, to, layer, view } = stage
  const chips = shown(from, ".chips .chip")
  const nodes = [...to.querySelectorAll<SVGRectElement>(".graph .node")]
  if (chips.length === 0 || nodes.length === 0) return null
  const timeline = gsap.timeline({ paused: true })
  swap(timeline, stage, 0.85)
  const reach = Math.hypot(view.width, view.height) * 0.75
  const circles = bubbles(layer, view, nodes.map((node) => center(boxOf(node))), backgroundOf(to))
  for (const [index, circle] of circles.entries()) {
    timeline.to(circle, { attr: { r: reach }, duration: 0.7, ease: "power1.in" }, 0.18 + index * 0.02)
  }
  for (const [index, chip] of chips.slice(0, nodes.length).entries()) {
    const node = nodes[index]!
    const ghost = copy(layer, chip, from)
    timeline.set(chip, { autoAlpha: 0 }, FIRST)
    morph(timeline, ghost, boxOf(node), 0.03 + index * 0.025, { backgroundColor: getComputedStyle(node).fill, borderRadius: 3 })
    timeline.to(ghost.holder, { autoAlpha: 0, duration: 0.2, ease: "none" }, 1.05)
  }
  timeline.set(nodes, { autoAlpha: 0 }, FIRST)
  timeline.set(nodes, { autoAlpha: 1 }, 1.05)
  return { timeline, handed: nodes, buildAt: 0.8 }
}

// リンク → 読まれた: 真ん中のページのカードが、次の画面の見出しのページ名に縮んで重なる。次の画面は右から入る。
const cardToHeadline: Make = (stage) => {
  const { from, to, layer } = stage
  const card = first(from, ".graph-center")
  const headline = first(to, ".headline")
  if (card === null || headline === null) return null
  const target = boxOf(headline.querySelector(".br-text") ?? headline)
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2, boxShadow: "-24px 0 60px rgb(0 0 0 / 18%)" }, 0)
  timeline.fromTo(to, { xPercent: 100 }, { xPercent: 0, duration: 1.1, ease: SETTLE, immediateRender: false }, 0)
  timeline.to(from, { xPercent: -24, duration: 1.1, ease: SETTLE }, 0)
  timeline.to(contentOf(from), { autoAlpha: 0.25, duration: 0.6, ease: "power1.out" }, 0)
  const ghost = copy(layer, card, from, { frame: true })
  timeline.set(card, { autoAlpha: 0 }, FIRST)
  morph(timeline, ghost, target, 0.02, {
    duration: 1,
    backgroundColor: clearOf(backgroundOf(card)),
    boxShadow: "rgba(0, 0, 0, 0) 0px 0px 0px 0px",
  })
  timeline.to(ghost.holder, { autoAlpha: 0, duration: 0.35, ease: "none" }, 0.7)
  const handed = carryBrackets(timeline, stage, 0.05, 1)
  return { timeline, handed, buildAt: 0.3 }
}

// 読まれた → 議論: 並んだページの行が、次の画面のカードの書き込みの行になる。次の画面は、上の行から順に書かれていくように見える。
const rowsToLines: Make = ({ from, to, layer, view, phone }) => {
  const items = shown(from, ".list li").slice(0, phone ? 3 : 4)
  const lines = shown(to, ".telomere li i")
  if (items.length === 0 || lines.length === 0) return null
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  const count = phone ? 8 : 10
  drive(timeline, 0, 1.05, (t) =>
    clip(to, rows(Array.from({ length: count }, (_, row) => settle(clamp01((t - row * 0.04) / 0.62))), view)),
  )
  for (const [index, item] of items.entries()) {
    const line = lines[Math.min(index, lines.length - 1)]!
    const ghost = copy(layer, item, from, { context: "list" })
    timeline.set(item, { autoAlpha: 0 }, FIRST)
    morph(timeline, ghost, boxOf(line), 0.04 + index * 0.05, { backgroundColor: backgroundOf(line), borderRadius: 4 })
    timeline.to(ghost.holder, { autoAlpha: 0, duration: 0.25, ease: "none" }, 1)
  }
  return { timeline, handed: [], buildAt: 0.35 }
}

// 議論 → スクリプト: 見出しのリンクの横にあったカーソルが画面の高さまで伸び、左から右へ走って、コードの画面を書き出す。
const caretSweep: Make = ({ from, to, layer, view }) => {
  const marks = bracketsIn(from)
  const text = marks?.text ?? first(from, ".headline")
  if (text === null) return null
  const start = boxOf(text)
  const color = marks === null ? colorOf(text) : colorOf(marks.open)
  const nextMarks = bracketsIn(to)
  const caret = block(
    layer,
    { left: start.right + 2, top: start.top + start.height * 0.1, width: Math.max(3, start.height * 0.07), height: start.height * 0.8 },
    `background:${color};border-radius:2px`,
  )
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  timeline.to(caret, { left: -3, top: 0, width: 6, height: view.height, duration: 0.32, ease: SETTLE }, 0)
  drive(
    timeline,
    0.26,
    0.82,
    (t) => {
      const x = t * (view.width + 8)
      caret.style.transform = `translateX(${x}px)`
      clip(to, fromLeft(x, view))
    },
    "sine.inOut",
  )
  if (nextMarks !== null) timeline.to(caret, { backgroundColor: colorOf(nextMarks.open), duration: 0.5, ease: "none" }, 0.3)
  timeline.to(caret, { autoAlpha: 0, duration: 0.2, ease: "none" }, 1.02)
  return { timeline, handed: [], buildAt: 0.42 }
}

// スクリプト → プロジェクト: コードの行が、プロジェクトごとの横の棒になる。次の画面は上から下へ降りてくる。
const linesToBars: Make = ({ from, to, layer }) => {
  const lines = shown(from, ".codeblock li").filter((line) => !line.classList.contains("code-comment"))
  const fills = shown(to, ".hbars .hbar-fill")
  if (lines.length === 0 || fills.length === 0) return null
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  drive(timeline, 0, 1, (t) => clip(to, fromTop(t)), SETTLE)
  for (const [index, line] of lines.slice(0, fills.length).entries()) {
    const fill = fills[index]!
    const ghost = copy(layer, line, from, { context: "codeblock" })
    timeline.set(line, { autoAlpha: 0 }, FIRST)
    morph(timeline, ghost, boxOf(fill), 0.04 + index * 0.05, { backgroundColor: backgroundOf(fill), borderRadius: 7 })
    timeline.to(ghost.holder, { autoAlpha: 0, duration: 0.25, ease: "none" }, 1)
  }
  return { timeline, handed: [], buildAt: 0.35 }
}

// プロジェクト → 記法: 横の棒が、字下げの深さの棒と、記法の表の罫線になる。次の画面は斜めに入る。
const barsToIndents: Make = ({ from, to, layer, view }) => {
  const bars = shown(from, ".hbars .hbar-fill")
  const indents = shown(to, ".indents .hbar-fill").map(boxOf)
  const rules = shown(to, ".n-rows li").map((row): Box => {
    const box = boxOf(row)
    return { left: box.left, top: box.bottom - 2, width: box.width, height: 2 }
  })
  const targets = [...indents, ...rules]
  if (bars.length === 0 || targets.length === 0) return null
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  drive(timeline, 0, 1.05, (t) => clip(to, diagonal(t, view)), SETTLE)
  for (const [index, bar] of bars.entries()) {
    const target = targets[index % targets.length]!
    const ghost = block(layer, boxOf(bar), `background:${backgroundOf(bar)};border-radius:7px`)
    timeline.set(bar, { autoAlpha: 0 }, FIRST)
    timeline.to(
      ghost,
      { left: target.left, top: target.top, width: target.width, height: target.height, duration: 0.95, ease: SETTLE },
      0.03 + index * 0.04,
    )
    timeline.to(ghost, { autoAlpha: 0, duration: 0.25, ease: "none" }, 1)
  }
  return { timeline, handed: [], buildAt: 0.35 }
}

// 記法 → 一行: 記法の 2 枚のカードが、形を変えながら一行の 3 枚のカードになる。
const cardsToCards: Make = ({ from, to, layer }) => {
  const sources = shown(from, ".notation .card")
  const targets = shown(to, ".line-card")
  if (sources.length === 0 || targets.length === 0) return null
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  timeline.fromTo(to, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.6, ease: "power1.out", immediateRender: false }, 0.15)
  timeline.to(contentOf(from), { autoAlpha: 0, duration: 0.3, ease: "power1.out" }, 0)
  for (const [index, card] of targets.entries()) {
    const ghost = copy(layer, sources[Math.min(index, sources.length - 1)]!, from, { frame: true })
    morph(timeline, ghost, boxOf(card), 0.05 + index * 0.06)
    timeline.to(ghost.holder, { autoAlpha: 0, duration: 0.3, ease: "none" }, 0.85 + index * 0.03)
  }
  timeline.set(targets, { autoAlpha: 0 }, FIRST)
  timeline.to(targets, { autoAlpha: 1, duration: 0.3, ease: "none", stagger: 0.03 }, 0.8)
  return { timeline, handed: targets, buildAt: 0.35 }
}

// 一行 → 人: 一行のカードが丸く縮んで、一緒に書いた人の丸になる。丸のところから次の画面の色が広がる。
const cardsToFaces: Make = (stage) => {
  const { from, to, layer, view } = stage
  const sources = shown(from, ".line-card")
  const icons = shown(to, ".people li .icon")
  const people = icons.map((icon) => icon.closest("li")).filter((item): item is HTMLLIElement => item !== null)
  if (sources.length === 0 || icons.length === 0) return null
  const timeline = gsap.timeline({ paused: true })
  swap(timeline, stage, 0.85)
  const reach = Math.hypot(view.width, view.height) * 0.75
  const circles = bubbles(layer, view, icons.map((icon) => center(boxOf(icon))), backgroundOf(to))
  for (const [index, circle] of circles.entries()) {
    timeline.to(circle, { attr: { r: reach }, duration: 0.7, ease: "power1.in" }, 0.15 + index * 0.03)
  }
  for (const [index, icon] of icons.entries()) {
    const target = boxOf(icon)
    const ghost = copy(layer, sources[index % sources.length]!, from, { frame: true })
    morph(timeline, ghost, target, 0.03 + index * 0.04, { borderRadius: target.width / 2, backgroundColor: backgroundOf(icon) })
    timeline.to(ghost.holder, { autoAlpha: 0, duration: 0.25, ease: "none" }, 1)
  }
  timeline.to(contentOf(from), { autoAlpha: 0, duration: 0.3, ease: "power1.out" }, 0)
  timeline.set(people, { autoAlpha: 0 }, FIRST)
  timeline.to(people, { autoAlpha: 1, duration: 0.3, ease: "none", stagger: 0.04 }, 0.95)
  return { timeline, handed: people, buildAt: 0.8 }
}

// 人 → まとめ: 最初の画面で開いた括弧が、画面の両端から閉じてきて 1 年を囲み、まとめのカードの両脇で開く。
const closeBrackets: Make = (stage) => {
  const { from, to, layer, view } = stage
  const card = first(to, ".summary")
  const like = bracketsIn(from)?.open ?? first(from, ".headline")
  if (card === null || like === null) return null
  const timeline = gsap.timeline({ paused: true })
  swap(timeline, stage, 0.55)
  const half = view.width / 2
  const color = backgroundOf(to)
  const left = block(layer, { left: 0, top: 0, width: half + 1, height: view.height }, `background:${color}`)
  const right = block(layer, { left: half - 1, top: 0, width: half + 1, height: view.height }, `background:${color}`)
  const tall = tallBracket(like, from, view, 0.7, 0.16)
  // 括弧は次の画面の色の板に乗って入ってくるので、はじめから次の画面の括弧の色にする。同じ色だと見えない。
  const nextColor = getComputedStyle(to).getPropertyValue("--br").trim() || colorOf(to)
  const open = glyph(layer, "[", like, from, tall)
  const close = glyph(layer, "]", like, from, tall)
  for (const mark of [open, close]) mark.element.style.color = nextColor
  const target = boxOf(card)
  const endSize = target.height * 1.08
  drive(timeline, 0, 1.15, (t) => {
    const shut = settle(clamp01(t / 0.48))
    const part = settle(clamp01((t - 0.5) / 0.5))
    const leftEdge = lerp(lerp(0, half, shut), target.left, part)
    const rightEdge = lerp(lerp(view.width, half, shut), target.right, part)
    left.style.transform = `translateX(${leftEdge - half - 1}px)`
    right.style.transform = `translateX(${rightEdge - half + 1}px)`
    const size = lerp(tall, endSize, part)
    const y = lerp((view.height - tall) / 2, center(target).y - endSize / 2, part)
    pose(open, leftEdge - (open.width * size) / tall, y, size)
    pose(close, rightEdge, y, size)
  })
  timeline.to([left, right, open.element, close.element], { autoAlpha: 0, duration: 0.25, ease: "none" }, 1)
  timeline.to(contentOf(from), { autoAlpha: 0, duration: 0.4, ease: "power1.out" }, 0.1)
  return { timeline, handed: [], buildAt: 0.5 }
}

// まとめ → 画像: まとめのカードが、保存する画像の見本の大きさまで形を変える。
const cardToCanvas: Make = ({ from, to, layer }) => {
  const card = first(from, ".summary")
  const canvas = first(to, ".share-preview canvas")
  const figure = canvas?.closest("figure")
  if (card === null || canvas === null || figure === null || figure === undefined) return null
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  timeline.fromTo(to, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.6, ease: "power1.out", immediateRender: false }, 0.1)
  const ghost = copy(layer, card, from, { frame: true })
  timeline.set(card, { autoAlpha: 0 }, FIRST)
  // 保存する画像の地はリンクの青なので、白いカードを青に変えながら運び、画像に重ねて消す。
  const ground = getComputedStyle(to).getPropertyValue("--link").trim() || backgroundOf(to)
  morph(timeline, ghost, boxOf(canvas), 0.02, {
    duration: 1,
    borderRadius: 8,
    backgroundColor: ground,
    boxShadow: "rgba(0, 0, 0, 0.45) 0px 18px 50px 0px",
  })
  timeline.set(figure, { autoAlpha: 0 }, FIRST)
  timeline.to(figure, { autoAlpha: 1, duration: 0.3, ease: "none" }, 0.8)
  timeline.to(ghost.holder, { autoAlpha: 0, duration: 0.3, ease: "none" }, 0.85)
  return { timeline, handed: [figure], buildAt: 0.4 }
}

const PAIRS: Readonly<Record<string, Make>> = {
  "intro>chars": gate,
  "chars>pages": intoTile,
  "pages>calendar": tilesToCells,
  "calendar>rhythm": cellsToBars,
  "rhythm>hours": barToHand,
  "hours>topics": spokesToRays,
  "topics>linked": chipsToNodes,
  "linked>viewed": cardToHeadline,
  "viewed>discussions": rowsToLines,
  "discussions>scripts": caretSweep,
  "scripts>projects": linesToBars,
  "projects>notation": barsToIndents,
  "notation>lines": cardsToCards,
  "lines>people": cardsToFaces,
  "people>summary": closeBrackets,
  "summary>share": cardToCanvas,
}

// 組を決めていない 2 枚 (画面が省かれて隣り合ったときや、最初に戻るとき) は、括弧を運んで下から重ねる。
export const handoff = (stage: Stage): Handoff => PAIRS[`${stage.from.id}>${stage.to.id}`]?.(stage) ?? sheet(stage)
