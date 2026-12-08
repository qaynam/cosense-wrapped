// 画面の切り替え。前の画面にあった要素を写した影 (ghost) を画面の上の層に置き、次の画面の要素の位置まで運ぶ。
// 運んでいるあいだに、次の画面をその組に合った形で見せていく。どの組も、前へ進む向きで作り、戻るときは逆に流す。
import { gsap } from "gsap"

import { type Box, between, clamp01, clearOf, columns, fromLeft, fromTop, lerp, rays, rows, type Size, shrinkInto } from "./shapes"
import { splitChars, typeIn, typeOut } from "./typing"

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

// 背景に散らした要素 (最初の画面のタイル、書いた文字の画面の行、話題の画面の名前) は画面に付けて置いているので、中身から外す。
const contentOf = (section: HTMLElement): HTMLElement[] =>
  [...(innerOf(section)?.children ?? [])].filter(
    (element): element is HTMLElement => element instanceof HTMLElement && !element.matches(".float-field, .flow, .drift"),
  )

const themeOf = (section: HTMLElement): string => [...section.classList].find((name) => name.startsWith("theme-")) ?? ""

const zoomOf = (section: HTMLElement): number => Number.parseFloat(innerOf(section)?.style.zoom ?? "") || 1

const backgroundOf = (element: Element): string => getComputedStyle(element).backgroundColor

const colorOf = (element: Element): string => getComputedStyle(element).color

const fontPx = (element: Element, section: HTMLElement): number =>
  Number.parseFloat(getComputedStyle(element).fontSize) * zoomOf(section)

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
// 写しの中の要素に、元の要素の文字と並べ方を書き込む。画面の id で決めている見た目 (#viewed の一覧など) は、
// 画面の外に置いた写しには効かないため。
const BAKED = [
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "letter-spacing",
  "color",
  "display",
  "grid-template-columns",
  "align-items",
  "justify-content",
  "column-gap",
  "row-gap",
  "margin",
  "padding",
  "text-align",
  "white-space",
] as const

const bake = (original: Element, face: Element): void => {
  const sources = [...original.querySelectorAll("*")]
  const targets = [...face.querySelectorAll("*")]
  for (const [index, source] of sources.entries()) {
    const target = targets[index]
    if (!(target instanceof HTMLElement || target instanceof SVGElement)) continue
    const computed = getComputedStyle(source)
    for (const property of BAKED) target.style.setProperty(property, computed.getPropertyValue(property))
  }
}

const copy = (
  layer: HTMLElement,
  element: HTMLElement,
  section: HTMLElement,
  {
    context = "",
    frame = false,
    exact = false,
  }: { readonly context?: string; readonly frame?: boolean; readonly exact?: boolean } = {},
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
    exact ? `grid-template-columns:${computed.gridTemplateColumns};align-items:${computed.alignItems};padding:${computed.padding}` : "",
    `width:${box.width / zoom}px;height:${box.height / zoom}px;zoom:${zoom}`,
    `font-size:${computed.fontSize};font-weight:${computed.fontWeight};line-height:${computed.lineHeight};color:${computed.color}`,
    frame ? "background:transparent;box-shadow:none" : "",
  ].join(";")
  if (exact) bake(element, face)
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
  const year = section.querySelector<HTMLElement>(".intro-text")
  if (intro.length === 2 && year !== null) return { open: intro[0]!, close: intro[1]!, text: year }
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

// 最初の画面 → 書いた文字: 年を囲む括弧は、次の画面の数字を囲む位置へまっすぐ運ぶ (寄ってから広がる、のように行き来させない)。
// 運ぶあいだに、括弧の中の年は後ろから 1 文字ずつ消えてカーソルだけになり (「[|]」)、着いたところで数字が回り出す
// (motion.ts のリール)。背景は、年のところから左右へ開いて次の画面になる。
const gate: Make = (stage) => {
  const { from, to, layer, view } = stage
  const source = bracketsIn(from)
  const target = bracketsIn(to)
  const reels = to.querySelector<HTMLElement>(".mega [data-reel]")
  const caret = to.querySelector<HTMLElement>(".mega .reel-caret")
  if (source === null || target === null || reels === null || caret === null) return null
  if (!source.open.classList.contains("intro-br")) return null
  const yearText = source.text.textContent?.trim() ?? ""
  const yearBox = boxOf(source.text)

  const duration = 1.1
  const startSize = fontPx(source.open, from)
  const endSize = fontPx(target.open, to)
  const marks = (["open", "close"] as const).map((side) => {
    const ghost = glyph(layer, side === "open" ? "[" : "]", target[side], to, endSize)
    ghost.element.style.color = colorOf(source[side])
    const width = (size: number): number => (ghost.width * size) / ghost.size
    const [start, end] = [boxOf(source[side]), boxOf(target[side])]
    return {
      side,
      ghost,
      start: { x: start.left + (start.width - width(startSize)) / 2, y: center(start).y - startSize / 2 },
      end: { x: end.left + (end.width - width(endSize)) / 2, y: center(end).y - endSize / 2 },
    }
  })

  // 年の影は、開き括弧の右に付いたまま運ぶ。文字の大きさは括弧と同じ割合で変える。
  const textSize = fontPx(source.text, from)
  const typed = glyph(layer, yearText, source.text, from, textSize)
  const widths = [...yearText].map((_, count) => {
    typed.element.textContent = yearText.slice(0, count)
    return boxOf(typed.element).width
  })
  widths.push(typed.width)
  typed.element.textContent = yearText
  const textEnd = boxOf(target.text)
  const year = { x: yearBox.left, y: center(yearBox).y - textSize / 2 }
  const land = { x: textEnd.left, y: center(textEnd).y - (textSize * endSize) / startSize / 2 }

  const caretColor = getComputedStyle(caret).backgroundColor
  const cursor = block(layer, { left: 0, top: 0, width: 1, height: 1 }, `background:${caretColor}`)
  const middle = center(yearBox).x

  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  timeline.set(source.text, { autoAlpha: 0 }, FIRST)
  timeline.set(from.querySelector(".intro-caret"), { autoAlpha: 0 }, FIRST)
  for (const side of ["open", "close"] as const) timeline.set(target[side], { autoAlpha: 0 }, FIRST)
  timeline.set(caret, { autoAlpha: 0 }, FIRST)

  drive(timeline, 0, duration, (t) => {
    const move = settle(clamp01(t / 0.92))
    const size = lerp(startSize, endSize, move)
    for (const mark of marks) pose(mark.ghost, lerp(mark.start.x, mark.end.x, move), lerp(mark.start.y, mark.end.y, move), size)
    // 年を消すあいだも括弧は動きを止めない。消えた文字の分は、括弧のあいだが空いていく。
    const left = Math.round(yearText.length * (1 - clamp01((t - 0.04) / 0.42)))
    const scale = size / startSize
    const x = lerp(year.x, land.x, move)
    const y = lerp(year.y, land.y, move)
    typed.element.textContent = yearText.slice(0, left)
    pose(typed, x, y, textSize * scale)
    const height = textSize * scale * 0.72
    place(cursor, {
      left: x + (widths[left]! + textSize * 0.03) * scale,
      top: y + (textSize * scale - height) / 2,
      width: Math.max(2, textSize * scale * 0.05),
      height,
    })
    cursor.style.opacity = String(clamp01(t / 0.06) * (1 - clamp01((t - 0.86) / 0.14)))
    const out = settle(clamp01(t / 0.9))
    clip(to, between(lerp(middle, 0, out), lerp(middle, view.width, out), view))
  })
  // 括弧と文字の色は、背景が開き始めるのと同時に、次の画面の色へ短く切り替える。ゆっくり変えると、途中の灰色が見える。
  for (const mark of marks) timeline.to(mark.ghost.element, { color: colorOf(target[mark.side]), duration: 0.2, ease: "none" }, 0.06)
  timeline.to(typed.element, { color: colorOf(target.text), duration: 0.2, ease: "none" }, 0.06)
  for (const side of ["open", "close"] as const) timeline.set(target[side], { autoAlpha: 1 }, duration)
  timeline.set(caret, { autoAlpha: 1 }, duration)
  timeline.set([...marks.map((mark) => mark.ghost.element), typed.element, cursor], { autoAlpha: 0 }, duration)

  // ページのタイルは、開いていく背景に押されて外へ散る。
  for (const tile of shown(from, ".float-tile")) {
    const spot = center(boxOf(tile))
    timeline.to(
      tile,
      { x: (spot.x - view.width / 2) * 0.5, y: (spot.y - view.height / 2) * 0.5, autoAlpha: 0, duration: 0.8, ease: SETTLE },
      0,
    )
  }
  timeline.to(contentOf(from), { autoAlpha: 0, duration: 0.35, ease: "power1.out" }, 0)
  return { timeline, handed: [target.open, target.close, target.text], buildAt: duration - 0.15 }
}

// 書いた文字 → ページ: 青い画面が細い帯に縮んで次の画面の見出しにかぶさり、帯が左からはがれて、灰色の地と見出しが出てくる。
const bandWipe: Make = ({ from, to, view }) => {
  const title = first(to, ".headline")
  if (title === null) return null
  const text = boxOf(title)
  const pad = Math.min(16, fontPx(title, to) * 0.25)
  const band = { left: text.left - pad, top: text.top - pad / 2, right: text.right + pad, bottom: text.bottom + pad / 2 }
  const peel = gsap.parseEase("power2.inOut")
  const timeline = gsap.timeline({ paused: true })
  timeline.set(from, { zIndex: 2 }, 0).set(to, { zIndex: 1 }, 0)
  drive(timeline, 0, 1.2, (t) => {
    const left = lerp(band.left, band.right, peel(clamp01((t - 0.58) / 0.42)))
    const box = { left, top: band.top, width: band.right - left, height: band.bottom - band.top }
    clip(from, shrinkInto(box, view, settle(clamp01(t / 0.5)), 0))
  })
  timeline.to(
    [innerOf(from), from.querySelector(".flow")].filter((element) => element !== null),
    { autoAlpha: 0, duration: 0.3, ease: "power1.out" },
    0,
  )
  return { timeline, handed: [title], buildAt: 0.25 }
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

// 書いた日 → 月と曜日: 12 か月の柱が、左の月から順に下から伸びて、次の画面になる。
const monthColumns: Make = (stage) => {
  const { to, view } = stage
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  drive(
    timeline,
    0,
    1.15,
    (t) => clip(to, columns(Array.from({ length: 12 }, (_, month) => settle(clamp01((t - month * 0.04) / 0.7))), view)),
    "none",
  )
  const handed = carryBrackets(timeline, stage, 0.05, 1)
  return { timeline, handed, buildAt: 0.45 }
}

// 月と曜日 → 時刻: 一番長かった月の棒が丸まって時計の輪になる。時間帯の棒は、そこから弾むように伸びる (motion.ts の sprout)。
const barToRing: Make = ({ from, to, layer, view }) => {
  const bar = first(from, ".bars-12 .bar-top .bar-fill") ?? first(from, ".bars-12 .bar-fill")
  const face = to.querySelector<SVGSVGElement>(".clock")
  const ring = to.querySelector(".clock circle")
  if (bar === null || face === null || ring === null) return null
  const thick = Math.max(4, (8 * boxOf(face).width) / 360)
  const color = backgroundOf(bar)
  const target = boxOf(ring)
  const ghost = block(layer, boxOf(bar), `background:${color};border:0 solid ${color};box-sizing:border-box;border-radius:4px`)
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  timeline.set(bar, { autoAlpha: 0 }, FIRST)
  timeline.to(contentOf(from), { autoAlpha: 0, duration: 0.3, ease: "power1.out" }, 0)
  // 次の画面の地は、棒のところから左右へ開く。2 枚を重ねて薄めると、2 つの色が混ざった濁った色が見える。
  const barX = center(boxOf(bar)).x
  drive(timeline, 0, 0.9, (t) => clip(to, between(lerp(barX, 0, t), lerp(barX, view.width, t), view)), SETTLE)
  timeline.to(
    ghost,
    { left: target.left, top: target.top, width: target.width, height: target.height, borderRadius: "50%", duration: 0.85, ease: SETTLE },
    0,
  )
  timeline.to(ghost, { borderWidth: thick, backgroundColor: clearOf(color), duration: 0.5, ease: "power2.inOut" }, 0.3)
  timeline.to(ghost, { autoAlpha: 0, duration: 0.35, ease: "power1.in" }, 0.85)
  return { timeline, handed: [], buildAt: 0.6 }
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
  const nodes = [...to.querySelectorAll<HTMLElement>(".graph .node")]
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
    morph(timeline, ghost, boxOf(node), 0.03 + index * 0.025, { backgroundColor: backgroundOf(node), borderRadius: getComputedStyle(node).borderRadius })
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

// 読まれた → 議論: 読まれたページの一覧の文字が、後ろから 1 文字ずつ消える。そのあと、次の画面の一覧の文字が、
// 左から 1 文字ずつ打たれて出てくる。次の画面は、上の行から順に書かれていくように見える。
// 行の写しは画面の上の層に置くので、次の画面を切り抜いているあいだも、消す・打つところは隠れない。
const rowsRetyped: Make = ({ from, to, layer, view, phone }) => {
  const items = shown(from, ".list li")
  const targets = shown(to, ".discuss .list li")
  if (items.length === 0 || targets.length === 0) return null
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  const count = phone ? 8 : 10
  drive(timeline, 0, 1.05, (t) =>
    clip(to, rows(Array.from({ length: count }, (_, row) => settle(clamp01((t - row * 0.04) / 0.62))), view)),
  )
  let erased = 0
  for (const [index, item] of items.entries()) {
    const ghost = copy(layer, item, from, { context: item.parentElement?.className ?? "list", exact: true })
    timeline.set(item, { autoAlpha: 0 }, FIRST)
    const chars = splitChars(ghost.face)
    erased = Math.max(erased, typeOut(timeline, chars, 0.02 + index * 0.03, { every: 0.4 / Math.max(chars.length, 1), salt: index }).end)
    timeline.set(ghost.holder, { autoAlpha: 0 }, erased + 0.02)
  }
  for (const [index, target] of targets.entries()) {
    const ghost = copy(layer, target, to, { context: target.parentElement?.className ?? "list", exact: true })
    const chars = splitChars(ghost.face)
    const typed = typeIn(timeline, chars, 0.44 + index * 0.04, { every: 0.5 / Math.max(chars.length, 1), salt: index + 7, linger: 0 })
    timeline.set(target, { autoAlpha: 0 }, FIRST)
    timeline.set(target, { autoAlpha: 1 }, Math.max(typed.end, 1.05))
    timeline.set(ghost.holder, { autoAlpha: 0 }, Math.max(typed.end, 1.05))
  }
  return { timeline, handed: targets, buildAt: 0.35 }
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
// 運んだ棒は、次の画面でもう一度伸ばさない。行の名前と数だけを、棒が着いたところで出す。
const linesToBars: Make = ({ from, to, layer }) => {
  const lines = shown(from, ".codeblock li").filter((line) => !line.classList.contains("code-comment"))
  const rowsOf = shown(to, ".hbars > li")
  if (lines.length === 0 || rowsOf.length === 0) return null
  const timeline = gsap.timeline({ paused: true })
  timeline.set(to, { zIndex: 2 }, 0)
  drive(timeline, 0, 1, (t) => clip(to, fromTop(t)), SETTLE)
  const handed: Element[] = []
  for (const [index, row] of rowsOf.entries()) {
    const fill = row.querySelector<HTMLElement>(".hbar-fill")
    const line = lines[index]
    if (fill === null || line === undefined) continue
    const at = 0.04 + index * 0.05
    const ghost = copy(layer, line, from, { context: "codeblock" })
    timeline.set(line, { autoAlpha: 0 }, FIRST)
    timeline.set(fill, { autoAlpha: 0 }, FIRST)
    morph(timeline, ghost, boxOf(fill), at, { backgroundColor: backgroundOf(fill), borderRadius: 7 })
    timeline.set(fill, { autoAlpha: 1 }, at + 0.9)
    timeline.to(ghost.holder, { autoAlpha: 0, duration: 0.2, ease: "none" }, at + 0.9)
    const labels = [...row.querySelectorAll(".hbar-name, .hbar-count")]
    timeline.fromTo(labels, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.4, ease: "power1.out", immediateRender: false }, at + 0.6)
    handed.push(row, fill)
  }
  return { timeline, handed, buildAt: 0.35 }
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
  "chars>pages": bandWipe,
  "pages>calendar": tilesToCells,
  "calendar>rhythm": monthColumns,
  "rhythm>hours": barToRing,
  "hours>topics": spokesToRays,
  "topics>linked": chipsToNodes,
  "linked>viewed": cardToHeadline,
  "viewed>discussions": rowsRetyped,
  "discussions>scripts": caretSweep,
  "scripts>projects": linesToBars,
  "notation>lines": cardsToCards,
  "lines>people": cardsToFaces,
  "people>summary": closeBrackets,
  "summary>share": cardToCanvas,
}

// 組を決めていない 2 枚 (画面が省かれて隣り合ったときや、最初に戻るとき) は、括弧を運んで下から重ねる。
export const handoff = (stage: Stage): Handoff => PAIRS[`${stage.from.id}>${stage.to.id}`]?.(stage) ?? sheet(stage)
