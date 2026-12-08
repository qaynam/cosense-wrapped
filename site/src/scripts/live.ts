// 画面の中で、自分のデータが触ると動くところ。ゆっくり揺れる・漂う・流れる動きは CSS (wrapped.css) に置いている。
import type { PageRef, PeriodStats, PreviewLine, WrappedData } from "../../../src/model/wrapped"
import { num, weekdayName } from "./slides/format"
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

interface Watched {
  readonly holding: () => boolean
  readonly reset: () => void
}

const dateLabel = (year: number, index: number): string => {
  const date = new Date(Date.UTC(year, 0, 1 + index))
  return `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`
}

const pageLinks = (pages: readonly PageRef[]): HTMLUListElement => {
  const list = document.createElement("ul")
  for (const page of pages) {
    const item = document.createElement("li")
    const link = document.createElement("a")
    link.href = page.url
    link.target = "_blank"
    link.rel = "noopener noreferrer"
    link.textContent = page.title
    item.append(link)
    list.append(item)
  }
  return list
}

interface TipSpots {
  readonly area: Element
  // 触れたところにある、札を出す場所。
  readonly spotOf: (target: Element) => Element | null
  // 札を付ける位置。細い棒は当たりの場所と見えている形が違うので、見えている形に付ける。
  readonly anchorOf: (spot: Element) => Element
  readonly fill: (spot: Element) => readonly Node[]
}

// 暦のマスや時計の棒に置くと出る札。マウスは置いたあいだだけ出し、クリックすると出たままにして、中のページを開けるようにする。
// 指は長く押すと出し、離すかタップすると出たままにする。出たままの札は、ほかのところを押すか Esc で消える。
const setupTip = (slide: HTMLElement, spots: TipSpots): Watched => {
  const card = document.createElement("div")
  card.className = "peek"
  card.setAttribute("aria-hidden", "true")
  slide.append(card)
  let shown: Element | null = null
  let pinned = false
  let held = false

  const show = (spot: Element): void => {
    if (spot === shown) return
    shown?.classList.remove("is-peeked")
    spots.anchorOf(shown ?? spot).classList.remove("is-peeked")
    shown = spot
    spot.classList.add("is-peeked")
    spots.anchorOf(spot).classList.add("is-peeked")
    card.replaceChildren(...spots.fill(spot))
    const box = spots.anchorOf(spot).getBoundingClientRect()
    const width = card.offsetWidth
    const left = Math.min(window.innerWidth - width - 8, Math.max(8, box.left + box.width / 2 - width / 2))
    const above = box.top - card.offsetHeight - 10
    card.style.left = `${left}px`
    card.style.top = `${above > 8 ? above : Math.min(window.innerHeight - card.offsetHeight - 8, box.bottom + 10)}px`
    card.classList.add("is-shown")
  }

  const hide = (): void => {
    if (shown !== null) {
      shown.classList.remove("is-peeked")
      spots.anchorOf(shown).classList.remove("is-peeked")
    }
    shown = null
    pinned = false
    held = false
    card.classList.remove("is-shown", "is-pinned")
    card.setAttribute("aria-hidden", "true")
  }

  const pin = (spot: Element): void => {
    show(spot)
    pinned = true
    card.classList.add("is-pinned")
    card.removeAttribute("aria-hidden")
  }

  const spotAt = (at: Point): Element | null => {
    const found = document.elementFromPoint(at.x, at.y)
    return found === null ? null : spots.spotOf(found)
  }

  spots.area.addEventListener("pointermove", (event) => {
    if (!(event instanceof PointerEvent) || event.pointerType !== "mouse" || pinned) return
    // すき間では消さない。消すと、マスからマスへ動かすたびに点滅する。
    const spot = event.target instanceof Element ? spots.spotOf(event.target) : null
    if (spot !== null) show(spot)
  })
  spots.area.addEventListener("pointerleave", (event) => {
    if (event instanceof PointerEvent && event.pointerType === "mouse" && !pinned) hide()
  })

  // 画面を送るクリックより先に受ける。出たままの札があるあいだの押し下げは、札を閉じるか、別の場所へ付け替えるだけにする。
  window.addEventListener(
    "click",
    (event) => {
      if (!slide.classList.contains("is-active") || !(event.target instanceof Element)) return
      const target = event.target
      if (card.contains(target)) {
        if (target.closest("a") === null) event.preventDefault()
        return
      }
      const spot = spots.spotOf(target)
      if (spot !== null) {
        event.preventDefault()
        pin(spot)
        return
      }
      if (pinned) {
        event.preventDefault()
        hide()
      }
    },
    true,
  )
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && pinned) hide()
  })

  const holding = watchHold(spots.area as HTMLElement, {
    hold: (at) => {
      const spot = spotAt(at)
      if (spot === null) return
      held = true
      show(spot)
    },
    move: (at, isHeld) => {
      const spot = isHeld ? spotAt(at) : null
      if (spot !== null) show(spot)
    },
    // 長く押して離したら、出たままにする。離した指で、札の中のページを開けるようにするため。
    release: () => {
      if (held && shown !== null) pin(shown)
      else if (!pinned) hide()
      held = false
    },
  })
  return { holding, reset: hide }
}

const setupCalendarTip = (data: WrappedData, slide: HTMLElement): Watched | null => {
  const calendar = slide.querySelector(".calendar")
  if (calendar === null) return null
  return setupTip(slide, {
    area: calendar,
    spotOf: (target) => target.closest(".cell"),
    anchorOf: (spot) => spot,
    fill: (spot) => {
      const index = Number((spot as HTMLElement).dataset.day)
      const chars = data.charsByDayOfYear[index] ?? 0
      const pages = data.pagesByDayOfYear[index] ?? []
      const head = document.createElement("p")
      const day = document.createElement("b")
      day.textContent = dateLabel(data.year, index)
      head.append(day, chars > 0 ? ` ${num(chars)}文字` : " 書かなかった日")
      return [head, ...(pages.length > 0 ? [pageLinks(pages)] : [])]
    },
  })
}

const setupClockTip = (data: WrappedData, slide: HTMLElement): Watched | null => {
  const clock = slide.querySelector(".clock")
  if (clock === null) return null
  return setupTip(slide, {
    area: clock,
    spotOf: (target) => target.closest(".hour-hit"),
    anchorOf: (spot) => slide.querySelector(`.spoke[data-hour="${(spot as SVGElement).dataset.hour}"]`) ?? spot,
    fill: (spot) => {
      const hour = Number((spot as SVGElement).dataset.hour)
      const chars = data.charsByHour[hour] ?? 0
      const pages = data.pagesByHour[hour] ?? []
      const head = document.createElement("p")
      const label = document.createElement("b")
      label.textContent = `${hour}時台`
      head.append(label, chars > 0 ? ` ${num(chars)}文字` : " 書かなかった時間")
      if (pages.length === 0) return [head]
      const sub = document.createElement("p")
      sub.className = "peek-sub"
      sub.textContent = "この時間によく書いたページ"
      return [head, sub, pageLinks(pages)]
    },
  })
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

interface PreviewOf {
  readonly title: string
  readonly preview: readonly PreviewLine[]
}

// ページの名前に指やマウスを置くと、そのページの始めの行を、Cosense のリンクの見本のように出す。
// 読まれたページの一覧 (data-preview) と、つながりの図のまわりのページ (data-linking)、プロジェクトの一覧 (data-project) で使う。
// anchorOf は札を横に付ける要素。行の全体に付けると、横に入る場所が無くなる。
const setupPreview = (
  slide: HTMLElement,
  selector: string,
  entryOf: (spot: HTMLElement) => PreviewOf | undefined,
  anchorOf?: (spot: HTMLElement) => Element,
): Watched | null => {
  const spots = [...slide.querySelectorAll<HTMLElement>(selector)]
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
    const entry = entryOf(spot)
    if (entry === undefined) return
    shownSpot?.classList.remove("is-peeked")
    shownSpot = spot
    spot.classList.add("is-peeked")
    const title = document.createElement("p")
    title.className = "card-title"
    title.textContent = entry.title
    const list = document.createElement("ul")
    for (const line of entry.preview) list.append(lineOf(line.text, line.indent))
    const empty = document.createElement("p")
    empty.className = "page-peek-empty"
    empty.textContent = "文字の行はありませんでした"
    card.replaceChildren(title, entry.preview.length > 0 ? list : empty)
    // 画面の右半分にある名前には左に、左半分にある名前には右に出す。横に入らなければ、名前の上か下に出す。
    // 一覧の行は順位の数字ごと避ける。見出しは、左の列の全体でなく、ページ名のところに付ける。
    const anchor = anchorOf?.(spot) ?? (spot instanceof HTMLLIElement || spot.matches("a") ? spot : (spot.querySelector("a") ?? spot))
    const box = anchor.getBoundingClientRect()
    const width = card.offsetWidth
    const height = card.offsetHeight
    const besideLeft = box.left - width - 16
    const besideRight = box.right + 16
    const toLeft = box.left + box.width / 2 > window.innerWidth / 2
    const beside = toLeft ? (besideLeft >= 8 ? besideLeft : null) : besideRight + width <= window.innerWidth - 8 ? besideRight : null
    if (beside !== null) {
      card.style.left = `${beside}px`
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
    return found instanceof Element ? found.closest<HTMLElement>(selector) : null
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
      if (holding() && event.target instanceof Element && event.target.closest(selector) !== null) event.preventDefault()
    },
    true,
  )
  slide.addEventListener("contextmenu", (event) => {
    if (holding()) event.preventDefault()
  })
  return { holding, reset: hide }
}

// プロジェクトの札の行。数は Cosense の太字の記法で書き、見本の中で太く出す。分からない数の行は出さない。
const projectLines = (entry: WrappedData["projects"][number]): PreviewLine[] =>
  [
    entry.projectPages === null ? null : `いまのページ数 [* ${num(entry.projectPages)}]ページ`,
    entry.members === null ? null : `参加している人 [* ${num(entry.members)}]人`,
    `今年あなたが作ったページ [* ${num(entry.pagesCreated)}]ページ`,
    `今年あなたが足した文字 [* ${num(entry.count)}]文字`,
  ].flatMap((text) => (text === null ? [] : [{ text, indent: 1 }]))

// 月や曜日の棒の札の行。プロジェクトの札と同じく、数を太字の記法で書く。
const periodLines = (stats: PeriodStats, days: string): PreviewLine[] =>
  [
    `書き込んだ文字 [* ${num(stats.chars)}]文字`,
    `書き込んだ行 [* ${num(stats.lines)}]行`,
    `書き込んだページ [* ${num(stats.pages)}]ページ`,
    `作ったページ [* ${num(stats.pagesCreated)}]ページ`,
    `${days} [* ${num(stats.activeDays)}]日`,
  ].map((text) => ({ text, indent: 1 }))

const periodOf = (data: WrappedData, spot: HTMLElement): PreviewOf | undefined => {
  const index = Number(spot.dataset.index)
  if (spot.dataset.period === "month") {
    const stats = data.byMonth[index]
    return stats === undefined ? undefined : { title: `${data.year}年${index + 1}月`, preview: periodLines(stats, "書いた日") }
  }
  const stats = data.byWeekday[index]
  const name = weekdayName(index)
  return stats === undefined ? undefined : { title: `${name}曜日`, preview: periodLines(stats, `書いた${name}曜日`) }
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
  const section = (id: string): HTMLElement | undefined => sections.find((candidate) => candidate.id === id)
  const calendar = section("calendar")
  const rhythm = section("rhythm")
  const hours = section("hours")
  const topics = section("topics")
  const linked = section("linked")
  const viewed = section("viewed")
  const scripts = section("scripts")
  const projects = section("projects")
  const watched = [
    calendar === undefined ? null : setupCalendarTip(data, calendar),
    rhythm === undefined
      ? null
      : setupPreview(rhythm, "[data-period]", (spot) => periodOf(data, spot), (spot) => spot.querySelector(".bar-fill") ?? spot),
    hours === undefined ? null : setupClockTip(data, hours),
    topics === undefined ? null : setupPull(topics),
    linked === undefined
      ? null
      : setupPreview(linked, "[data-linking]", (spot) => data.mostLinked[0]?.linkedFrom[Number(spot.dataset.linking)]),
    viewed === undefined
      ? null
      : setupPreview(viewed, "[data-preview]", (spot) => {
          const entry = data.mostViewed[Number(spot.dataset.preview)]
          return entry === undefined ? undefined : { title: entry.item.title, preview: entry.preview }
        }),
    scripts === undefined ? null : setupCaret(scripts),
    projects === undefined
      ? null
      : setupPreview(
          projects,
          "[data-project]",
          (spot) => {
            const entry = data.projects[Number(spot.dataset.project)]
            return entry === undefined ? undefined : { title: `/${entry.item}`, preview: projectLines(entry) }
          },
          (spot) => spot.querySelector(".hbar-name") ?? spot,
        ),
  ].filter((part) => part !== null)
  return {
    holding: () => watched.some((part) => part.holding()),
    reset: () => {
      for (const part of watched) part.reset()
    },
  }
}
