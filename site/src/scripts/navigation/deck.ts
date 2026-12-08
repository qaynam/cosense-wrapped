import { gsap } from "gsap"

import { initialWheel, type Step, stepWheel, swipeStep, tapStep, wheelPixels } from "./gesture"

export interface Deck {
  readonly go: (target: number) => void
  readonly step: (direction: Step) => void
  readonly current: () => number
  readonly count: number
}

export interface DeckOptions {
  readonly sections: readonly HTMLElement[]
  readonly builds: readonly gsap.core.Timeline[]
  readonly start: number
  readonly onChange: (index: number) => void
}

// 上下に滑らせずに、真ん中の小さな枠 (ページ一覧のタイル) から広げるのは、画面を下っている感じを出さず、
// ページを 1 枚ずつ開いている感じにするため。
export const insetAt = (open: number): string => {
  const closed = 1 - open
  return `inset(${41 * closed}% ${38 * closed}% ${41 * closed}% ${38 * closed}% round ${14 * closed}px)`
}

// clip-path の文字列を GSAP に渡さないのは、ブラウザが inset(41% 38% 41% 38%) を inset(41% 38%) と
// 短くして返し、始めと終わりの数の並びがずれて、真ん中ではなく左下の角から広がるため。
const reveal = (section: HTMLElement, from: number, to: number, vars: gsap.TweenVars): gsap.core.Tween => {
  const state = { open: from }
  section.style.clipPath = insetAt(from)
  return gsap.to(state, {
    open: to,
    ...vars,
    onUpdate: () => {
      section.style.clipPath = insetAt(state.open)
    },
  })
}

const reducedMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches

const show = (section: HTMLElement): void => {
  section.classList.add("is-active")
  section.inert = false
  section.removeAttribute("aria-hidden")
}

const hide = (section: HTMLElement): void => {
  section.classList.remove("is-active")
  section.inert = true
  section.setAttribute("aria-hidden", "true")
}

const innerOf = (section: HTMLElement): HTMLElement | null => section.querySelector<HTMLElement>(".slide-inner")

export const createDeck = ({ sections, builds, start, onChange }: DeckOptions): Deck => {
  let current = start
  let busy = false

  for (const section of sections) hide(section)
  show(sections[current]!)
  if (reducedMotion()) builds[current]?.progress(1)
  else builds[current]?.play(0)

  const go = (target: number): void => {
    if (busy || target === current || target < 0 || target >= sections.length) return
    busy = true
    const from = sections[current]!
    const to = sections[target]!
    const build = builds[target]
    const forward = target > current
    builds[current]?.pause()

    const finish = (): void => {
      hide(from)
      gsap.set([from, to], { clearProps: "clipPath,zIndex,opacity,visibility" })
      const fromInner = innerOf(from)
      const toInner = innerOf(to)
      if (fromInner !== null) gsap.set(fromInner, { clearProps: "transform,opacity,visibility" })
      if (toInner !== null) gsap.set(toInner, { clearProps: "transform,opacity,visibility" })
      current = target
      busy = false
      onChange(current)
    }

    show(to)
    if (reducedMotion()) {
      build?.progress(1)
      gsap.set(to, { zIndex: 2 })
      gsap.fromTo(to, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.25, ease: "none", onComplete: finish })
      return
    }
    if (forward) {
      build?.pause(0)
      gsap.set(to, { zIndex: 2 })
      gsap
        .timeline({ onComplete: finish })
        .to(innerOf(from), { scale: 0.94, autoAlpha: 0, duration: 0.42, ease: "power2.in" }, 0)
        .add(reveal(to, 0, 1, { duration: 0.82, ease: "expo.inOut" }), 0)
        .add(() => void build?.play(0), 0.4)
      return
    }
    build?.progress(1).pause()
    gsap.set(from, { zIndex: 2 })
    gsap.set(to, { zIndex: 1 })
    gsap
      .timeline({ onComplete: finish })
      .add(reveal(from, 1, 0, { duration: 0.7, ease: "expo.inOut" }), 0)
      .to(from, { autoAlpha: 0, duration: 0.2 }, 0.5)
      .fromTo(innerOf(to), { scale: 0.94, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.6, ease: "expo.out" }, 0.2)
  }

  return {
    go,
    step: (direction) => {
      if (direction !== 0) go(current + direction)
    },
    current: () => current,
    count: sections.length,
  }
}

const INTERACTIVE = "a, button, input, label, select, textarea, summary, [data-share]"

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

export const attachInputs = (deck: Deck, surface: HTMLElement): void => {
  let wheel = initialWheel
  window.addEventListener(
    "wheel",
    (event) => {
      // ctrl つきのホイールは、トラックパッドでの拡大。止めると、文字を大きくして読めなくなる。
      if (event.ctrlKey) return
      event.preventDefault()
      const [direction, next] = stepWheel(wheel, wheelPixels(event.deltaY, event.deltaMode, window.innerHeight), event.timeStamp)
      wheel = next
      deck.step(direction)
    },
    { passive: false },
  )

  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || isTyping(event.target)) return
    const onControl = event.target instanceof HTMLElement && event.target.closest("a, button") !== null
    const forward = ["ArrowDown", "ArrowRight", "PageDown"].includes(event.key) || (event.key === " " && !event.shiftKey && !onControl)
    const backward = ["ArrowUp", "ArrowLeft", "PageUp"].includes(event.key) || (event.key === " " && event.shiftKey && !onControl)
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault()
      deck.go(event.key === "Home" ? 0 : deck.count - 1)
      return
    }
    if (!forward && !backward) return
    event.preventDefault()
    // 繰り返しを捨てるのは、押しっぱなしで何枚も飛ばないようにするため。
    if (!event.repeat) deck.step(forward ? 1 : -1)
  })

  let touch: { x: number; y: number; at: number } | null = null
  let swiped = false
  surface.addEventListener(
    "touchstart",
    (event) => {
      const point = event.touches[0]
      touch = event.touches.length === 1 && point !== undefined ? { x: point.clientX, y: point.clientY, at: event.timeStamp } : null
      swiped = false
    },
    { passive: true },
  )
  surface.addEventListener(
    "touchmove",
    (event) => {
      // 2 本指まで止めないのは、拡大して読めるようにするため。
      if (event.touches.length === 1 && event.cancelable) event.preventDefault()
    },
    { passive: false },
  )
  surface.addEventListener("touchend", (event) => {
    const point = event.changedTouches[0]
    if (touch === null || point === undefined) return
    const direction = swipeStep(point.clientX - touch.x, point.clientY - touch.y, event.timeStamp - touch.at)
    touch = null
    if (direction === 0) return
    swiped = true
    deck.step(direction)
  })

  surface.addEventListener("click", (event) => {
    if (swiped || event.defaultPrevented) return
    if (event.target instanceof Element && event.target.closest(INTERACTIVE) !== null) return
    if ((window.getSelection()?.toString() ?? "") !== "") return
    deck.step(tapStep(event.clientX, window.innerWidth))
  })
}
