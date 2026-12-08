import { gsap } from "gsap"

import { num } from "../slides/format"

const addMotion = (timeline: gsap.core.Timeline, element: HTMLElement, at: number): number => {
  switch (element.dataset.a) {
    case "rise":
      timeline.from(element, { y: 36, autoAlpha: 0 }, at)
      return at + 0.1
    case "pop":
      timeline.from(element, { scale: 0.3, autoAlpha: 0, ease: "back.out(2.2)", duration: 0.45 }, at)
      return at + 0.035
    case "tile":
      timeline.from(element, { y: 70, rotate: gsap.utils.random(-7, 7), autoAlpha: 0 }, at)
      return at + 0.06
    case "bracket": {
      const part = (name: string): Element[] => [...element.querySelectorAll(`:scope > .${name}`)]
      timeline.from(part("br-text"), { y: 24, autoAlpha: 0 }, at)
      timeline.from(part("br-open"), { x: -50, autoAlpha: 0 }, at + 0.1)
      timeline.from(part("br-close"), { x: 50, autoAlpha: 0 }, at + 0.1)
      return at + 0.16
    }
    case "grow-y":
      timeline.from(element, { scaleY: 0, transformOrigin: "50% 100%", duration: 0.5 }, at)
      return at + 0.022
    case "grow-x":
      timeline.from(element, { scaleX: 0, transformOrigin: "0% 50%" }, at)
      return at + 0.035
    case "cells":
      timeline.from(element.children, { scale: 0, autoAlpha: 0, duration: 0.22, stagger: 0.005 }, at)
      return at + 0.05
    case "draw": {
      const length = element instanceof SVGGeometryElement ? element.getTotalLength() : 200
      gsap.set(element, { strokeDasharray: length, strokeDashoffset: length })
      timeline.to(element, { strokeDashoffset: 0, duration: 0.5 }, at)
      return at + 0.022
    }
    case "line":
      timeline.from(element, { scaleX: 0, transformOrigin: "0% 50%", autoAlpha: 0 }, at)
      return at + 0.06
    case "type":
      timeline.from(element, { clipPath: "inset(0 100% 0 0)", duration: 0.5, ease: "steps(18)" }, at)
      return at + 0.1
    default:
      return at
  }
}

// 画面が入ってくるときに 1 度だけ流す。スクロールの量に合わせて進めない (scrub にしない) のは、
// 指を止めたところで演出が途中のまま止まり、画面を下っている感じが出るため。
export const buildTimeline = (section: HTMLElement): gsap.core.Timeline => {
  const timeline = gsap.timeline({ paused: true, defaults: { ease: "power3.out", duration: 0.55 } })
  let at = 0
  for (const element of section.querySelectorAll<HTMLElement>("[data-a]")) at = addMotion(timeline, element, at)

  for (const element of section.querySelectorAll<HTMLElement>("[data-count]")) {
    const target = Number(element.dataset.count)
    const counted = { value: 0 }
    timeline.to(
      counted,
      {
        value: target,
        duration: Math.max(0.8, at),
        ease: "power2.out",
        onUpdate: () => {
          element.textContent = num(counted.value)
        },
      },
      0.1,
    )
  }

  const brackets = section.querySelectorAll<HTMLElement>(".br")
  if (brackets.length > 0) {
    const end = Math.max(at, 0.8) + 0.2
    timeline.to(section.querySelectorAll(".br-mark"), { maxWidth: 0, autoAlpha: 0, duration: 0.4 }, end)
    timeline.to(brackets, { "--view": 1, duration: 0.4 }, end)
  }
  return timeline
}

// タイルを止めたままにしないのは、最初の画面が操作を待つあいだも、ページ一覧が動いている感じを残すため。
// 入ってくる演出と同じ y を動かすので、演出が終わってから 1 度だけ始める。
const driftTiles = (section: HTMLElement): void => {
  if (section.dataset.drifting === "true") return
  section.dataset.drifting = "true"
  for (const [index, tile] of section.querySelectorAll<HTMLElement>(".float-tile").entries()) {
    gsap.to(tile, {
      y: `+=${8 + (index % 3) * 4}`,
      rotate: `+=${index % 2 === 0 ? 1.5 : -1.5}`,
      duration: 3 + (index % 4) * 0.6,
      ease: "sine.inOut",
      yoyo: true,
      repeat: -1,
      delay: (index % 5) * 0.2,
    })
  }
}

export const buildIntro = (section: HTMLElement): gsap.core.Timeline => {
  const tiles = section.querySelectorAll<HTMLElement>(".float-tile")
  return gsap
    .timeline({ paused: true, defaults: { ease: "power3.out" }, onComplete: () => driftTiles(section) })
    .from(tiles, { y: 120, autoAlpha: 0, rotate: () => gsap.utils.random(-10, 10), duration: 1.1, stagger: 0.05 })
    .from(section.querySelector(".intro-who"), { y: 24, autoAlpha: 0, duration: 0.6 }, 0.2)
    .from(section.querySelectorAll(".intro-br"), { x: (index) => (index === 0 ? 80 : -80), autoAlpha: 0, duration: 0.8 }, 0.35)
    .from(section.querySelectorAll(".intro-lede, .scroll-hint"), { y: 16, autoAlpha: 0, duration: 0.6, stagger: 0.1 }, 0.6)
}
