import { gsap } from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"

import type { WrappedData } from "../../../src/types"
import { esc, num } from "./format"
import { buildSlides, emptySlides, type Slide } from "./slides"

/**
 * 曲を流すなら、`site/public/` に置いたファイルのパスを書く (著作権の切れた曲か、生成した曲)。
 * `null` のあいだは、曲のボタンを出さない。
 */
const MUSIC_SRC: string | null = null

const loadData = async (): Promise<WrappedData | null> => {
  if (window.__WRAPPED__ !== undefined) return window.__WRAPPED__
  // `astro dev` では data.js が無いので、デモのデータをその場で作る。本番のビルドには入らない。
  if (import.meta.env.DEV) {
    const [{ buildWrapped }, { demoInput }] = await Promise.all([
      import("../../../src/analyze"),
      import("../../../src/demo"),
    ])
    return buildWrapped(demoInput(new Date().getFullYear()), { demo: true })
  }
  return null
}

const render = (root: HTMLElement, slides: readonly Slide[], data: WrappedData): void => {
  root.innerHTML = slides
    .map(
      (slide) =>
        `<section class="slide theme-${slide.theme}" id="${slide.id}" data-pin="${slide.pin}"><div class="slide-inner">${slide.html}</div></section>`,
    )
    .join("")
  const progress = document.querySelector<HTMLElement>("[data-progress]")
  if (progress !== null) progress.innerHTML = slides.map(() => "<i><b></b></i>").join("")
  if (data.demo) document.querySelector("[data-demo]")?.removeAttribute("hidden")
  // ページの中のリンクは Cosense を指すので、このページを離れずに別のタブで開く。
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>(".rendered a[href]")) {
    anchor.target = "_blank"
    anchor.rel = "noopener noreferrer"
  }
  document.title = `${data.user.displayName} の ${data.year} 年 — cosense-wrapped`
}

/** `data-a` の種類ごとに、タイムラインの `at` の位置へ動きを足す。足した後の位置を返す。 */
const addMotion = (timeline: gsap.core.Timeline, element: HTMLElement, at: number): number => {
  switch (element.dataset.a) {
    case "rise":
      timeline.from(element, { y: 48, autoAlpha: 0 }, at)
      return at + 0.12
    case "pop":
      timeline.from(element, { scale: 0.3, autoAlpha: 0, ease: "back.out(2.2)", duration: 0.45 }, at)
      return at + 0.04
    case "tile":
      timeline.from(element, { y: 90, rotate: gsap.utils.random(-7, 7), autoAlpha: 0 }, at)
      return at + 0.07
    case "bracket": {
      const part = (name: string): Element[] => [...element.querySelectorAll(`:scope > .${name}`)]
      timeline.from(part("br-text"), { y: 30, autoAlpha: 0 }, at)
      timeline.from(part("br-open"), { x: -60, autoAlpha: 0 }, at + 0.12)
      timeline.from(part("br-close"), { x: 60, autoAlpha: 0 }, at + 0.12)
      return at + 0.2
    }
    case "grow-y":
      timeline.from(element, { scaleY: 0, transformOrigin: "50% 100%", duration: 0.5 }, at)
      return at + 0.025
    case "grow-x":
      timeline.from(element, { scaleX: 0, transformOrigin: "0% 50%" }, at)
      return at + 0.04
    case "cells":
      timeline.from(element.children, { scale: 0, autoAlpha: 0, duration: 0.25, stagger: 0.006 }, at)
      return at + 0.06
    case "draw": {
      const length = element instanceof SVGGeometryElement ? element.getTotalLength() : 200
      gsap.set(element, { strokeDasharray: length, strokeDashoffset: length })
      timeline.to(element, { strokeDashoffset: 0, duration: 0.5 }, at)
      return at + 0.025
    }
    case "line":
      timeline.from(element, { scaleX: 0, transformOrigin: "0% 50%", autoAlpha: 0 }, at)
      return at + 0.07
    case "type":
      timeline.from(element, { clipPath: "inset(0 100% 0 0)", duration: 0.5, ease: "steps(18)" }, at)
      return at + 0.12
    default:
      return at
  }
}

const animateSlide = (section: HTMLElement): void => {
  // 画面より縦に長いスライドを留めると下が見えなくなるので、狭い画面では流す。
  const pinned = section.dataset.pin === "true" && section.scrollHeight <= window.innerHeight + 4
  const timeline = gsap.timeline({
    defaults: { ease: "power3.out", duration: 0.6 },
    scrollTrigger: pinned
      ? { trigger: section, start: "top top", end: "+=90%", pin: true, scrub: 0.6, anticipatePin: 1 }
      : { trigger: section, start: "top 72%", toggleActions: "play none none reverse" },
  })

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

  // 編集中の行からカーソルが離れたときのように、括弧を畳んでリンクの見た目にする。
  const brackets = section.querySelectorAll<HTMLElement>(".br")
  if (brackets.length > 0) {
    const end = Math.max(at, 0.9) + 0.25
    timeline.to(section.querySelectorAll(".br-mark"), { maxWidth: 0, autoAlpha: 0, duration: 0.45 }, end)
    timeline.to(brackets, { "--view": 1, duration: 0.45 }, end)
  }
  if (pinned) timeline.to({}, { duration: 0.35 })
  // 留めずに流すスライドは、スクロールを待たせないよう速めに見せる。
  else timeline.timeScale(1.7)
}

const animateIntro = (section: HTMLElement): void => {
  const tiles = section.querySelectorAll<HTMLElement>(".float-tile")
  gsap
    .timeline({ defaults: { ease: "power3.out" } })
    .from(tiles, { y: 120, autoAlpha: 0, rotate: () => gsap.utils.random(-10, 10), duration: 1.1, stagger: 0.05 })
    .from(".intro-who", { y: 24, autoAlpha: 0, duration: 0.6 }, 0.2)
    .from(".intro-br", { x: (index) => (index === 0 ? 80 : -80), autoAlpha: 0, duration: 0.8 }, 0.35)
    .from(".intro-lede, .scroll-hint", { y: 16, autoAlpha: 0, duration: 0.6, stagger: 0.1 }, 0.6)
  gsap.to(tiles, {
    y: (index) => -120 - (index % 4) * 70,
    ease: "none",
    scrollTrigger: { trigger: section, start: "top top", end: "bottom top", scrub: true },
  })
}

const trackProgress = (sections: readonly HTMLElement[]): void => {
  const fills = [...document.querySelectorAll<HTMLElement>("[data-progress] b")]
  sections.forEach((section, index) => {
    const fill = fills[index]
    if (fill === undefined) return
    ScrollTrigger.create({
      trigger: section.parentElement?.classList.contains("pin-spacer") ? section.parentElement : section,
      start: "top 50%",
      end: "bottom 50%",
      onUpdate: (self) => gsap.set(fill, { scaleX: self.progress }),
      onLeave: () => gsap.set(fill, { scaleX: 1 }),
      onLeaveBack: () => gsap.set(fill, { scaleX: 0 }),
    })
  })
}

const setupMusic = (): void => {
  const button = document.querySelector<HTMLButtonElement>("[data-music]")
  if (MUSIC_SRC === null || button === null) return
  const audio = new Audio(MUSIC_SRC)
  audio.loop = true
  button.hidden = false
  button.addEventListener("click", () => {
    if (audio.paused) void audio.play()
    else audio.pause()
    button.setAttribute("aria-pressed", String(!audio.paused))
  })
}

const main = async (): Promise<void> => {
  const root = document.querySelector<HTMLElement>("[data-slides]")
  if (root === null) return
  const data = await loadData()
  if (data === null) {
    root.innerHTML = `<section class="slide theme-paper"><div class="slide-inner"><h1 class="headline">集計が見つからない</h1><p class="lede">このページは <code>cosense-wrapped</code> が書き出したフォルダから開く。フォルダの <code>data.js</code> が無いか、読めなかった。</p></div></section>`
    return
  }
  render(root, data.totals.lines > 0 ? buildSlides(data) : emptySlides(data), data)

  for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-top]")) {
    link.addEventListener("click", (event) => {
      event.preventDefault()
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" })
    })
  }
  setupMusic()

  gsap.registerPlugin(ScrollTrigger)
  const sections = [...root.querySelectorAll<HTMLElement>(".slide")]
  gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
    for (const section of sections) {
      if (section.id === "intro") animateIntro(section)
      else animateSlide(section)
    }
  })
  trackProgress(sections)
  await document.fonts.ready
  ScrollTrigger.refresh()
}

main().catch((error: unknown) => {
  const root = document.querySelector<HTMLElement>("[data-slides]")
  if (root !== null) root.innerHTML = `<p class="fatal">描けなかった: ${esc(String(error))}</p>`
})
