/**
 * 端末でトークンを入力してもらう。打った文字は表示しない。
 * 端末でなければ (パイプやCI)、聞かずに `undefined` を返す。
 */
export const readSecret = (prompt: string): Promise<string | undefined> => {
  const input = process.stdin
  if (!input.isTTY || !process.stderr.isTTY) return Promise.resolve(undefined)
  process.stderr.write(prompt)
  return new Promise((resolve) => {
    let value = ""
    input.setRawMode(true)
    input.resume()
    input.setEncoding("utf8")
    const finish = (result: string | undefined): void => {
      input.setRawMode(false)
      input.pause()
      input.off("data", onData)
      process.stderr.write("\n")
      resolve(result)
    }
    const onData = (chunk: string): void => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n") return finish(value)
        if (char === "\u0003") {
          finish(undefined)
          process.exit(130)
        }
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1)
        else if (char >= " ") value += char
      }
    }
    input.on("data", onData)
  })
}
