import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { HttpClient, httpClientOf } from "@cosense-toolbox/api/effect"
import { Effect, Layer, Option, Redacted } from "effect"
import { describe, expect, it } from "vitest"

import { Cache, cachePath, FileCache } from "../../src/collect/cache.js"
import { type CollectEvent, Progress } from "../../src/collect/progress.js"
import { countYearPages, type ScanRequest, ScanState, scanProject } from "../../src/collect/scan.js"

const PAT = Redacted.make(`pat_${"0f".repeat(32)}`)
const KEY = ["me", "2026", "scan", "big-project"]
const CUTOFF = 1_000_000
const OLD = 10

interface Shape {
  readonly total: number
  // 先頭のピン留めのページの数。どれも去年より前に更新されている。
  readonly pins?: number
  // 一覧の先頭から、その年より前に更新された最初のページの手前までの数。
  readonly boundary: number
}

// 更新が新しい順の一覧。100 ページに 1 つが自分のページ。
const project = ({ total, pins = 0, boundary }: Shape) => {
  const requests: { readonly skip: number; readonly limit: number }[] = []
  const pageAt = (n: number) => ({
    id: `p${n}`,
    title: `page ${n}`,
    created: 1,
    updated: n < pins ? OLD : n < boundary ? CUTOFF + (boundary - n) : CUTOFF - (n - boundary) - 1,
    pin: n < pins ? 1 : 0,
    users: n % 100 === 0 ? [{ id: "me" }] : [],
  })
  const fetch = (async (url: string) => {
    const params = new URL(url).searchParams
    const skip = Number(params.get("skip"))
    const limit = Number(params.get("limit"))
    requests.push({ skip, limit })
    const pages = Array.from({ length: Math.max(0, Math.min(limit, total - skip)) }, (_, i) => pageAt(skip + i))
    return Response.json({ count: total, pages })
  }) as typeof globalThis.fetch
  return {
    fetch,
    chunks: () => requests.filter((request) => request.limit === 1000).map((request) => request.skip),
    probes: () => requests.filter((request) => request.limit === 1).map((request) => request.skip),
  }
}

const request = (listPages: number): ScanRequest => ({
  origin: "https://cosense.example",
  pat: PAT,
  project: "big-project",
  index: 0,
  cacheKey: KEY,
  meId: "me",
  cutoff: CUTOFF,
  listPages,
  refresh: false,
})

const layerOf = (root: string, fetch: typeof globalThis.fetch, events: CollectEvent[]) =>
  Layer.mergeAll(
    FileCache(root),
    Layer.succeed(HttpClient, httpClientOf(fetch)),
    Layer.succeed(Progress, { emit: (event) => Effect.sync(() => events.push(event)) }),
  )

const scan = async (root: string, fetch: typeof globalThis.fetch, listPages: number) => {
  const events: CollectEvent[] = []
  const scanned = await Effect.runPromise(Effect.provide(scanProject(request(listPages)), layerOf(root, fetch, events)))
  const saved = await Effect.runPromise(
    Effect.provide(Effect.flatMap(Cache, (cache) => cache.read(KEY, ScanState)), FileCache(root)),
  )
  return { scanned, events, saved: Option.getOrThrow(saved) }
}

const cacheRoot = () => mkdtemp(join(tmpdir(), "scan-"))

const writeState = async (root: string, value: object) => {
  const file = `${cachePath(root, KEY)}.json`
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ savedAt: Date.now(), value: { candidates: [], ...value } }))
}

describe("scanProject", () => {
  it("全ページが上限以下なら、数えずに、その年の境目まで読む", async () => {
    const list = project({ total: 9_000, boundary: 2_500 })
    const { scanned, saved } = await scan(await cacheRoot(), list.fetch, 10_000)
    expect(list.probes()).toEqual([])
    expect(list.chunks()).toEqual([0, 1000, 2000])
    expect(scanned).toMatchObject({ total: 9_000, skippedYearPages: null })
    expect(scanned.candidates).toHaveLength(25)
    expect(saved.yearPages).toBeUndefined()
  })

  it("全ページが上限より多いと、1 ページずつの要求で境目までの数を数え、上限以下なら読む", async () => {
    const list = project({ total: 100_000, pins: 5, boundary: 4_321 })
    const { scanned, saved, events } = await scan(await cacheRoot(), list.fetch, 10_000)
    expect(list.probes().length).toBeGreaterThan(0)
    expect(list.probes().length).toBeLessThanOrEqual(17)
    expect(list.probes().every((skip) => skip >= 1000)).toBe(true)
    expect(saved.yearPages).toBe(4_321)
    expect(list.chunks()).toEqual([0, 1000, 2000, 3000, 4000])
    expect(scanned.skippedYearPages).toBeNull()
    expect(scanned.candidates).toHaveLength(43)
    expect(events.some((event) => event._tag === "ListCounting")).toBe(true)
  })

  it("数えたページが上限より多ければ、一覧を読み進めずに、候補を返さずに飛ばす", async () => {
    const list = project({ total: 100_000, boundary: 20_000 })
    const { scanned, saved, events } = await scan(await cacheRoot(), list.fetch, 10_000)
    expect(list.chunks()).toEqual([0])
    expect(scanned).toEqual({ candidates: [], total: 100_000, skippedYearPages: 20_000 })
    expect(saved).toMatchObject({ complete: false, nextSkip: 1000, yearPages: 20_000 })
    expect(events.filter((event) => event._tag === "ListSkipped")).toEqual([
      expect.objectContaining({ index: 0, yearPages: 20_000, limit: 10_000 }),
    ])
  })

  it("同じ上限で動かし直すと、数え直さず、読みもせずに飛ばす", async () => {
    const root = await cacheRoot()
    await scan(root, project({ total: 100_000, boundary: 20_000 }).fetch, 10_000)
    const again = project({ total: 100_000, boundary: 20_000 })
    const { scanned } = await scan(root, again.fetch, 10_000)
    expect([...again.chunks(), ...again.probes()]).toEqual([])
    expect(scanned.skippedYearPages).toBe(20_000)
  })

  it("上限を上げて動かすと、数え直さずに、読んだところから境目まで読む", async () => {
    const root = await cacheRoot()
    await scan(root, project({ total: 100_000, boundary: 20_000 }).fetch, 10_000)
    const more = project({ total: 100_000, boundary: 20_000 })
    const { scanned, saved } = await scan(root, more.fetch, 30_000)
    expect(more.probes()).toEqual([])
    expect(more.chunks()).toEqual(Array.from({ length: 20 }, (_, i) => (i + 1) * 1000))
    expect(scanned.skippedYearPages).toBeNull()
    expect(scanned.candidates).toHaveLength(200)
    expect(saved.complete).toBe(true)
  })

  it("上限の回数まで読んだら、境目に届いていなくても読み終え、上限を上げるとその続きを読む", async () => {
    const root = await cacheRoot()
    // 数えたあとに多くのページが更新され、境目が数えた位置より後ろへずれた。
    await writeState(root, { complete: false, nextSkip: 1000, reads: 1, total: 100_000, yearPages: 2_000 })
    const list = project({ total: 100_000, boundary: 50_000 })
    const { scanned } = await scan(root, list.fetch, 3_000)
    expect(list.chunks()).toEqual([1000, 2000])
    expect(scanned.skippedYearPages).toBeNull()
    const more = project({ total: 100_000, boundary: 50_000 })
    await scan(root, more.fetch, 5_000)
    expect(more.chunks()).toEqual([3000, 4000])
  })

  describe("読んだ回数と数えたページを持たない、前の版のキャッシュ", () => {
    it("読み終えていたものは、そのまま使う", async () => {
      const root = await cacheRoot()
      await writeState(root, { complete: true, nextSkip: 2000, total: 100_000 })
      const list = project({ total: 100_000, boundary: 20_000 })
      const { scanned } = await scan(root, list.fetch, 10_000)
      expect([...list.chunks(), ...list.probes()]).toEqual([])
      expect(scanned.skippedYearPages).toBeNull()
    })

    it("途中までのものは、読んだところから先で境目を数えてから、続きを読む", async () => {
      const root = await cacheRoot()
      await writeState(root, { complete: false, nextSkip: 2000, total: 100_000 })
      const list = project({ total: 100_000, boundary: 4_321 })
      const { saved } = await scan(root, list.fetch, 10_000)
      expect(list.probes().every((skip) => skip >= 2000)).toBe(true)
      expect(saved).toMatchObject({ yearPages: 4_321, complete: true })
      expect(list.chunks()).toEqual([2000, 3000, 4000])
    })
  })
})

describe("countYearPages", () => {
  it("ピン留めのページは、更新が古くてもその年の側に数えて、境目を見つける", async () => {
    const list = project({ total: 4_000, pins: 1_500, boundary: 1_510 })
    const counted = await Effect.runPromise(
      Effect.provide(countYearPages(request(1000), 0, 4_000), Layer.succeed(HttpClient, httpClientOf(list.fetch))),
    )
    expect(counted).toBe(1_510)
    expect(list.probes().some((skip) => skip < 1_500)).toBe(true)
    expect(list.chunks()).toEqual([])
  })

  it("数えているあいだに一覧が短くなったら、無いところを一覧の終わりとみなす", async () => {
    const list = project({ total: 3_000, boundary: 5_000 })
    const counted = await Effect.runPromise(
      Effect.provide(countYearPages(request(1000), 1000, 8_000), Layer.succeed(HttpClient, httpClientOf(list.fetch))),
    )
    expect(counted).toBe(3_000)
  })
})
