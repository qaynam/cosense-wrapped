// 画面の中で、自分のデータが触ると動くところ。ゆっくり揺れる・漂う・流れる動きは CSS (wrapped.css) に置いている。
import type { WrappedData } from "../../../src/model/wrapped"
import { num } from "./slides/format"

export interface Live {
  // 暦のマスや話題の札を指で押さえているあいだ true。そのあいだの指の動きと離したときに、画面を送らないようにする。
  readonly holding: () => boolean
  readonly reset: () => void
}

interface Point {
  readonly x: number
  readonly y: number
}

// 指を置いてから押さえているとみなすまで (ミリ秒)。短くすると、払って次へ送ろうとした指まで押さえたことになる。
const HOLD_MS = 280
const HOLD_SLOP_PX = 10

// 札が寄ってくる範囲と、いちばん近いときに動く量 (px)。見出しが読みにくくならないよう、小さく抑える。
const PULL_RADIUS = 180
const PULL_PX = 14

const dateLabel = (year: number, index: number): string => {
  const date = new Date(Date.UTC(year, 0, 1 + index))
  return `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`
}

const peekAt = (data: WrappedData, slide: HTMLElement) => {
  const card = document.createElement("div")
  card.className = "peek"
  card.setAttribute("aria-hidden", "true")
  slide.append(card)
  let shownCell: HTMLElement | null = null

  const show = (cell: HTMLElement): void => {
    if (cell === shownCell) return
    shownCell?.classList.remove("is-peeked")
    shownCell = cell
    cell.classList.add("is-peeked")
    const index = Number(cell.dataset.day)
    const chars = data.charsByDayOfYear[index] ?? 0
    const titles = data.titlesByDayOfYear[index] ?? []
    const head = document.createElement("p")
    const day = document.createElement("b")
    day.textContent = dateLabel(data.year, index)
    head.append(day, chars > 0 ? ` ${num(chars)}文字` : " 書かなかった日")
    const list = document.createElement("ul")
    for (const title of titles) {
      const item = document.createElement("li")
      item.textContent = title
      list.append(item)
    }
    card.replaceChildren(head, ...(titles.length > 0 ? [list] : []))
    const box = cell.getBoundingClientRect()
    const width = card.offsetWidth
    const left = Math.min(window.innerWidth - width - 8, Math.max(8, box.left + box.width / 2 - width / 2))
    const above = box.top - card.offsetHeight - 10
    card.style.left = `${left}px`
    card.style.top = `${above > 8 ? above : box.bottom + 10}px`
    card.classList.add("is-shown")
  }

  const hide = (): void => {
    shownCell?.classList.remove("is-peeked")
    shownCell = null
    card.classList.remove("is-shown")
  }

  return { show, hide }
}

interface HoldHandlers {
  readonly press?: (at: Point) => void
  readonly hold?: (at: Point) => void
  readonly move: (at: Point, held: boolean) => void
  readonly release: () => void
}

// 指を置いたまま HOLD_MS 動かさなければ「押さえている」とみなす。それより早く動いた指は払う動きなので手放す。
const watchHold = (area: HTMLElement, on: HoldHandlers): (() => boolean) => {
  let held = false
  let timer = 0
  let start: Point | null = null
  // 解くのは次に触れたとき。離した指の touchend を画面送りが読むまでは、押さえたままにしておく必要がある。
  window.addEventListener("touchstart", () => (held = false), { capture: true, passive: true })
  area.addEventListener(
    "touchstart",
    (event) => {
      window.clearTimeout(timer)
      const point = event.touches[0]
      if (event.touches.length !== 1 || point === undefined) return
      const at = { x: point.clientX, y: point.clientY }
      start = at
      on.press?.(at)
      timer = window.setTimeout(() => {
        if (start === null) return
        held = true
        on.hold?.(start)
      }, HOLD_MS)
    },
    { passive: true },
  )
  area.addEventListener(
    "touchmove",
    (event) => {
      const point = event.touches[0]
      if (point === undefined || start === null) return
      const at = { x: point.clientX, y: point.clientY }
      if (!held && Math.hypot(at.x - start.x, at.y - start.y) > HOLD_SLOP_PX) {
        window.clearTimeout(timer)
        start = null
        on.release()
        return
      }
      on.move(at, held)
    },
    { passive: true },
  )
  const end = (): void => {
    window.clearTimeout(timer)
    start = null
    on.release()
  }
  area.addEventListener("touchend", end)
  area.addEventListener("touchcancel", end)
  return () => held
}

const cellAt = (x: number, y: number): HTMLElement | null => {
  const found = document.elementFromPoint(x, y)
  return found instanceof HTMLElement && found.matches(".cell") ? found : null
}

interface Watched {
  readonly holding: () => boolean
  readonly reset: () => void
}

const setupPeek = (data: WrappedData, slide: HTMLElement): Watched | null => {
  const calendar = slide.querySelector<HTMLElement>(".calendar")
  if (calendar === null) return null
  const peek = peekAt(data, slide)
  const showAt = (at: Point): void => {
    const cell = cellAt(at.x, at.y)
    if (cell !== null) peek.show(cell)
  }

  calendar.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return
    // マスのすき間では消さない。消すと、マスからマスへ動かすたびに点滅する。
    if (event.target instanceof HTMLElement && event.target.matches(".cell")) peek.show(event.target)
  })
  calendar.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse") peek.hide()
  })

  const holding = watchHold(calendar, {
    hold: showAt,
    move: (at, held) => {
      if (held) showAt(at)
    },
    release: peek.hide,
  })
  return { holding, reset: peek.hide }
}

// 指やマウスの近くの札を、少しだけそちらへ寄せる。寄せた量を覚えておき、札のもとの位置は見えている位置から差し引いて求める。
const setupPull = (slide: HTMLElement): Watched => {
  const chips = [...slide.querySelectorAll<HTMLElement>(".chips .chip")]
  const pulled = new Map<HTMLElement, readonly [number, number]>()
  let point: Point | null = null
  let frame = 0

  const apply = (): void => {
    frame = 0
    for (const chip of chips) {
      const box = chip.getBoundingClientRect()
      if (box.width === 0) continue
      const [px, py] = pulled.get(chip) ?? [0, 0]
      let next: readonly [number, number] = [0, 0]
      if (point !== null) {
        const dx = point.x - (box.left + box.width / 2 - px)
        const dy = point.y - (box.top + box.height / 2 - py)
        const distance = Math.hypot(dx, dy)
        if (distance < PULL_RADIUS && distance > 0) {
          const strength = ((1 - distance / PULL_RADIUS) ** 2 * PULL_PX) / distance
          next = [dx * strength, dy * strength]
        }
      }
      pulled.set(chip, next)
      chip.style.translate = next[0] === 0 && next[1] === 0 ? "" : `${next[0].toFixed(1)}px ${next[1].toFixed(1)}px`
    }
  }
  const request = (): void => {
    if (frame === 0) frame = requestAnimationFrame(apply)
  }

  const still = window.matchMedia("(prefers-reduced-motion: reduce)")
  const follow = (at: Point): void => {
    if (still.matches) return
    point = at
    request()
  }
  const leave = (): void => {
    point = null
    request()
  }
  slide.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse") follow({ x: event.clientX, y: event.clientY })
  })
  slide.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse") leave()
  })
  // 指は、触れたところへすぐ寄せる。押さえたまま動かせば札がついてきて、離しても画面は送らない。
  const holding = watchHold(slide, { press: follow, move: follow, release: leave })
  return { holding, reset: leave }
}

export const setupLive = (sections: readonly HTMLElement[], data: WrappedData): Live => {
  const calendar = sections.find((section) => section.id === "calendar")
  const topics = sections.find((section) => section.id === "topics")
  const watched = [
    calendar === undefined ? null : setupPeek(data, calendar),
    topics === undefined ? null : setupPull(topics),
  ].filter((part) => part !== null)
  return {
    holding: () => watched.some((part) => part.holding()),
    reset: () => {
      for (const part of watched) part.reset()
    },
  }
}
