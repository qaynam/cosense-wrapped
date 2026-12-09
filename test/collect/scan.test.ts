import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { HttpClient, httpClientOf } from "@cosense-toolbox/api/effect"
import { Effect, Layer, Option, Redacted } from "effect"
import { describe, expect, it } from "vitest"

import { Cache, cachePath, FileCache } from "../../src/collect/cache.js"
import { type CollectEvent, Progress } from "../../src/collect/progress.js"
import { type ScanRequest, ScanState, scanProject } from "../../src/collect/scan.js"

const PAT = Redacted.make(`pat_${"0f".repeat(32)}`)
const KEY = ["me", "2026", "scan", "big-project"]
const TOTAL = 100_000

// 更新が新しい順に、どこまで読んでも今年のページが続く、大きいプロジェクトの一覧。100 ページに 1 つが自分のページ。
const bigProject = () => {
  const skips: number[] = []
  const fetch = (async (url: string) => {
    const skip = Number(new URL(url).searchParams.get("skip"))
    skips.push(skip)
    const pages = Array.from({ length: 1000 }, (_, i) => {
      const n = skip + i
      return { id: `p${n}`, title: `page ${n}`, created: 1, updated: 2000, users: n % 100 === 0 ? [{ id: "me" }] : [] }
    })
    return Response.json({ count: TOTAL, pages })
  }) as typeof globalThis.fetch
  return { fetch, skips }
}

const request = (maxReads: number): ScanRequest => ({
  origin: "https://cosense.example",
  pat: PAT,
  project: "big-project",
  index: 0,
  cacheKey: KEY,
  meId: "me",
  cutoff: 1000,
  maxReads,
  refresh: false,
})

const scan = async (root: string, fetch: typeof globalThis.fetch, maxReads: number) => {
  const events: CollectEvent[] = []
  const layer = Layer.mergeAll(
    FileCache(root),
    Layer.succeed(HttpClient, httpClientOf(fetch)),
    Layer.succeed(Progress, { emit: (event) => Effect.sync(() => events.push(event)) }),
  )
  const scanned = await Effect.runPromise(Effect.provide(scanProject(request(maxReads)), layer))
  const saved = await Effect.runPromise(
    Effect.provide(Effect.flatMap(Cache, (cache) => cache.read(KEY, ScanState)), FileCache(root)),
  )
  return { scanned, events, saved: Option.getOrThrow(saved) }
}

const cacheRoot = () => mkdtemp(join(tmpdir(), "scan-"))

describe("scanProject", () => {
  it("一覧を上限の回数まで読んだら、続きを読まずに止める", async () => {
    const list = bigProject()
    const { scanned, events } = await scan(await cacheRoot(), list.fetch, 3)
    expect(list.skips).toEqual([0, 1000, 2000])
    expect(scanned.capped).toBe(true)
    expect(scanned.total).toBe(TOTAL)
    expect(scanned.candidates.map((page) => page.id)).toHaveLength(30)
    expect(events.filter((event) => event._tag === "ListCapped")).toEqual([
      expect.objectContaining({ index: 0, listed: 3000 }),
    ])
  })

  it("止めたことは、終わっていない状態と読んだ回数としてキャッシュに残る", async () => {
    const { saved } = await scan(await cacheRoot(), bigProject().fetch, 3)
    expect(saved).toMatchObject({ complete: false, reads: 3, nextSkip: 3000, total: TOTAL })
  })

  it("同じ上限で 2 回目を動かしても、一覧を読み直さず、止めたまま候補を返す", async () => {
    const root = await cacheRoot()
    await scan(root, bigProject().fetch, 3)
    const again = bigProject()
    const { scanned } = await scan(root, again.fetch, 3)
    expect(again.skips).toEqual([])
    expect(scanned.capped).toBe(true)
    expect(scanned.candidates).toHaveLength(30)
  })

  it("上限を上げて動かすと、止めたところから続きを読む", async () => {
    const root = await cacheRoot()
    await scan(root, bigProject().fetch, 3)
    const more = bigProject()
    const { scanned, saved } = await scan(root, more.fetch, 5)
    expect(more.skips).toEqual([3000, 4000])
    expect(scanned.capped).toBe(true)
    expect(scanned.candidates).toHaveLength(50)
    expect(saved).toMatchObject({ reads: 5, nextSkip: 5000 })
  })

  it("最後まで読めたプロジェクトは、上限に届いても止めたことにしない", async () => {
    const fetch = (async () =>
      Response.json({
        count: 3,
        pages: [1, 2, 3].map((n) => ({ id: `p${n}`, title: `page ${n}`, created: 1, updated: 2000, users: [{ id: "me" }] })),
      })) as typeof globalThis.fetch
    const { scanned, events, saved } = await scan(await cacheRoot(), fetch, 1)
    expect(scanned.capped).toBe(false)
    expect(saved.complete).toBe(true)
    expect(events.some((event) => event._tag === "ListCapped")).toBe(false)
  })

  describe("読んだ回数を持たない、前の版のキャッシュ", () => {
    const writeOldState = async (root: string, state: { complete: boolean; nextSkip: number }) => {
      const file = `${cachePath(root, KEY)}.json`
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, JSON.stringify({ savedAt: Date.now(), value: { ...state, total: TOTAL, candidates: [] } }))
    }

    it("読んだところまでを読んだ回数とみなし、上限を超えていれば続きを読まない", async () => {
      const root = await cacheRoot()
      await writeOldState(root, { complete: false, nextSkip: 5000 })
      const list = bigProject()
      const { scanned } = await scan(root, list.fetch, 3)
      expect(list.skips).toEqual([])
      expect(scanned.capped).toBe(true)
    })

    it("上限に届いていなければ、その続きから上限まで読む", async () => {
      const root = await cacheRoot()
      await writeOldState(root, { complete: false, nextSkip: 2000 })
      const list = bigProject()
      const { saved } = await scan(root, list.fetch, 4)
      expect(list.skips).toEqual([2000, 3000])
      expect(saved).toMatchObject({ reads: 4, nextSkip: 4000 })
    })

    it("読み終えていたものは、そのまま使う", async () => {
      const root = await cacheRoot()
      await writeOldState(root, { complete: true, nextSkip: 2000 })
      const list = bigProject()
      const { scanned } = await scan(root, list.fetch, 1)
      expect(list.skips).toEqual([])
      expect(scanned.capped).toBe(false)
    })
  })
})
