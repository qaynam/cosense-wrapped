import { CARD_SIZES, type CardContent, type CardFormat } from "./card-content"

// 画面の HTML を画像にする道具 (html2canvas など) を使わずに canvas へ描き直すのは、画面と同じ見た目を
// 写すと、見出しに出ているページ名まで画像に入ってしまうため。カードには cardContent が選んだものだけを描く。

const CAPTION = "1年分の Cosense 振り返り"

const COLORS = {
  link: "#3d72f5",
  paper: "#fefefe",
  ink: "#1f2328",
  inkSoft: "#5b6068",
  lemon: "#ffe45c",
  code: "#342d9c",
  badgeInk: "#c4462f",
  mint: "#2fae80",
  rose: "#d9487c",
}

const TILE_ACCENTS = [COLORS.lemon, COLORS.badgeInk, COLORS.mint, COLORS.rose, COLORS.code, COLORS.link, COLORS.lemon, COLORS.mint]

const DISPLAY = '"Bricolage Grotesque Variable", "Hiragino Sans", "Noto Sans JP", sans-serif'
const BODY = '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", sans-serif'
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'

type Ctx = CanvasRenderingContext2D

const setFont = (ctx: Ctx, weight: number, size: number, family: string, condensed = false): void => {
  ctx.font = `${weight} ${size}px ${family}`
  if ("fontStretch" in ctx) ctx.fontStretch = condensed ? "condensed" : "normal"
}

const fitText = (ctx: Ctx, text: string, maxWidth: number): string => {
  if (ctx.measureText(text).width <= maxWidth) return text
  const chars = [...text]
  for (let end = chars.length - 1; end > 0; end--) {
    const candidate = `${chars.slice(0, end).join("")}…`
    if (ctx.measureText(candidate).width <= maxWidth) return candidate
  }
  return "…"
}

const fittedSize = (ctx: Ctx, text: string, maxWidth: number, start: number, weight: number, family: string, condensed: boolean): number => {
  let size = start
  setFont(ctx, weight, size, family, condensed)
  while (size > 24 && ctx.measureText(text).width > maxWidth) {
    size -= 4
    setFont(ctx, weight, size, family, condensed)
  }
  return size
}

// タイルの位置を乱数にしないのは、保存するたびに違う画像にならないようにするため。
const drawBackdrop = (ctx: Ctx, width: number, height: number): void => {
  ctx.fillStyle = COLORS.link
  ctx.fillRect(0, 0, width, height)
  const spots: readonly (readonly [number, number, number])[] = [
    [-0.04, 0.78, -8],
    [0.9, -0.06, 7],
    [0.83, 0.86, -5],
    [0.36, -0.1, 4],
  ]
  ctx.save()
  ctx.globalAlpha = 0.09
  ctx.fillStyle = COLORS.paper
  const side = Math.min(width, height) * 0.3
  for (const [x, y, r] of spots) {
    ctx.save()
    ctx.translate(x * width + side / 2, y * height + side / 2)
    ctx.rotate((r * Math.PI) / 180)
    ctx.beginPath()
    ctx.roundRect(-side / 2, -side / 2, side, side, 10)
    ctx.fill()
    ctx.restore()
  }
  ctx.restore()
}

const yearSize = (ctx: Ctx, year: number, maxWidth: number, start: number): number =>
  fittedSize(ctx, `[${year}]`, maxWidth, start, 800, DISPLAY, true)

const BRICOLAGE_DIGIT_HEIGHT_RATIO = 0.72

const drawYear = (ctx: Ctx, year: number, x: number, baseline: number, size: number, align: "left" | "center"): void => {
  const digits = String(year)
  setFont(ctx, 300, size, DISPLAY, true)
  const bracketWidth = ctx.measureText("[").width
  setFont(ctx, 800, size, DISPLAY, true)
  const digitsWidth = ctx.measureText(digits).width
  const total = bracketWidth * 2 + digitsWidth + size * 0.04
  const left = align === "center" ? x - total / 2 : x
  ctx.textAlign = "left"
  ctx.textBaseline = "alphabetic"
  setFont(ctx, 300, size, DISPLAY, true)
  ctx.fillStyle = COLORS.lemon
  ctx.fillText("[", left, baseline)
  ctx.fillText("]", left + bracketWidth + digitsWidth + size * 0.04, baseline)
  setFont(ctx, 800, size, DISPLAY, true)
  ctx.fillStyle = COLORS.paper
  ctx.fillText(digits, left + bracketWidth + size * 0.02, baseline)
}

const drawAvatar = (ctx: Ctx, photo: HTMLImageElement | null, initial: string, cx: number, cy: number, radius: number): void => {
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.fillStyle = COLORS.paper
  ctx.fill()
  ctx.beginPath()
  ctx.arc(cx, cy, radius - 4, 0, Math.PI * 2)
  ctx.clip()
  if (photo !== null) {
    const scale = Math.max((radius * 2) / photo.naturalWidth, (radius * 2) / photo.naturalHeight)
    const [w, h] = [photo.naturalWidth * scale, photo.naturalHeight * scale]
    ctx.drawImage(photo, cx - w / 2, cy - h / 2, w, h)
  } else {
    ctx.fillStyle = COLORS.code
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2)
    setFont(ctx, 800, radius, DISPLAY)
    ctx.fillStyle = COLORS.paper
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(initial, cx, cy + radius * 0.05)
  }
  ctx.restore()
}

const drawTile = (ctx: Ctx, index: number, stat: CardContent["stats"][number], x: number, y: number, w: number, h: number, scale: number): void => {
  ctx.save()
  ctx.shadowColor = "rgb(0 0 0 / 18%)"
  ctx.shadowBlur = 14 * scale
  ctx.shadowOffsetY = 4 * scale
  ctx.fillStyle = COLORS.paper
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 6 * scale)
  ctx.fill()
  ctx.restore()
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 6 * scale)
  ctx.clip()
  ctx.fillStyle = TILE_ACCENTS[index % TILE_ACCENTS.length]!
  ctx.fillRect(x, y, w, 7 * scale)
  ctx.restore()

  const pad = 20 * scale
  ctx.textAlign = "left"
  ctx.textBaseline = "alphabetic"
  setFont(ctx, 700, 18 * scale, BODY)
  ctx.fillStyle = COLORS.inkSoft
  ctx.fillText(fitText(ctx, stat.label, w - pad * 2), x + pad, y + pad + 22 * scale)

  const valueSize = Math.min(54 * scale, h * 0.46)
  setFont(ctx, 800, valueSize, DISPLAY, true)
  ctx.fillStyle = COLORS.ink
  const baseline = y + h - pad
  ctx.fillText(stat.value, x + pad, baseline)
  const valueWidth = ctx.measureText(stat.value).width
  setFont(ctx, 700, 20 * scale, BODY)
  ctx.fillStyle = COLORS.link
  ctx.fillText(stat.unit, x + pad + valueWidth + 6 * scale, baseline)
}

const drawTitles = (ctx: Ctx, titles: CardContent["titles"], x: number, y: number, width: number, scale: number, align: "left" | "center"): number => {
  let at = y
  ctx.textAlign = align
  const anchor = align === "center" ? x + width / 2 : x
  for (const title of titles) {
    setFont(ctx, 700, 17 * scale, BODY)
    ctx.fillStyle = "rgb(255 255 255 / 75%)"
    ctx.fillText(title.label, anchor, at + 18 * scale)
    setFont(ctx, 800, 25 * scale, BODY)
    ctx.fillStyle = COLORS.paper
    const bracketed = `[${title.value}]`
    ctx.fillText(fitText(ctx, bracketed, width), anchor, at + 50 * scale)
    at += 64 * scale
  }
  return at
}

const drawLandscape = (ctx: Ctx, content: CardContent, photo: HTMLImageElement | null): void => {
  const { width, height } = CARD_SIZES.landscape
  drawBackdrop(ctx, width, height)
  const margin = 56
  ctx.textBaseline = "alphabetic"
  ctx.textAlign = "left"
  setFont(ctx, 500, 22, MONO)
  ctx.fillStyle = "rgb(255 255 255 / 85%)"
  ctx.fillText("cosense-wrapped", margin, margin + 22)
  ctx.textAlign = "right"
  setFont(ctx, 800, 24, BODY)
  ctx.fillStyle = COLORS.lemon
  ctx.fillText(content.hashtag, width - margin, margin + 22)

  const leftWidth = 440
  const gridY = 116
  const room = height - margin - gridY
  const titleRows = (left: number) => Math.max(0, Math.min(content.titles.length, Math.floor(left / 64)))
  const crowded = content.person !== null || content.titles.length > 0
  const size = yearSize(ctx, content.year, leftWidth, crowded ? 150 : 196)
  const head = size * BRICOLAGE_DIGIT_HEIGHT_RATIO + 52
  const personHeight = content.person !== null ? 96 : 0
  const titles = content.titles.slice(0, titleRows(room - head - personHeight - 24))
  const blockHeight = head + personHeight + (titles.length > 0 ? 24 + titles.length * 64 : 0)
  // 左の塊を、右の数字の並びと上下の真ん中でそろえる。上に詰めると、名前を入れないときに下半分が空く。
  const top = gridY + (room - blockHeight) / 2
  const baseline = top + size * BRICOLAGE_DIGIT_HEIGHT_RATIO
  drawYear(ctx, content.year, margin, baseline, size, "left")
  ctx.textAlign = "left"
  setFont(ctx, 800, 30, BODY)
  ctx.fillStyle = COLORS.paper
  ctx.fillText(fitText(ctx, CAPTION, leftWidth), margin, baseline + 52)

  let y = baseline + 82
  if (content.person !== null) {
    drawAvatar(ctx, photo, content.person.initial, margin + 30, y + 30, 30)
    setFont(ctx, 800, 28, BODY)
    ctx.fillStyle = COLORS.paper
    ctx.textAlign = "left"
    ctx.textBaseline = "middle"
    ctx.fillText(fitText(ctx, content.person.displayName, leftWidth - 80), margin + 76, y + 31)
    ctx.textBaseline = "alphabetic"
    y += personHeight
  }
  drawTitles(ctx, titles, margin, y + (titles.length > 0 ? 6 : 0), leftWidth, 1, "left")

  const gridX = 540
  const gap = 14
  const tileW = (width - margin - gridX - gap) / 2
  const tileH = (height - margin - gridY - gap * 3) / 4
  content.stats.slice(0, 8).forEach((stat, index) => {
    const column = index % 2
    const row = Math.floor(index / 2)
    drawTile(ctx, index, stat, gridX + column * (tileW + gap), gridY + row * (tileH + gap), tileW, tileH, 1)
  })
}

const drawPortrait = (ctx: Ctx, content: CardContent, photo: HTMLImageElement | null): void => {
  const { width, height } = CARD_SIZES.portrait
  drawBackdrop(ctx, width, height)
  const margin = 80
  ctx.textBaseline = "alphabetic"
  ctx.textAlign = "center"
  setFont(ctx, 500, 32, MONO)
  ctx.fillStyle = "rgb(255 255 255 / 85%)"
  ctx.fillText("cosense-wrapped", width / 2, 170)
  setFont(ctx, 800, 46, BODY)
  ctx.fillStyle = COLORS.lemon
  ctx.fillText(content.hashtag, width / 2, height - 110)

  const [areaTop, areaBottom] = [230, height - 190]
  const crowded = content.person !== null || content.titles.length > 0
  const size = yearSize(ctx, content.year, width - margin * 2, crowded ? 240 : 300)
  const gap = 24
  const tileW = (width - margin * 2 - gap) / 2
  const tileH = crowded ? 160 : 178
  const head = size * BRICOLAGE_DIGIT_HEIGHT_RATIO + 90
  const personHeight = content.person !== null ? 140 : 60
  const tilesHeight = 4 * tileH + 3 * gap
  const fixed = head + 40 + personHeight + tilesHeight
  const titles = content.titles.slice(0, Math.max(0, Math.floor((areaBottom - areaTop - fixed - 56) / 96)))
  const blockHeight = fixed + (titles.length > 0 ? 56 + titles.length * 96 : 0)
  // 中身の塊を、上の名札と下のハッシュタグのあいだで真ん中に置く。上に詰めると、数字だけのときに下が空く。
  const baseline = areaTop + (areaBottom - areaTop - blockHeight) / 2 + size * BRICOLAGE_DIGIT_HEIGHT_RATIO

  drawYear(ctx, content.year, width / 2, baseline, size, "center")
  ctx.textAlign = "center"
  setFont(ctx, 800, 46, BODY)
  ctx.fillStyle = COLORS.paper
  ctx.fillText(fitText(ctx, CAPTION, width - margin * 2), width / 2, baseline + 90)

  let y = baseline + 130
  if (content.person !== null) {
    setFont(ctx, 800, 42, BODY)
    const name = fitText(ctx, content.person.displayName, width - margin * 2 - 140)
    const nameWidth = ctx.measureText(name).width
    const left = width / 2 - (96 + 24 + nameWidth) / 2
    drawAvatar(ctx, photo, content.person.initial, left + 48, y + 48, 48)
    ctx.textAlign = "left"
    ctx.textBaseline = "middle"
    ctx.fillStyle = COLORS.paper
    ctx.fillText(name, left + 120, y + 50)
    ctx.textBaseline = "alphabetic"
  }
  y += personHeight

  content.stats.slice(0, 8).forEach((stat, index) => {
    const column = index % 2
    const row = Math.floor(index / 2)
    drawTile(ctx, index, stat, margin + column * (tileW + gap), y + row * (tileH + gap), tileW, tileH, 1.5)
  })
  y += tilesHeight + 56

  drawTitles(ctx, titles, margin, y, width - margin * 2, 1.5, "center")
}

export const drawCard = (canvas: HTMLCanvasElement, content: CardContent, format: CardFormat, photo: HTMLImageElement | null): void => {
  const { width, height } = CARD_SIZES[format]
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")
  if (ctx === null) return
  ctx.clearRect(0, 0, width, height)
  if (format === "landscape") drawLandscape(ctx, content, photo)
  else drawPortrait(ctx, content, photo)
}
