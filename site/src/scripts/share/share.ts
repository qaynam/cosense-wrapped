import type { WrappedData } from "../../../../src/model/wrapped"
import { fitSlides } from "../navigation/fit"
import { userPhoto } from "../slides/slides"
import { drawCard } from "./card"
import {
  type CardFormat,
  type CardOptions,
  cardContent,
  cardFileName,
  DEFAULT_CARD_OPTIONS,
  formatFor,
  shareText,
  xIntentUrl,
} from "./card-content"

const loadImage = (source: string | null): Promise<HTMLImageElement | null> =>
  source === null
    ? Promise.resolve(null)
    : new Promise((resolve) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => resolve(null)
        image.src = source
      })

const readOptions = (panel: HTMLElement): CardOptions => {
  const format = panel.querySelector<HTMLInputElement>('input[name="card-format"]:checked')?.value
  const included = (name: string) => panel.querySelector<HTMLInputElement>(`[data-include="${name}"]`)?.checked ?? false
  return {
    format: format === "portrait" ? "portrait" : DEFAULT_CARD_OPTIONS.format,
    includeName: included("name"),
    includeTitles: included("titles"),
  }
}

const toBlob = (canvas: HTMLCanvasElement): Promise<Blob | null> =>
  new Promise((resolve) => canvas.toBlob(resolve, "image/png"))

// 「保存」をボタンにせず <a download> にしておくのは、押した瞬間に書き出しを待たずに保存させるため。
// 押してから canvas を書き出すと、ブラウザによっては利用者の操作から外れたとみなされ、保存を止められる。
// 画像の形は、選ぶところを開くたびに画面の形から選び直す。自分で選んだあとは、その形を変えない。
export const setupShare = async (root: HTMLElement, data: WrappedData): Promise<void> => {
  const panel = root.querySelector<HTMLDetailsElement>("details[data-share]")
  const canvas = panel?.querySelector<HTMLCanvasElement>("[data-card]")
  const save = panel?.querySelector<HTMLAnchorElement>("[data-save]")
  const post = panel?.querySelector<HTMLAnchorElement>("[data-post]")
  const nativeShare = panel?.querySelector<HTMLButtonElement>("[data-native-share]")
  if (!panel || !canvas || !save || !post || !nativeShare) return

  const text = shareText(data)
  post.href = xIntentUrl(text)
  const photo = await loadImage(userPhoto(data))
  await Promise.all([
    document.fonts.load('800 100px "Bricolage Grotesque Variable"'),
    document.fonts.load('300 100px "Bricolage Grotesque Variable"'),
  ]).catch(() => undefined)

  let current: { readonly url: string; readonly file: File } | null = null
  let rendering = 0

  // 画面に並べた中身も、画像に入れるものに合わせる。画像だけが変わると、画面で見たものと保存したものが違ってしまう。
  // 中身の高さが変わるので、出し入れしたら画面に収め直す。収め直さないと、スマホでは下のハッシュタグが選ぶところに隠れる。
  const shows = [...root.querySelectorAll<HTMLElement>("[data-shows]")]
  const slide = panel.closest<HTMLElement>(".slide")
  const showIncluded = (options: CardOptions): void => {
    let changed = false
    for (const element of shows) {
      const hidden = !(element.dataset.shows === "name" ? options.includeName : options.includeTitles)
      changed ||= element.hidden !== hidden
      element.hidden = hidden
    }
    if (changed && slide !== null) fitSlides([slide])
  }

  const render = async (): Promise<void> => {
    const ticket = ++rendering
    const options = readOptions(panel)
    showIncluded(options)
    drawCard(canvas, cardContent(data, options), options.format, options.includeName ? photo : null)
    panel.dataset.format = options.format satisfies CardFormat
    const blob = await toBlob(canvas)
    if (blob === null || ticket !== rendering) return
    if (current !== null) URL.revokeObjectURL(current.url)
    const name = cardFileName(data.year, options.format)
    current = { url: URL.createObjectURL(blob), file: new File([blob], name, { type: "image/png" }) }
    save.href = current.url
    save.download = name
    nativeShare.hidden = !(navigator.canShare?.({ files: [current.file] }) ?? false)
  }

  let chosen = false
  const fitFormat = (): void => {
    if (chosen) return
    const format = formatFor(window.innerWidth, window.innerHeight)
    const radio = panel.querySelector<HTMLInputElement>(`input[name="card-format"][value="${format}"]`)
    if (radio !== null) radio.checked = true
  }

  panel.addEventListener("change", (event) => {
    if (event.target instanceof HTMLInputElement && event.target.name === "card-format") chosen = true
    void render()
  })
  panel.addEventListener("toggle", () => {
    if (!panel.open) return
    fitFormat()
    void render()
  })
  let resized = 0
  window.addEventListener("resize", () => {
    window.clearTimeout(resized)
    resized = window.setTimeout(() => {
      if (!panel.open || chosen) return
      fitFormat()
      void render()
    }, 200)
  })
  nativeShare.addEventListener("click", () => {
    if (current === null) return
    // 共有シートを閉じただけでも reject になるので、失敗として扱わない。
    navigator.share({ files: [current.file], text }).catch(() => undefined)
  })
  fitFormat()
  await render()
}
