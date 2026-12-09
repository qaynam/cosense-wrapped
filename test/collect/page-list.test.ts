import { HttpClient, httpClientOf } from "@cosense-toolbox/api/effect"
import { Effect, Either, Option, Redacted } from "effect"
import { describe, expect, it } from "vitest"

import { fetchListedPageAt, fetchPageListChunk } from "../../src/collect/page-list.js"
import { isScanComplete, mergeById } from "../../src/collect/scan.js"

const PAT = Redacted.make(`pat_${"0f".repeat(32)}`)

const run = <A, E>(effect: Effect.Effect<A, E, HttpClient>, fetch: typeof globalThis.fetch) =>
  Effect.runPromise(Effect.either(Effect.provideService(effect, HttpClient, httpClientOf(fetch))))

const listed = (id: string, updated: number, pin = 0) => ({
  id,
  title: id,
  created: 0,
  updated,
  views: 0,
  linked: 0,
  pin,
  creatorId: "",
  editorIds: [],
})

describe("fetchPageListChunk", () => {
  it("ページを書いた人 (users) を残し、トークンは URL に入れずヘッダにだけ載せる", async () => {
    const seen: { url: string; headers: Headers }[] = []
    const fetch = (async (url: string, init?: RequestInit) => {
      seen.push({ url, headers: new Headers(init?.headers) })
      return Response.json({
        count: 1,
        pages: [{ id: "p1", title: "T", created: 1, updated: 5, pin: 0, user: { id: "u1" }, users: [{ id: "u1" }, { id: "u2" }] }],
      })
    }) as typeof globalThis.fetch
    const chunk = await run(
      fetchPageListChunk({ origin: "https://cosense.example", pat: PAT, project: "a/b", skip: 1000 }),
      fetch,
    )
    expect(Either.getOrThrow(chunk).pages[0]).toMatchObject({
      id: "p1",
      creatorId: "u1",
      editorIds: ["u1", "u2"],
      views: 0,
    })
    expect(seen[0]!.url).toBe("https://cosense.example/api/pages/a%2Fb?sort=updated&limit=1000&skip=1000")
    expect(seen[0]!.url).not.toContain(Redacted.value(PAT))
    expect(seen[0]!.headers.get("x-personal-access-token")).toBe(Redacted.value(PAT))
  })

  it("401 は AuthError に、形の合わない応答は ParseError になり、どちらの中身にもトークンが無い", async () => {
    const unauthorized = await run(
      fetchPageListChunk({ origin: "https://cosense.example", pat: PAT, project: "p", skip: 0 }),
      (async () => new Response("no", { status: 401 })) as typeof globalThis.fetch,
    )
    const malformed = await run(
      fetchPageListChunk({ origin: "https://cosense.example", pat: PAT, project: "p", skip: 0 }),
      (async () => Response.json({ pages: "not a list" })) as typeof globalThis.fetch,
    )
    expect(Either.flip(unauthorized).pipe(Either.getOrThrow)._tag).toBe("AuthError")
    expect(Either.flip(malformed).pipe(Either.getOrThrow)._tag).toBe("ParseError")
    expect(JSON.stringify([unauthorized, malformed])).not.toContain(Redacted.value(PAT))
  })
})

describe("isScanComplete", () => {
  it("ピン留めのページが古くても、ピン留めでないページがその年より新しいあいだは読み続ける", () => {
    const chunk = { count: 5000, pages: [listed("pinned", 10, 1), ...Array.from({ length: 999 }, (_, i) => listed(`p${i}`, 900))] }
    expect(isScanComplete(chunk, 1000, 500)).toBe(false)
  })

  it("ピン留めでないページがその年より古くなったら、残りを読まずに終える", () => {
    const chunk = { count: 5000, pages: Array.from({ length: 1000 }, (_, i) => listed(`p${i}`, i === 999 ? 100 : 900)) }
    expect(isScanComplete(chunk, 1000, 500)).toBe(true)
  })

  it("最後の一覧を読んだら終える", () => {
    expect(isScanComplete({ count: 3, pages: [listed("a", 900)] }, 3, 500)).toBe(true)
  })
})

describe("mergeById", () => {
  it("続きから読んだページは、同じ id の古いものを置き換える", () => {
    expect(mergeById([listed("a", 1), listed("b", 1)], [listed("a", 2)])).toEqual([listed("a", 2), listed("b", 1)])
  })
})

describe("fetchListedPageAt", () => {
  it("一覧の skip 番目の 1 ページだけを求め、一覧がそれより短ければ無いとする", async () => {
    const urls: string[] = []
    const fetch = (async (url: string) => {
      urls.push(url)
      const skip = Number(new URL(url).searchParams.get("skip"))
      return Response.json({ count: 1, pages: skip === 0 ? [{ id: "p1", title: "T", created: 1, updated: 5 }] : [] })
    }) as typeof globalThis.fetch
    const at = (skip: number) => run(fetchListedPageAt({ origin: "https://cosense.example", pat: PAT, project: "p", skip }), fetch)
    expect(Either.getOrThrow(await at(0)).pipe(Option.map((page) => page.id))).toEqual(Option.some("p1"))
    expect(Either.getOrThrow(await at(1))).toEqual(Option.none())
    expect(urls[0]).toBe("https://cosense.example/api/pages/p?sort=updated&limit=1&skip=0")
  })
})
