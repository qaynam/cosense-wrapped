import { describe, expect, it } from "vitest"

import { createPoliteFetch, fetchPageListChunk } from "../src/cosense.js"

const noSleep = async (): Promise<void> => {}

describe("createPoliteFetch", () => {
  it("429 と 5xx は待ってからやり直し、Retry-After に従う", async () => {
    const statuses = [429, 503, 200]
    const waits: number[] = []
    const fetch = createPoliteFetch({
      intervalMs: 0,
      sleep: async (ms) => {
        waits.push(ms)
      },
      fetch: async () =>
        new Response("{}", { status: statuses.shift()!, headers: { "retry-after": "3" } }),
    })
    const response = await fetch("https://cosense.example/api/x")
    expect(response.status).toBe(200)
    expect(waits).toEqual([3000, 3000])
  })

  it("要求を 1 本ずつ送る", async () => {
    let running = 0
    let most = 0
    const fetch = createPoliteFetch({
      intervalMs: 0,
      sleep: noSleep,
      fetch: async () => {
        running += 1
        most = Math.max(most, running)
        await new Promise((resolve) => setTimeout(resolve, 5))
        running -= 1
        return new Response("{}")
      },
    })
    await Promise.all([fetch("a"), fetch("b"), fetch("c")])
    expect(most).toBe(1)
  })
})

describe("fetchPageListChunk", () => {
  it("書いた人 (users) を残して読み、トークンはヘッダにだけ載せる", async () => {
    let seen: { url: string; headers: HeadersInit | undefined } | null = null
    const fetch = (async (url: string, init?: RequestInit) => {
      seen = { url, headers: init?.headers }
      return Response.json({
        count: 1,
        pages: [{ id: "p1", title: "T", updated: 5, pin: 0, user: { id: "u1" }, users: [{ id: "u1" }, { id: "u2" }] }],
      })
    }) as typeof globalThis.fetch
    const chunk = await fetchPageListChunk(fetch, "https://cosense.example", "secret-token", "a/b", 1000)
    expect(chunk.pages[0]).toMatchObject({ id: "p1", creatorId: "u1", editorIds: ["u1", "u2"], views: 0 })
    expect(seen!.url).toBe("https://cosense.example/api/pages/a%2Fb?sort=updated&limit=1000&skip=1000")
    expect(seen!.url).not.toContain("secret-token")
  })

  it("失敗の文にトークンを入れない", async () => {
    const fetch = (async () => new Response("no", { status: 401 })) as typeof globalThis.fetch
    const error = await fetchPageListChunk(fetch, "https://cosense.example", "secret-token", "p", 0).then(
      () => new Error("reject されなかった"),
      (caught: unknown) => caught as Error,
    )
    expect(error.message).toContain("not accepted")
    expect(error.message).not.toContain("secret-token")
  })
})
