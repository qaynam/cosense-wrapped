// ページの見本に出す 1 行を、Cosense の記法の見た目ごとに切り分ける。
// HTML を組み立てずに片に分けるのは、ページの文字をそのまま textContent に入れて、記法のふりをした文字を HTML として読ませないため。

export type Piece =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "link"; readonly text: string }
  | { readonly kind: "strong"; readonly text: string }

const NOTATION = /\[([^[\]]+)\]|(^|\s)#([^\s#]+)/g
const DECORATION = /^[*/\-_!~]+\s+(.+)$/
const ICON = /\.icon(\*\d+)?$/
const URL_PART = /https?:\/\/\S+/

const inBrackets = (inner: string): Piece | null => {
  if (ICON.test(inner)) return null
  const decorated = DECORATION.exec(inner)
  if (decorated !== null) return { kind: "strong", text: decorated[1]! }
  // [タイトル URL] と [URL タイトル] は、タイトルだけを見せる。URL だけなら URL を見せる。
  const label = inner.replace(URL_PART, "").trim()
  return { kind: "link", text: label === "" ? inner.trim() : label }
}

export const piecesOf = (line: string): Piece[] => {
  const pieces: Piece[] = []
  const text = (value: string): void => {
    if (value === "") return
    const previous = pieces.at(-1)
    if (previous?.kind === "text") pieces[pieces.length - 1] = { kind: "text", text: previous.text + value }
    else pieces.push({ kind: "text", text: value })
  }
  let last = 0
  for (const match of line.matchAll(NOTATION)) {
    text(line.slice(last, match.index))
    if (match[1] !== undefined) {
      const piece = inBrackets(match[1])
      if (piece !== null) pieces.push(piece)
    } else {
      text(match[2] ?? "")
      pieces.push({ kind: "link", text: `#${match[3]}` })
    }
    last = (match.index ?? 0) + match[0].length
  }
  text(line.slice(last))
  return pieces
}
