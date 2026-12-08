// 画面の中で、自分のデータが触ると動くところ。ゆっくり揺れる・漂う・流れる動きは CSS (wrapped.css) に置いている。
import type { WrappedData } from "../../../src/model/wrapped"
import { num } from "./slides/format"
import { piecesOf } from "./slides/notation"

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

// 札が寄ってくる範囲と、一番近いときに動く量 (px)。見出しが読みにくくならないよう、小さく抑える。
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

// 読まれたページの名前に指やマウスを置くと、そのページの始めの行を、Cosense のリンクの見本のように出す。
const setupPreview = (data: WrappedData, slide: HTMLElement): Watched | null => {
  const spots = [...slide.querySelectorAll<HTMLElement>("[data-preview]")]
  if (spots.length === 0) return null
  const card = document.createElement("div")
  card.className = "card page-peek"
  card.setAttribute("aria-hidden", "true")
  slide.append(card)
  let shownSpot: HTMLElement | null = null

  const lineOf = (text: string, indent: number): HTMLLIElement => {
    const item = document.createElement("li")
    item.style.setProperty("--indent", String(Math.min(indent, 4)))
    if (indent > 0) item.dataset.bullet = ""
    for (const piece of piecesOf(text)) {
      if (piece.kind === "text") {
        item.append(piece.text)
        continue
      }
      const part = document.createElement(piece.kind === "strong" ? "b" : "span")
      if (piece.kind === "link") part.className = "pv-link"
      part.textContent = piece.text
      item.append(part)
    }
    return item
  }

  const show = (spot: HTMLElement): void => {
    if (spot === shownSpot) return
    const entry = data.mostViewed[Number(spot.dataset.preview)]
    if (entry === undefined) return
    shownSpot?.classList.remove("is-peeked")
    shownSpot = spot
    spot.classList.add("is-peeked")
    const title = document.createElement("p")
    title.className = "card-title"
    title.textContent = entry.item.title
    const list = document.createElement("ul")
    for (const line of entry.preview) list.append(lineOf(line.text, line.indent))
    const empty = document.createElement("p")
    empty.className = "page-peek-empty"
    empty.textContent = "文字の行はありませんでした"
    card.replaceChildren(title, entry.preview.length > 0 ? list : empty)
    // 一覧は画面の右にあるので、カードは行の左に出す。左に入らなければ、名前の上か下に出す。
    // 一覧の行は順位の数字ごと避ける。見出しは、左の列の全体でなく、ページ名のところに付ける。
    const box = (spot instanceof HTMLLIElement ? spot : (spot.querySelector("a") ?? spot)).getBoundingClientRect()
    const width = card.offsetWidth
    const height = card.offsetHeight
    const besideLeft = box.left - width - 16
    if (besideLeft >= 8) {
      card.style.left = `${besideLeft}px`
      card.style.top = `${Math.min(window.innerHeight - height - 8, Math.max(8, box.top + box.height / 2 - height / 2))}px`
    } else {
      const above = box.top - height - 10
      card.style.left = `${Math.min(window.innerWidth - width - 8, Math.max(8, box.left))}px`
      card.style.top = `${above > 8 ? above : Math.min(window.innerHeight - height - 8, box.bottom + 10)}px`
    }
    card.classList.add("is-shown")
  }

  const hide = (): void => {
    shownSpot?.classList.remove("is-peeked")
    shownSpot = null
    card.classList.remove("is-shown")
  }

  const spotAt = (at: Point): HTMLElement | null => {
    const found = document.elementFromPoint(at.x, at.y)
    return found instanceof Element ? found.closest<HTMLElement>("[data-preview]") : null
  }

  for (const spot of spots) {
    spot.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse") show(spot)
    })
    spot.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse") hide()
    })
  }
  const showAt = (at: Point): void => {
    const spot = spotAt(at)
    if (spot !== null) show(spot)
  }
  const holding = watchHold(slide, {
    hold: showAt,
    move: (at, held) => {
      if (held) showAt(at)
    },
    release: hide,
  })
  // 長く押したあとに指を離しても、ページ名のリンクは開かない。開くと、見ていた始めの行が新しいタブに隠れる。
  slide.addEventListener(
    "click",
    (event) => {
      if (holding() && event.target instanceof Element && event.target.closest("[data-preview]") !== null) event.preventDefault()
    },
    true,
  )
  slide.addEventListener("contextmenu", (event) => {
    if (holding()) event.preventDefault()
  })
  return { holding, reset: hide }
}

// コードの行に指やマウスを置くと、その行を今の行として明るくし、エディタのようなカーソルを文字の境目に置く。
const setupCaret = (slide: HTMLElement): Watched | null => {
  if (slide.querySelector(".codeblock li") === null) return null
  const caret = document.createElement("span")
  caret.className = "code-caret"
  caret.setAttribute("aria-hidden", "true")
  let current: HTMLElement | null = null
  let charWidth = 0

  const hide = (): void => {
    current?.classList.remove("is-current")
    current = null
    caret.remove()
  }

  const place = (at: Point): void => {
    const found = document.elementFromPoint(at.x, at.y)
    const line = found instanceof Element ? found.closest<HTMLElement>(".codeblock li") : null
    if (line === null) {
      hide()
      return
    }
    if (line !== current) {
      current?.classList.remove("is-current")
      current = line
      line.classList.add("is-current")
      line.append(caret)
    }
    const zoom = Number.parseFloat(slide.querySelector<HTMLElement>(".slide-inner")?.style.zoom ?? "") || 1
    if (charWidth === 0) {
      const probe = document.createElement("span")
      probe.textContent = "0".repeat(20)
      line.append(probe)
      charWidth = probe.getBoundingClientRect().width / 20 / zoom
      probe.remove()
    }
    // 等幅の字なので、文字の境目は 1 文字の幅ごとにある。行の文字の右端より先には置かない。
    const range = document.createRange()
    range.selectNodeContents(line)
    range.setEndBefore(caret)
    const text = range.getBoundingClientRect()
    const box = line.getBoundingClientRect()
    const offset = Math.min(at.x - text.left, text.width) / zoom
    const column = Math.max(0, Math.round(offset / Math.max(charWidth, 1)))
    caret.style.left = `${(text.left - box.left) / zoom + Math.min(column * charWidth, text.width / zoom)}px`
  }

  slide.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse") place({ x: event.clientX, y: event.clientY })
  })
  slide.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse") hide()
  })
  const holding = watchHold(slide, { press: place, move: place, release: hide })
  return { holding, reset: hide }
}

export const setupLive = (sections: readonly HTMLElement[], data: WrappedData): Live => {
  const calendar = sections.find((section) => section.id === "calendar")
  const topics = sections.find((section) => section.id === "topics")
  const viewed = sections.find((section) => section.id === "viewed")
  const scripts = sections.find((section) => section.id === "scripts")
  const watched = [
    calendar === undefined ? null : setupPeek(data, calendar),
    topics === undefined ? null : setupPull(topics),
    viewed === undefined ? null : setupPreview(data, viewed),
    scripts === undefined ? null : setupCaret(scripts),
  ].filter((part) => part !== null)
  return {
    holding: () => watched.some((part) => part.holding()),
    reset: () => {
      for (const part of watched) part.reset()
    },
  }
}
