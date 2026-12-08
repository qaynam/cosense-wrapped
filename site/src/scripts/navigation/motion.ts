import { gsap } from "gsap"

import { num } from "../slides/format"

// 次に出すまでの間 (返り値の差) を空けているのは、要素が一度に出てきて急いでいるように見えないようにするため。
const addMotion = (timeline: gsap.core.Timeline, element: HTMLElement, at: number, handed: ReadonlySet<Element>): number => {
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
    default:
      return at
  }
}

// 桁のリールを回す。最初は速く、終わりはゆっくりにして、札の 2 割だけ行き過ぎてから戻し、ピタッと止まって見えるようにする。
// 行き過ぎを back.out に任せないのは、行き過ぎが回る距離に比例して、札が何枚も空回りして見えるため。
// 左の桁から順に止める。止まった時刻を返す。
const spinReels = (timeline: gsap.core.Timeline, reels: HTMLElement, at: number): number => {
  timeline.from(reels, { width: 0, duration: 0.8, ease: "power2.out" }, at)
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
  for (const element of section.querySelectorAll<HTMLElement>("[data-a]")) at = addMotion(timeline, element, at, skip)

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

export const buildIntro = (section: HTMLElement): gsap.core.Timeline => {
  const tiles = section.querySelectorAll<HTMLElement>(".float-tile")
  return gsap
    .timeline({ paused: true, defaults: { ease: "power2.out" } })
    .from(tiles, { y: 110, autoAlpha: 0, rotate: () => gsap.utils.random(-9, 9), duration: 1.5, stagger: 0.06 })
    .from(section.querySelector(".intro-who"), { y: 22, autoAlpha: 0, duration: 0.9 }, 0.3)
    .from(section.querySelectorAll(".intro-br"), { x: (index) => (index === 0 ? 70 : -70), autoAlpha: 0, duration: 1.1 }, 0.5)
    .from(section.querySelectorAll(".intro-lede, .scroll-hint"), { y: 16, autoAlpha: 0, duration: 0.9, stagger: 0.14 }, 0.85)
}
