import type { WrappedData } from "../../../../src/model/wrapped"
import { userPhoto } from "../slides/slides"
import { drawCard } from "./card"
import {
  type CardFormat,
  type CardOptions,
  cardContent,
  cardFileName,
  DEFAULT_CARD_OPTIONS,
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
export const setupShare = async (root: HTMLElement, data: WrappedData): Promise<void> => {
  const panel = root.querySelector<HTMLElement>("[data-share]")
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

  const render = async (): Promise<void> => {
    const ticket = ++rendering
    const options = readOptions(panel)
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

  panel.addEventListener("change", () => void render())
  nativeShare.addEventListener("click", () => {
    if (current === null) return
    // 共有シートを閉じただけでも reject になるので、失敗として扱わない。
    navigator.share({ files: [current.file], text }).catch(() => undefined)
  })
  await render()
}
