export interface TerminalTraits {
  readonly color: "none" | "basic" | "truecolor"
  // パイプや CI のログで描き直さないのは、描き直しの制御文字がそのまま残って読めなくなるため。
  readonly canRedraw: boolean
  readonly columns: number
}

// 狭い端末ではプロジェクトごとの行を出さない。折り返すと描き直す行数がずれて、画面が崩れるため。
export const NARROW_COLUMNS = 60

export const detectTraits = (
  stream: { readonly isTTY?: boolean; readonly columns?: number },
  env: Readonly<Record<string, string | undefined>>,
): TerminalTraits => {
  const tty = stream.isTTY === true
  const dumb = env.TERM === "dumb"
  const ci = env.CI !== undefined && env.CI !== "" && env.CI !== "false"
  const noColor = env.NO_COLOR !== undefined && env.NO_COLOR !== ""
  const forced = env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "0" && env.FORCE_COLOR !== ""
  const truecolor = env.COLORTERM === "truecolor" || env.COLORTERM === "24bit"
  return {
    color: noColor || (!forced && (!tty || dumb)) ? "none" : truecolor ? "truecolor" : "basic",
    canRedraw: tty && !dumb && !ci,
    columns: tty ? Math.max(20, stream.columns ?? 80) : 80,
  }
}

export interface Paint {
  readonly link: (text: string) => string
  readonly year: (text: string) => string
  readonly done: (text: string) => string
  readonly warn: (text: string) => string
  readonly dim: (text: string) => string
  readonly bold: (text: string) => string
}

// 色を Cosense の画面から取ったのは、端末の表示でも何のツールか分かるようにするため (リンクの青、名札の朱、ふりかえりの黄色)。
const TRUECOLOR = { link: "38;2;98;140;255", year: "38;2;255;228;92", done: "38;2;47;174;128", warn: "38;2;255;160;140" }
const BASIC = { link: "94", year: "93", done: "32", warn: "91" }

const wrap = (open: string, close: string) => (text: string) => `\x1b[${open}m${text}\x1b[${close}m`

export const paintFor = (traits: TerminalTraits): Paint => {
  if (traits.color === "none") {
    const plain = (text: string) => text
    return { link: plain, year: plain, done: plain, warn: plain, dim: plain, bold: plain }
  }
  const codes = traits.color === "truecolor" ? TRUECOLOR : BASIC
  return {
    link: wrap(codes.link, "39"),
    year: wrap(codes.year, "39"),
    done: wrap(codes.done, "39"),
    warn: wrap(codes.warn, "39"),
    dim: wrap("2", "22"),
    bold: wrap("1", "22"),
  }
}
