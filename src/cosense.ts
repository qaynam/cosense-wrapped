/**
 * Cosense に負担をかけない読み方。要求は 1 本ずつ、間を空けて送り、混んでいると言われたら待つ。
 * 要求は {@link fetchPageListChunk} の 1 つを除き、ここの fetch を `fetch` オプションに渡した
 * `@cosense-toolbox/api` から送る。
 */

export interface PoliteFetchOptions {
  /** 要求を送り始める間隔の最小値。 */
  readonly intervalMs: number
  /** 429・5xx・接続の失敗のあと、やり直す回数。 */
  readonly retries?: number
  /** 混んでいるので待つ前に呼ぶ。遅い理由を利用者に伝えるため。 */
  readonly onBackoff?: (waitMs: number, status: number) => void
  readonly fetch?: typeof globalThis.fetch
  readonly sleep?: (ms: number) => Promise<void>
}

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504])

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** `Retry-After` の秒数か日時を、待つミリ秒にする。 */
const retryAfterMs = (header: string | null): number | null => {
  if (header === null) return null
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const at = Date.parse(header)
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now())
}

/**
 * 要求を 1 本ずつ、`intervalMs` 以上空けて送る fetch。429・5xx・接続の失敗では、
 * 待つ時間を延ばしながらやり直す。
 */
export const createPoliteFetch = (options: PoliteFetchOptions): typeof globalThis.fetch => {
  const { intervalMs, retries = 5, onBackoff } = options
  const fetchImpl = options.fetch ?? globalThis.fetch
  const sleep = options.sleep ?? defaultSleep
  let queue: Promise<unknown> = Promise.resolve()
  let lastStart = 0

  const once = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const wait = lastStart + intervalMs - Date.now()
    if (wait > 0) await sleep(wait)
    lastStart = Date.now()
    return fetchImpl(input, init)
  }

  const withRetries = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    for (let attempt = 0; ; attempt++) {
      let response: Response
      try {
        response = await once(input, init)
      } catch (error) {
        if (attempt >= retries || init?.signal?.aborted) throw error
        const waitMs = Math.min(60_000, Math.max(intervalMs, 1000) * 2 ** attempt)
        onBackoff?.(waitMs, 0)
        await sleep(waitMs)
        continue
      }
      if (!RETRY_STATUSES.has(response.status) || attempt >= retries) return response
      const waitMs = Math.min(
        120_000,
        retryAfterMs(response.headers.get("retry-after")) ?? Math.max(intervalMs, 2000) * 2 ** attempt,
      )
      await response.body?.cancel()
      onBackoff?.(waitMs, response.status)
      await sleep(waitMs)
    }
  }

  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const result = queue.then(() => withRetries(input, init))
    queue = result.catch(() => undefined)
    return result
  }) as typeof globalThis.fetch
}

/** ページ一覧の 1 ページ。全文を読むかを決めるのに要る項目だけを持つ。 */
export interface ListedPage {
  readonly id: string
  readonly title: string
  readonly created: number
  readonly updated: number
  readonly views: number
  readonly linked: number
  readonly pin: number
  readonly creatorId: string
  /** そのページに書いたことのある人全員。 */
  readonly editorIds: readonly string[]
}

/** ページ一覧を読めなかったこと。要求のヘッダは持たないので、トークンも持たない。 */
export class ListPagesError extends Error {
  constructor(
    readonly project: string,
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = "ListPagesError"
  }
}

interface RawUser {
  readonly id?: unknown
}

interface RawListedPage {
  readonly id?: unknown
  readonly title?: unknown
  readonly created?: unknown
  readonly updated?: unknown
  readonly views?: unknown
  readonly linked?: unknown
  readonly pin?: unknown
  readonly user?: RawUser | null
  readonly users?: readonly RawUser[]
}

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0)
const str = (value: unknown): string => (typeof value === "string" ? value : "")

export const PAGE_LIST_LIMIT = 1000

/**
 * ページ一覧を、更新の新しい順に 1 回分読む。
 *
 * これだけは `@cosense-toolbox/api` を通さずに送る。api の `listPages` が返す `PageSummary` は、
 * Cosense の応答にある `users` (そのページを書いた人) を落としている。これが無いと、10 万ページ級の
 * プロジェクトで自分が書いたページを探すのに、その年に更新された全ページを読むことになる。
 * `PageSummary` が `users` を返すようになったら、`listPages` に置き換える。
 */
export const fetchPageListChunk = async (
  fetch: typeof globalThis.fetch,
  origin: string,
  pat: string,
  project: string,
  skip: number,
): Promise<{ readonly count: number; readonly pages: readonly ListedPage[] }> => {
  const url = `${origin}/api/pages/${encodeURIComponent(project)}?sort=updated&limit=${PAGE_LIST_LIMIT}&skip=${skip}`
  const response = await fetch(url, { headers: { "x-personal-access-token": pat }, redirect: "manual" })
  if (!response.ok) {
    await response.body?.cancel()
    const reason =
      response.status === 401
        ? "the token was not accepted"
        : response.status === 403
          ? "no permission to read this project"
          : `HTTP ${response.status}`
    throw new ListPagesError(project, response.status, `Could not list the pages of ${project}: ${reason}`)
  }
  const body = (await response.json()) as { count?: unknown; pages?: readonly RawListedPage[] }
  return {
    count: num(body.count),
    pages: (body.pages ?? []).map((page) => ({
      id: str(page.id),
      title: str(page.title),
      created: num(page.created),
      updated: num(page.updated),
      views: num(page.views),
      linked: num(page.linked),
      pin: num(page.pin),
      creatorId: str(page.user?.id),
      editorIds: (page.users ?? []).map((user) => str(user.id)).filter((id) => id !== ""),
    })),
  }
}
