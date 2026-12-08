import type { HttpClientShape } from "@cosense-toolbox/api/effect"
import { Effect, Layer } from "effect"
import { describe, expect, it } from "vitest"

import { makePoliteHttpClient, retryAfterMs, retryPlanForStatus } from "../../src/collect/http.js"
import { type CollectEvent, Progress } from "../../src/collect/progress.js"

const clientWith = async (
  fetch: typeof globalThis.fetch,
  concurrency: number,
): Promise<{ client: HttpClientShape; events: CollectEvent[] }> => {
  const events: CollectEvent[] = []
  const progress = Layer.succeed(Progress, { emit: (event) => Effect.sync(() => void events.push(event)) })
  const client = await Effect.runPromise(
    Effect.provide(makePoliteHttpClient({ concurrency, intervalMs: 0, fetch }), progress),
  )
  return { client, events }
}

const send = (client: HttpClientShape, url: string) => Effect.runPromise(client.fetch(url, {}))

describe("retryPlanForStatus", () => {
  it("429 は Retry-After の秒数だけ待つ", () => {
    expect(retryPlanForStatus(429, "7", 0, 0)).toEqual({ kind: "rateLimited", waitMs: 7000 })
  })

  it("429 で Retry-After が無ければ、回を重ねるごとに長く待つ", () => {
    expect(retryPlanForStatus(429, null, 0, 0)?.waitMs).toBe(5000)
    expect(retryPlanForStatus(429, null, 2, 0)?.waitMs).toBe(20_000)
  })

  it("5xx は 3 回までやり直し、4 回目は諦める", () => {
    expect(retryPlanForStatus(503, null, 2, 0)).toEqual({ kind: "server", waitMs: 4000 })
    expect(retryPlanForStatus(503, null, 3, 0)).toBeNull()
  })

  it("404 や 401 はやり直さない", () => {
    expect(retryPlanForStatus(404, null, 0, 0)).toBeNull()
    expect(retryPlanForStatus(401, "5", 0, 0)).toBeNull()
  })
})

describe("retryAfterMs", () => {
  it("日時で渡された Retry-After は、今からの差にする", () => {
    expect(retryAfterMs("Thu, 01 Jan 1970 00:00:10 GMT", 4000)).toBe(6000)
  })
})

describe("makePoliteHttpClient", () => {
  it("同時に送る要求は concurrency 本までにする", async () => {
    let running = 0
    let most = 0
    const fetch = (async () => {
      running += 1
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 15))
      running -= 1
      return new Response("{}")
    }) as typeof globalThis.fetch
    const { client } = await clientWith(fetch, 3)
    await Promise.all(Array.from({ length: 9 }, (_, i) => send(client, `https://cosense.example/${i}`)))
    expect(most).toBe(3)
  })

  it("429 が返ったら Retry-After を守ってやり直し、そのあとは 1 本ずつにする", async () => {
    let running = 0
    let mostAfter429 = 0
    let limited = false
    const fetch = (async (url: string) => {
      if (url.endsWith("/first") && !limited) {
        limited = true
        return new Response("busy", { status: 429, headers: { "retry-after": "0" } })
      }
      running += 1
      if (limited) mostAfter429 = Math.max(mostAfter429, running)
      await new Promise((resolve) => setTimeout(resolve, 10))
      running -= 1
      return new Response("{}")
    }) as typeof globalThis.fetch
    const { client, events } = await clientWith(fetch, 3)
    const first = await send(client, "https://cosense.example/first")
    await Promise.all(Array.from({ length: 6 }, (_, i) => send(client, `https://cosense.example/${i}`)))
    expect(first.status).toBe(200)
    expect(mostAfter429).toBe(1)
    expect(events).toEqual([expect.objectContaining({ _tag: "BackedOff", status: 429, waitMs: 0, narrowedTo: 1 })])
  })

  it("5xx は間をあけてやり直し、続けば最後の応答を返す", async () => {
    let calls = 0
    const fetch = (async () => {
      calls += 1
      return new Response("down", { status: 502, headers: { "retry-after": "0" } })
    }) as typeof globalThis.fetch
    const { client } = await clientWith(fetch, 3)
    const response = await send(client, "https://cosense.example/x")
    expect(response.status).toBe(502)
    expect(calls).toBe(4)
  })
})
