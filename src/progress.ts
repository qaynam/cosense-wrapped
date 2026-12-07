/** どこまで進んだかを stderr に出す。stdout は汚さない。 */
export interface Progress {
  /** 残る行。 */
  log(text: string): void
  /** 次の update で置き換わる行。端末なら同じ場所に描き直す。 */
  update(text: string): void
  /** update が描いた行を消す。 */
  clear(): void
}

export const createProgress = (stream: NodeJS.WriteStream = process.stderr): Progress => {
  const tty = stream.isTTY === true
  let shown = false
  let lastPlain = 0

  const clear = (): void => {
    if (tty && shown) stream.write("\r\x1b[2K")
    shown = false
  }

  return {
    log(text) {
      clear()
      stream.write(`${text}\n`)
    },
    update(text) {
      if (tty) {
        const width = Math.max(20, (stream.columns ?? 80) - 1)
        const fitted = [...text].length > width ? `${[...text].slice(0, width - 1).join("")}…` : text
        stream.write(`\r\x1b[2K${fitted}`)
        shown = true
        return
      }
      const now = Date.now()
      if (now - lastPlain < 5000) return
      lastPlain = now
      stream.write(`${text}\n`)
    },
    clear,
  }
}

export const silentProgress: Progress = { log() {}, update() {}, clear() {} }
