// 文字数でなく表示の桁で数えるのは、日本語の行が端末の幅を超えて折り返し、描き直す行数がずれて画面が崩れるため。

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g

export const stripAnsi = (text: string): string => text.replace(ANSI, "")

const isWide = (codePoint: number): boolean =>
  (codePoint >= 0x1100 && codePoint <= 0x115f) ||
  (codePoint >= 0x2e80 && codePoint <= 0xa4cf && codePoint !== 0x303f) ||
  (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
  (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
  (codePoint >= 0xfe30 && codePoint <= 0xfe4f) ||
  (codePoint >= 0xff00 && codePoint <= 0xff60) ||
  (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
  (codePoint >= 0x1f300 && codePoint <= 0x1f64f) ||
  (codePoint >= 0x1f900 && codePoint <= 0x1f9ff) ||
  (codePoint >= 0x20000 && codePoint <= 0x3fffd)

const charWidth = (char: string): number => (isWide(char.codePointAt(0) ?? 0) ? 2 : 1)

export const widthOf = (text: string): number => [...stripAnsi(text)].reduce((total, char) => total + charWidth(char), 0)

// 端末に折り返させないのは、行の頭の印 (│ など) が 2 行目に付かず、どこからが続きか分からなくなるため。
// 読点、なければ空白で切るのは、語の途中で切れるのを減らすため。
export const wrapToWidth = (text: string, width: number): string[] => {
  const lines: string[] = []
  let rest = [...text]
  while (widthOf(rest.join("")) > width && width > 0) {
    let fits = 0
    let used = 0
    for (const char of rest) {
      used += charWidth(char)
      if (used > width) break
      fits++
    }
    const head = rest.slice(0, fits)
    const comma = Math.max(head.lastIndexOf("、"), head.lastIndexOf("。"))
    const space = head.lastIndexOf(" ")
    const take = comma >= fits / 3 ? comma + 1 : space >= fits / 3 ? space + 1 : Math.max(1, fits)
    lines.push(rest.slice(0, take).join("").trimEnd())
    rest = [...rest.slice(take).join("").trimStart()]
  }
  return [...lines, rest.join("")]
}

export const padEnd = (text: string, width: number): string => text + " ".repeat(Math.max(0, width - widthOf(text)))

// 切ったあとに色を戻すのは、戻さないと次の行まで色が残るため。
export const truncate = (text: string, width: number): string => {
  if (widthOf(text) <= width) return text
  const parts = text.split(/(\x1b\[[0-9;?]*[A-Za-z])/)
  let used = 0
  let out = ""
  for (const part of parts) {
    if (part.startsWith("\x1b[")) {
      out += part
      continue
    }
    for (const char of part) {
      const next = charWidth(char)
      if (used + next > width - 1) return `${out}…${parts.length > 1 ? "\x1b[0m" : ""}`
      out += char
      used += next
    }
  }
  return out
}
