import type { WrappedData } from "../../../src/model/wrapped"
import { EMBEDDED_DATA_ID } from "../../../src/standalone"
import { attachInputs, createDeck } from "./navigation/deck"
import { fitSlides } from "./navigation/fit"
import { buildIntro, buildTimeline } from "./navigation/motion"
import { setupLive } from "./live"
import { setupShare } from "./share/share"
import { esc } from "./slides/format"
import { buildSlides, emptySlides, type Slide } from "./slides/slides"

// null のあいだは曲のボタンを出さない。曲の権利を確かめられないものを、リポジトリに置かないため。
const MUSIC_SRC: string | null = null

// 保存した 1 つのファイルでは、データをページの中に持っている。
const embedded = document.getElementById(EMBEDDED_DATA_ID)

const loadData = async (): Promise<WrappedData | null> => {
  if (embedded !== null) return JSON.parse(embedded.textContent ?? "null") as WrappedData
  // astro dev には data.json が無いので、作り物のデータをその場で作る。import.meta.env.DEV の中に置くのは、
  // parser や集計のコードを本番のページの束に入れないため。
  if (import.meta.env.DEV) {
    const [{ buildWrapped }, { demoInput }] = await Promise.all([
      import("../../../src/stats/analyze"),
      import("../../../src/stats/demo"),
    ])
    return buildWrapped(demoInput(new Date().getFullYear()), { demo: true })
  }
  try {
    const response = await fetch("./data.json", { cache: "no-store", credentials: "same-origin" })
    return response.ok ? ((await response.json()) as WrappedData) : null
  } catch {
    return null
  }
}

const render = (root: HTMLElement, slides: readonly Slide[], data: WrappedData): HTMLElement[] => {
  root.innerHTML = slides
    .map(
      (slide, index) =>
        `<section class="slide theme-${slide.theme}" id="${slide.id}" aria-roledescription="スライド" aria-label="${index + 1} / ${slides.length}"><div class="slide-inner">${slide.html}</div></section>`,
    )
    .join("")
  if (data.demo) document.querySelector("[data-demo]")?.removeAttribute("hidden")
  // 保存した 1 つのファイルには、計算方法のページが無い。
  if (embedded !== null) for (const link of root.querySelectorAll('a[href="./about/"]')) link.remove()
  // 行の中のリンクは Cosense のページを指す。同じタブで開くと、振り返りの途中から戻れなくなる。
  for (const anchor of root.querySelectorAll<HTMLAnchorElement>(".rendered a[href]")) {
    anchor.target = "_blank"
    anchor.rel = "noopener noreferrer"
  }
  for (const image of root.querySelectorAll<HTMLImageElement>(".icon-photo img")) {
    image.addEventListener("error", () => {
      const holder = image.parentElement
      if (holder === null) return
      holder.classList.remove("icon-photo")
      holder.textContent = holder.dataset.initial ?? "?"
    })
  }
  document.title = `${data.user.displayName} の ${data.year}年 — cosense-wrapped`
  return [...root.querySelectorAll<HTMLElement>(".slide")]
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

const setupChrome = (sections: readonly HTMLElement[]) => {
  const progress = document.querySelector<HTMLElement>("[data-progress]")
  if (progress !== null) progress.innerHTML = sections.map(() => "<i></i>").join("")
  const segments = [...(progress?.querySelectorAll<HTMLElement>("i") ?? [])]
  const counter = document.querySelector<HTMLElement>("[data-counter]")
  const prev = document.querySelector<HTMLButtonElement>("[data-prev]")
  const next = document.querySelector<HTMLButtonElement>("[data-next]")
  return (index: number): void => {
    for (const [at, segment] of segments.entries()) {
      segment.classList.toggle("is-done", at < index)
      segment.classList.toggle("is-current", at === index)
    }
    if (counter !== null) counter.textContent = `${index + 1} / ${sections.length}`
    if (prev !== null) prev.disabled = index === 0
    if (next !== null) next.disabled = index === sections.length - 1
    const id = sections[index]?.id
    if (id !== undefined) history.replaceState(null, "", index === 0 ? location.pathname : `#${id}`)
  }
}

const main = async (): Promise<void> => {
  const root = document.querySelector<HTMLElement>("[data-slides]")
  if (root === null) return
  const data = await loadData()
  if (data === null) {
    root.innerHTML = `<section class="slide theme-paper is-active"><div class="slide-inner"><h1 class="headline">集計データが見つかりません</h1><p class="lede">このページは、<code>cosense-wrapped</code> を実行したときに表示される URL から開いてください。集計データ（<code>data.json</code>）が見つからないか、読み込めませんでした。</p></div></section>`
    return
  }
  const sections = render(root, data.totals.lines > 0 ? buildSlides(data) : emptySlides(data), data)
  setupMusic()
  await document.fonts.ready
  fitSlides(sections)
  window.addEventListener("resize", () => fitSlides(sections))

  const start = Math.max(0, sections.findIndex((section) => `#${section.id}` === location.hash))
  const showChrome = setupChrome(sections)
  const live = setupLive(sections, data)
  const deck = createDeck({
    sections,
    build: (section, handed) => (section.id === "intro" ? buildIntro(section) : buildTimeline(section, handed)),
    start,
    onLeave: live.reset,
    onChange: showChrome,
  })
  showChrome(start)
  attachInputs(deck, root, live.holding)

  document.querySelector("[data-prev]")?.addEventListener("click", () => deck.step(-1))
  document.querySelector("[data-next]")?.addEventListener("click", () => deck.step(1))
  for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-restart]")) {
    link.addEventListener("click", (event) => {
      event.preventDefault()
      deck.go(0)
    })
  }
  await setupShare(root, data)
}

main().catch((error: unknown) => {
  const root = document.querySelector<HTMLElement>("[data-slides]")
  if (root !== null) root.innerHTML = `<p class="fatal">表示できませんでした: ${esc(String(error))}</p>`
})
