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
      const length = element instanceof SVGGeometryElement ? element.getTotalLength() : 200
      gsap.set(element, { strokeDasharray: length, strokeDashoffset: length })
      timeline.to(element, { strokeDashoffset: 0, duration: 0.8 }, at)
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

  // 括弧の透明度は変えず、幅だけを畳む。透明度は、括弧を前の画面から運んでくる切り替え (handoff.ts) が使う。
  const brackets = section.querySelectorAll<HTMLElement>(".br")
  if (brackets.length > 0) {
    const end = Math.max(at, 1.2) + 0.3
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
