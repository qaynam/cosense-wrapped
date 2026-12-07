/**
 * 取ったものを手元に残し、もう一度動かしたときに続きから読めるようにする。
 * トークンは書かない。ファイルにあるのは Cosense の答えだけ。
 */
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export const defaultCacheRoot = (): string => {
  const xdg = process.env.XDG_CACHE_HOME
  return join(xdg !== undefined && xdg !== "" ? xdg : join(homedir(), ".cache"), "cosense-wrapped")
}

/** どんな文字列も、区切りを含まず `.` や `..` にもならないファイル名にする。 */
const segment = (part: string): string => encodeURIComponent(part).replace(/^\./, "%2E")

interface Stamped<T> {
  readonly savedAt: number
  readonly value: T
}

export class Cache {
  constructor(readonly root: string) {}

  path(...parts: readonly string[]): string {
    return join(this.root, ...parts.map(segment))
  }

  /** `parts` に残した値。無いか、`maxAgeMs` より古ければ `null`。 */
  async read<T>(parts: readonly string[], maxAgeMs = Number.POSITIVE_INFINITY): Promise<T | null> {
    try {
      const stamped = JSON.parse(await readFile(`${this.path(...parts)}.json`, "utf8")) as Stamped<T>
      return Date.now() - stamped.savedAt <= maxAgeMs ? stamped.value : null
    } catch {
      return null
    }
  }

  async write(parts: readonly string[], value: unknown): Promise<void> {
    const file = `${this.path(...parts)}.json`
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    const temporary = `${file}.${process.pid}.tmp`
    await writeFile(temporary, JSON.stringify({ savedAt: Date.now(), value } satisfies Stamped<unknown>), {
      mode: 0o600,
    })
    await rename(temporary, file)
  }

  async remove(parts: readonly string[]): Promise<void> {
    await rm(this.path(...parts), { recursive: true, force: true })
  }
}
