import { gsap } from "gsap"

import { num } from "../slides/format"
import { splitChars, typeIn } from "./typing"

// 次に出すまでの間 (返り値の差) を空けているのは、要素が一度に出てきて急いでいるように見えないようにするため。
// order は、同じ画面の中で何番目の演出か。打ち込む行の速さを、行ごとに変えるのに使う。
const addMotion = (
  timeline: gsap.core.Timeline,
  element: HTMLElement,
  at: number,
  handed: ReadonlySet<Element>,
  order: number,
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
      const part = (name: string): Element[] =>
        [...element.querySelectorAll(`:scope > .${name}`)].filter((mark) => !handed.has(mark))
      const enter = (targets: Element[], vars: gsap.TweenVars, when: number): void => {
        if (targets.length > 0) timeline.from(targets, vars, when)
      }
      enter(part("br-text"), { y: 20, autoAlpha: 0 }, at)
      enter(part("br-open"), { x: -40, autoAlpha: 0 }, at + 0.12)
      enter(part("br-close"), { x: 40, autoAlpha: 0 }, at + 0.12)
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
    case "line":
      timeline.from(element, { scaleX: 0, transformOrigin: "0% 50%", autoAlpha: 0 }, at)
      return at + 0.08
    case "type":
      timeline.from(element, { clipPath: "inset(0 100% 0 0)", duration: 0.8, ease: "steps(18)" }, at)
      return at + 0.14
    case "typeline": {
      // 行ごとに速さの違う人が、それぞれのカーソルで同時に書いているように見せる。
      if (handed.has(element)) return at
      // 打ち始めた行から、新しく書かれた行の印 (テロメア) を出す。
      timeline.fromTo(element, { "--fresh": 0 }, { "--fresh": 1, duration: 0.25, ease: "none" }, at)
      typeIn(timeline, splitChars(element), at, { every: 0.03 + ((order * 7) % 5) * 0.012, salt: order })
      return at + 0.16
    }
    default:
      return at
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

// 画面が入ってくるときに 1 度だけ流す。スクロールの量に合わせて進めない (scrub にしない) のは、
// 指を止めたところで演出が途中のまま止まり、画面を下っている感じが出るため。
// handed は、前の画面から切り替えが運んでくる要素。ここで動かすと、運ばれてきたものと二重に出てくる。
export const buildTimeline = (section: HTMLElement, handed: readonly Element[] = []): gsap.core.Timeline => {
  const timeline = gsap.timeline({ paused: true, defaults: { ease: "power2.out", duration: 0.95 } })
  const skip = new Set(handed)
  let at = 0
  for (const [order, element] of [...section.querySelectorAll<HTMLElement>("[data-a]")].entries()) {
    at = addMotion(timeline, element, at, skip, order)
  }

  for (const element of section.querySelectorAll<HTMLElement>("[data-count]")) {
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

  let stopped = 0
  for (const reels of section.querySelectorAll<HTMLElement>("[data-reel]")) stopped = Math.max(stopped, spinReels(timeline, reels, 0.1))

  // 括弧の透明度は変えず、幅だけを畳む。透明度は、括弧を前の画面から運んでくる切り替え (handoff.ts) が使う。
  const brackets = section.querySelectorAll<HTMLElement>(".br")
  if (brackets.length > 0) {
    const end = Math.max(at, 1.2, stopped) + 0.3
    timeline.to(section.querySelectorAll(".br-mark"), { maxWidth: 0, duration: 0.6, ease: "power2.inOut" }, end)
    timeline.to(brackets, { "--view": 1, duration: 0.6, ease: "power2.inOut" }, end)
  }
  return timeline
}

// 決まった並びの数。Math.random を使わないのは、録画するたびに同じ動きにしたいため。
const noise = (index: number, salt: number): number => {
  const value = Math.sin(index * 12.9898 + salt * 78.233) * 43_758.5453
  return value - Math.floor(value)
}

// ページのカードを、画面の外から 1 枚ずつ寄せる。来る向きは、画面の真ん中からそのカードへ向かう向きを少しずらしたもの。
const gatherTiles = (timeline: gsap.core.Timeline, section: HTMLElement): void => {
  const view = { width: window.innerWidth, height: window.innerHeight }
  const far = Math.hypot(view.width, view.height) * 0.75
  for (const [index, tile] of [...section.querySelectorAll<HTMLElement>(".float-tile")].entries()) {
    const box = tile.getBoundingClientRect()
    const toward = Math.atan2(box.top + box.height / 2 - view.height / 2, box.left + box.width / 2 - view.width / 2)
    const angle = toward + (noise(index, 1) - 0.5) * 1.1
    timeline.from(
      tile,
      {
        x: Math.cos(angle) * far,
        y: Math.sin(angle) * far,
        rotation: (noise(index, 2) - 0.5) * 70,
        duration: 1.1 + noise(index, 3) * 1.1,
        ease: "power3.out",
      },
      noise(index, 4) * 0.7,
    )
  }
}

// 年を Cosense で打ってリンクにするところ: 1 文字ずつ打ち、全部を選び、括弧で囲む。
// 括弧が付くと、選んでいた色が消えて、文字がリンクの色になる。終わる時刻を返す。
const typeYear = (timeline: gsap.core.Timeline, section: HTMLElement, at: number): number => {
  const chars = [...section.querySelectorAll<HTMLElement>(".intro-ch")]
  const selection = section.querySelector<HTMLElement>(".intro-sel")
  const caret = section.querySelector<HTMLElement>(".intro-caret")
  const text = section.querySelector<HTMLElement>(".intro-text")
  const typed = typeIn(timeline, chars, at, { every: 0.16, salt: 3, linger: 0.3 })
  const select = typed.end + 0.3
  if (selection !== null) {
    timeline.fromTo(
      selection,
      { scaleX: 0, autoAlpha: 1 },
      { scaleX: 1, duration: 0.32, ease: `steps(${Math.max(1, chars.length)})`, transformOrigin: "100% 50%" },
      select,
    )
  }
  const wrap = select + 0.6
  timeline.from(section.querySelectorAll(".intro-br"), { autoAlpha: 0, scale: 1.25, duration: 0.35, ease: "back.out(2)", stagger: 0.06 }, wrap)
  if (selection !== null) timeline.to(selection, { autoAlpha: 0, duration: 0.2, ease: "none" }, wrap)
  if (text !== null) timeline.fromTo(text, { "--linked": 0 }, { "--linked": 1, duration: 0.2, ease: "none" }, wrap)
  // 括弧を付けたあとのカーソルは、閉じ括弧の右で点滅させる。
  if (caret !== null) timeline.from(caret, { autoAlpha: 0, duration: 0.001 }, wrap + 0.3)
  return wrap + 0.35
}

export const buildIntro = (section: HTMLElement): gsap.core.Timeline => {
  const timeline = gsap.timeline({ paused: true, defaults: { ease: "power2.out" } })
  gatherTiles(timeline, section)
  timeline.from(section.querySelector(".intro-who"), { y: 22, autoAlpha: 0, duration: 0.9 }, 0.3)
  const typed = typeYear(timeline, section, 0.75)
  timeline.from(section.querySelectorAll(".intro-lede, .scroll-hint"), { y: 16, autoAlpha: 0, duration: 0.9, stagger: 0.14 }, typed - 0.2)
  return timeline
}
