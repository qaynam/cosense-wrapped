import { gsap } from "gsap"

import { initialWheel, type Step, stepWheel, swipeStep, tapStep, wheelPixels } from "./gesture"
import { clearShapes, type Handoff, handoff } from "./handoff"

export interface Deck {
  readonly go: (target: number) => void
  readonly step: (direction: Step) => void
  readonly current: () => number
  readonly count: number
}

export interface DeckOptions {
  readonly sections: readonly HTMLElement[]
  // 画面の中の演出を作る。入るたびに作り直すのは、前の画面から運ばれてくる要素が、入ってきた組によって違うため。
  readonly build: (section: HTMLElement, handed: readonly Element[]) => gsap.core.Timeline
  readonly start: number
  // 切り替えを始める直前に呼ぶ。出ている見本やカーソルを、ここで消しておかないと、次の画面へ運ぶ写しに入ってしまう。
  readonly onLeave: () => void
  readonly onChange: (index: number) => void
}

// 戻るときに、画面の中の演出を巻き戻す長さ (秒)。切り替えより短くして、切り替えが本体に見えるようにする。
const REWIND = 0.45
// 切り替えの長さの上限 (秒)。切り替えの途中の入力は捨てるので、これより長いと、次へ送る操作が待たされる。
// 組ごとの切り替えは、余韻の消え方まで含めると上限を少し越えるものがあるので、越えた分だけ全体を速める。
const LONGEST = 1.2
const NARROW = 720

const speedOf = (timeline: gsap.core.Timeline): number => Math.max(1, timeline.duration() / LONGEST)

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

const createLayer = (): HTMLElement => {
  const layer = document.createElement("div")
  layer.className = "handoff"
  layer.setAttribute("aria-hidden", "true")
  document.body.append(layer)
  return layer
}

const rewind = (timeline: gsap.core.Timeline): void => {
  if (timeline.time() > 0) timeline.timeScale(Math.max(1, timeline.time() / REWIND)).reverse()
}

export const createDeck = ({ sections, build, start, onLeave, onChange }: DeckOptions): Deck => {
  let current = start
  let busy = false
  const layer = createLayer()
  const builds = new Map<HTMLElement, gsap.core.Timeline>()

  // revert で、前に入ったときの演出が残した値を消してから作る。残したまま作ると、途中の位置を終わりの位置として覚えてしまう。
  const rebuild = (section: HTMLElement, handed: readonly Element[] = []): gsap.core.Timeline => {
    builds.get(section)?.revert()
    const timeline = build(section, handed)
    builds.set(section, timeline)
    return timeline
  }

  const unbuild = (section: HTMLElement): void => {
    builds.get(section)?.revert()
    builds.delete(section)
  }

  for (const section of sections) hide(section)
  show(sections[current]!)
  const opening = rebuild(sections[current]!)
  if (reducedMotion()) opening.progress(1)
  else opening.play(0)

  const settle = (left: HTMLElement, target: number, used: Handoff | null): void => {
    hide(left)
    used?.timeline.revert()
    layer.replaceChildren()
    for (const section of sections) clearShapes(section)
    current = target
    busy = false
    onChange(current)
  }

  const go = (target: number): void => {
    if (busy || target === current || target < 0 || target >= sections.length) return
    busy = true
    onLeave()
    const from = sections[current]!
    const to = sections[target]!
    builds.get(from)?.pause()
    show(to)

    if (reducedMotion()) {
      rebuild(to).progress(1)
      gsap.fromTo(
        to,
        { autoAlpha: 0, zIndex: 2 },
        {
          autoAlpha: 1,
          duration: 0.25,
          ease: "none",
          onComplete: () => {
            gsap.set(to, { clearProps: "opacity,visibility,zIndex" })
            settle(from, target, null)
          },
        },
      )
      return
    }

    const view = { width: window.innerWidth, height: window.innerHeight }
    const phone = view.width < NARROW
    if (target > current) {
      // 運び先の位置は、演出をかける前の、置かれたままの位置で測る。
      unbuild(to)
      const used = handoff({ from, to, layer, view, phone })
      const entering = rebuild(to, used.handed)
      const speed = speedOf(used.timeline)
      used.timeline.eventCallback("onComplete", () => settle(from, target, used))
      used.timeline.timeScale(speed).time(0.002).play()
      gsap.delayedCall(used.buildAt / speed, () => void entering.play(0))
      return
    }

    // 戻るときは、戻り先から今の画面へ進む切り替えを作り、終わりの状態から逆に流す。
    unbuild(from)
    rebuild(to).progress(1)
    const used = handoff({ from: to, to: from, layer, view, phone })
    const leaving = rebuild(from, used.handed).progress(1)
    used.timeline.eventCallback("onReverseComplete", () => settle(from, target, used))
    used.timeline.timeScale(speedOf(used.timeline)).progress(1).reverse()
    rewind(leaving)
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

// holding は、暦のマスに指を置いて日付を見ているあいだ true になる。そのあいだの指の動きは、払ったうちに入れない。
export const attachInputs = (deck: Deck, surface: HTMLElement, holding: () => boolean = () => false): void => {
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
    if (holding()) {
      touch = null
      swiped = true
      return
    }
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
