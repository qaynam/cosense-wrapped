import { HttpClient, HttpClientError, type HttpClientShape } from "@cosense-toolbox/api/effect"
import { Clock, Duration, Effect, Either, Layer, Ref } from "effect"

import { CollectEvent, Progress } from "./progress.js"

// 3 本にしたのは、ブラウザで Cosense を開いたときより少なくするため (ブラウザは 1 つのホストへ 6 本まで張る)。
// 1 本ずつだと、プロジェクトが多い人は 10 分かかっていた。
export const DEFAULT_CONCURRENCY = 3

export interface PoliteOptions {
  readonly concurrency: number
  readonly intervalMs: number
  readonly fetch?: typeof globalThis.fetch
}

export type RetryPlan =
  | { readonly kind: "rateLimited"; readonly waitMs: number }
  | { readonly kind: "server"; readonly waitMs: number }
  | { readonly kind: "network"; readonly waitMs: number }

const RATE_LIMIT_RETRIES = 5
const SERVER_RETRIES = 3
const NETWORK_RETRIES = 3

export const retryAfterMs = (header: string | null, nowMs: number): number | null => {
  if (header === null || header.trim() === "") return null
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const at = Date.parse(header)
  return Number.isNaN(at) ? null : Math.max(0, at - nowMs)
}

export const retryPlanForStatus = (
  status: number,
  retryAfter: string | null,
  attempt: number,
  nowMs: number,
): RetryPlan | null => {
  const told = retryAfterMs(retryAfter, nowMs)
  if (status === 429) {
    if (attempt >= RATE_LIMIT_RETRIES) return null
    return { kind: "rateLimited", waitMs: Math.min(300_000, told ?? 5_000 * 2 ** attempt) }
  }
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    if (attempt >= SERVER_RETRIES) return null
    return { kind: "server", waitMs: Math.min(60_000, told ?? 1_000 * 2 ** attempt) }
  }
  return null
}

export const retryPlanForNetwork = (attempt: number): RetryPlan | null =>
  attempt >= NETWORK_RETRIES ? null : { kind: "network", waitMs: 1_000 * 2 ** attempt }

const cancelBody = (response: Response): Effect.Effect<void> =>
  Effect.promise(() => response.body?.cancel().catch(() => undefined) ?? Promise.resolve())

export const makePoliteHttpClient = (options: PoliteOptions): Effect.Effect<HttpClientShape, never, Progress> =>
  Effect.gen(function* () {
    const progress = yield* Progress
    const fetchImpl = options.fetch ?? globalThis.fetch
    const lanes = yield* Effect.makeSemaphore(options.concurrency)
    const pausedUntil = yield* Ref.make(0)
    const narrowed = yield* Ref.make(false)

    const waitOutPause = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const until = yield* Ref.get(pausedUntil)
      if (until > now) yield* Effect.sleep(Duration.millis(until - now))
    })

    // 429 のあとは残りも 1 本にする。待つだけで同じ本数に戻すと、すぐにまた 429 になる。
    // 本数を減らすのにセマフォを作り直さないのは、いま待っている要求を取りこぼさないため。
    const narrowToOne = Effect.gen(function* () {
      const already = yield* Ref.getAndSet(narrowed, true)
      if (already || options.concurrency <= 1) return null
      yield* Effect.forkDaemon(lanes.take(options.concurrency - 1))
      return 1
    })

    // 間隔を、応答を返す前に待つのでなく枠を空けるのを遅らせて作るのは、受け取った側の処理まで遅らせないため。
    const inLane = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> =>
      Effect.acquireUseRelease(
        lanes.take(1),
        () => effect,
        () => Effect.asVoid(Effect.forkDaemon(Effect.zipRight(Effect.sleep(options.intervalMs), lanes.release(1)))),
      )

    const sendOnce = (input: string, init: RequestInit): Effect.Effect<Response, HttpClientError> =>
      inLane(
        Effect.zipRight(
          waitOutPause,
          Effect.tryPromise({
            try: (signal) => fetchImpl(input, { ...init, signal: init.signal ?? signal }),
            catch: (cause) => new HttpClientError({ cause }),
          }),
        ),
      )

    const send = (input: string, init: RequestInit, attempt: number): Effect.Effect<Response, HttpClientError> =>
      Effect.gen(function* () {
        const outcome = yield* Effect.either(sendOnce(input, init))
        if (Either.isLeft(outcome)) {
          const plan = retryPlanForNetwork(attempt)
          if (plan === null) return yield* Effect.fail(outcome.left)
          yield* progress.emit(CollectEvent.BackedOff({ status: 0, waitMs: plan.waitMs, narrowedTo: null }))
          yield* Effect.sleep(Duration.millis(plan.waitMs))
          return yield* send(input, init, attempt + 1)
        }
        const response = outcome.right
        const now = yield* Clock.currentTimeMillis
        const plan = retryPlanForStatus(response.status, response.headers.get("retry-after"), attempt, now)
        if (plan === null) return response
        yield* cancelBody(response)
        if (plan.kind === "rateLimited") {
          yield* Ref.update(pausedUntil, (until) => Math.max(until, now + plan.waitMs))
          const narrowedTo = yield* narrowToOne
          yield* progress.emit(CollectEvent.BackedOff({ status: response.status, waitMs: plan.waitMs, narrowedTo }))
        } else {
          yield* progress.emit(CollectEvent.BackedOff({ status: response.status, waitMs: plan.waitMs, narrowedTo: null }))
          yield* Effect.sleep(Duration.millis(plan.waitMs))
        }
        return yield* send(input, init, attempt + 1)
      })

    return { fetch: (input, init) => send(input, init, 0) }
  })

export const PoliteHttpClient = (options: PoliteOptions): Layer.Layer<HttpClient, never, Progress> =>
  Layer.effect(HttpClient, makePoliteHttpClient(options))
