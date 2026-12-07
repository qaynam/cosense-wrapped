/**
 * 自分が入っている全プロジェクトから、その年に自分が書いたページを集める。
 * 取ったものはキャッシュに残し、途中で止めても次はそこから続ける。
 */
import { CosenseApiError, createCosenseApi } from "@cosense-toolbox/api"

import { linkCandidates, titleKey } from "./analyze.js"
import type { Cache } from "./cache.js"
import { createPoliteFetch, fetchPageListChunk, type ListedPage, PAGE_LIST_LIMIT } from "./cosense.js"
import type { Progress } from "./progress.js"
import { localDate, yearCutoff } from "./time.js"
import type { SourcePage, WrappedInput } from "./types.js"
import { pageKey } from "./types.js"

export interface CollectOptions {
  readonly pat: string
  readonly year: number
  readonly timeZone: string
  readonly origin: string
  readonly intervalMs: number
  readonly cache: Cache
  /** 一覧のキャッシュを使わず、読み直す。 */
  readonly refresh: boolean
  /** 名前を渡すと、そのプロジェクトだけを読む。大文字と小文字は区別しない。 */
  readonly onlyProjects?: readonly string[]
  readonly progress: Progress
}

/** 利用者に見せる失敗。`message` をそのまま表示する。 */
export class UserFacingError extends Error {
  override name = "UserFacingError"
}

/** 一覧を読み直すまでの間。これより古い一覧は、続きからではなく最初から読む。 */
const LIST_MAX_AGE_MS = 24 * 3600 * 1000
/** 関連ページ・ユーザーページ・メンバーを読み直すまでの間。 */
const EXTRA_MAX_AGE_MS = 24 * 3600 * 1000

interface ScanState {
  readonly complete: boolean
  readonly nextSkip: number
  readonly total: number
  /** その年に更新され、自分が書いたことのあるページ。 */
  readonly candidates: readonly ListedPage[]
}

interface CachedPage {
  readonly updated: number
  readonly page: SourcePage
}

const formatCount = (value: number): string => value.toLocaleString("ja-JP")

const day = (unixSeconds: number, timeZone: string): string => {
  const date = localDate(unixSeconds, timeZone)
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`
}

const describeApiError = (error: unknown): string =>
  error instanceof CosenseApiError ? `${error.kind} (HTTP ${error.status})` : String(error)

export const collect = async (options: CollectOptions): Promise<WrappedInput> => {
  const { pat, year, timeZone, origin, cache, progress } = options
  const fetch = createPoliteFetch({
    intervalMs: options.intervalMs,
    onBackoff: (waitMs, status) =>
      progress.log(
        `  Cosense が混んでいるようです (${status === 0 ? "接続が切れた" : `HTTP ${status}`})。${Math.ceil(waitMs / 1000)} 秒待ってから続けます`,
      ),
  })
  const api = createCosenseApi({ pat, origin, fetch })

  progress.update("ログインしているユーザーを確かめています…")
  let me: Awaited<ReturnType<typeof api.me>>
  try {
    me = await api.me()
  } catch (error) {
    throw new UserFacingError(`Cosense に問い合わせられませんでした: ${describeApiError(error)}`)
  }
  if (me.id === "") {
    throw new UserFacingError(
      `Personal Access Token が受け付けられませんでした。${origin}/settings/personal-access-tokens で発行したものを渡してください。`,
    )
  }

  const joined = await api.projects()
  const wanted = options.onlyProjects?.map((name) => name.toLowerCase())
  const projects = joined
    .map((project) => project.name)
    .filter((name) => wanted === undefined || wanted.includes(name.toLowerCase()))
  if (projects.length === 0) throw new UserFacingError("読めるプロジェクトがありませんでした。")
  progress.log(`${me.displayName} (${me.name}) として、${projects.length} 個のプロジェクトを読みます。`)

  const base = [me.id, String(year)]
  const cutoff = yearCutoff(year)
  const isCandidate = (page: ListedPage): boolean =>
    page.updated >= cutoff && (page.creatorId === me.id || page.editorIds.includes(me.id))

  const scan = async (project: string, label: string): Promise<readonly ListedPage[]> => {
    const saved = options.refresh ? null : await cache.read<ScanState>([...base, "scan", project], LIST_MAX_AGE_MS)
    if (saved?.complete === true) return saved.candidates

    const found = new Map<string, ListedPage>((saved?.candidates ?? []).map((page) => [page.id, page]))
    let skip = saved?.nextSkip ?? 0
    let total = saved?.total ?? 0
    for (;;) {
      const chunk = await fetchPageListChunk(fetch, origin, pat, project, skip)
      total = chunk.count
      for (const page of chunk.pages) if (isCandidate(page)) found.set(page.id, page)
      skip += chunk.pages.length
      // ピン留めしたページは更新順と関係なく先頭に並ぶので、終わりの判断には使わない。
      const unpinned = chunk.pages.filter((page) => page.pin === 0)
      const oldest = unpinned.at(-1)
      const complete =
        chunk.pages.length < PAGE_LIST_LIMIT || skip >= total || (oldest !== undefined && oldest.updated < cutoff)
      await cache.write([...base, "scan", project], {
        complete,
        nextSkip: skip,
        total,
        candidates: [...found.values()],
      } satisfies ScanState)
      progress.update(
        `${label} ページの一覧 ${formatCount(Math.min(skip, total))} / ${formatCount(total)}${oldest === undefined ? "" : ` (${day(oldest.updated, timeZone)} の更新まで)`}`,
      )
      if (complete) return [...found.values()]
    }
  }

  const pages: SourcePage[] = []
  let skipped = 0
  for (const [index, project] of projects.entries()) {
    const label = `[${String(index + 1).padStart(String(projects.length).length)}/${projects.length}] ${project}`
    let candidates: readonly ListedPage[]
    try {
      candidates = await scan(project, label)
    } catch (error) {
      progress.log(`${label}: 一覧を読めなかったので飛ばします (${error instanceof Error ? error.message : String(error)})`)
      continue
    }
    for (const [position, listed] of candidates.entries()) {
      progress.update(`${label} 自分が書いたページ ${position + 1} / ${candidates.length}`)
      const cached = await cache.read<CachedPage>([...base, "pages", project, listed.id])
      if (cached !== null && cached.updated === listed.updated) {
        pages.push(cached.page)
        continue
      }
      let detail: Awaited<ReturnType<typeof api.getPage>>
      try {
        detail = await api.getPage(project, listed.title)
      } catch (error) {
        skipped += 1
        progress.log(`${label}: 「${listed.title}」を読めなかったので飛ばします (${describeApiError(error)})`)
        continue
      }
      if (detail === null) continue
      const page: SourcePage = {
        project,
        id: detail.id,
        title: detail.title,
        created: detail.created,
        updated: detail.updated,
        views: detail.views,
        linked: detail.linked,
        creatorId: detail.user?.id ?? listed.creatorId,
        lines: detail.lines.map((line) => ({ id: line.id, text: line.text, updated: line.updated, userId: line.userId })),
      }
      await cache.write([...base, "pages", project, listed.id], { updated: listed.updated, page } satisfies CachedPage)
      pages.push(page)
    }
    progress.log(`${label}: ${candidates.length} ページ`)
  }
  if (skipped > 0) progress.log(`読めずに飛ばしたページ: ${skipped}`)

  const incomingThisYear: Record<string, number> = {}
  const linkTargets = linkCandidates(pages, me.id, year, timeZone)
  for (const [index, page] of linkTargets.entries()) {
    progress.update(`今年のリンクを数えています ${index + 1} / ${linkTargets.length}`)
    const key = pageKey(page.project, page.id)
    const parts = [...base, "incoming", page.project, page.id]
    const cached = await cache.read<{ updated: number; count: number }>(parts, EXTRA_MAX_AGE_MS)
    if (cached !== null && cached.updated === page.updated) {
      incomingThisYear[key] = cached.count
      continue
    }
    try {
      const related = await api.relatedPages(page.project, page.title)
      const target = titleKey(page.title)
      const count = related.links1hop.filter(
        (other) => other.linksLc.includes(target) && localDate(other.updated, timeZone).year === year,
      ).length
      incomingThisYear[key] = count
      await cache.write(parts, { updated: page.updated, count })
    } catch (error) {
      progress.log(`「${page.title}」の関連ページを読めませんでした (${describeApiError(error)})`)
    }
  }

  const userPages: { project: string; text: string }[] = []
  for (const [index, project] of projects.entries()) {
    progress.update(`ユーザーページのスクリプトを見ています ${index + 1} / ${projects.length}`)
    const parts = [...base, "userpage", project]
    const cached = await cache.read<{ text: string | null }>(parts, EXTRA_MAX_AGE_MS)
    let text = cached?.text ?? null
    if (cached === null) {
      try {
        text = await api.getPageText(project, me.name)
        await cache.write(parts, { text })
      } catch (error) {
        progress.log(`${project}: ユーザーページを読めませんでした (${describeApiError(error)})`)
      }
    }
    if (text !== null && text.includes("code:")) userPages.push({ project, text })
  }

  const withOthers = new Set(
    pages
      .filter((page) => page.lines.some((line) => line.userId !== me.id && line.userId !== ""))
      .map((page) => page.project),
  )
  const userNames: Record<string, string> = {}
  for (const [index, project] of [...withOthers].entries()) {
    progress.update(`一緒に書いた人の名前を引いています ${index + 1} / ${withOthers.size}`)
    const parts = [...base, "users", project]
    let users = await cache.read<{ id: string; name: string }[]>(parts, EXTRA_MAX_AGE_MS)
    if (users === null) {
      try {
        const answer = await api.projectUsers(project)
        users = answer.users.map((user) => ({ id: user.id, name: user.displayName ?? user.name ?? "" }))
        await cache.write(parts, users)
      } catch {
        users = []
      }
    }
    for (const user of users) if (user.name !== "") userNames[user.id] = user.name
  }
  progress.clear()

  return {
    year,
    timeZone,
    origin,
    me: { id: me.id, name: me.name, displayName: me.displayName },
    projects,
    pages,
    incomingThisYear,
    userPages,
    userNames,
  }
}
