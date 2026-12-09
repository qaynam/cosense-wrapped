import {
  type CosenseApi,
  type CosenseApiError,
  cosenseIconUrl,
  createCosenseApi,
  type HttpClient,
} from "@cosense-toolbox/api/effect"
import { Effect, Option, Redacted, Ref, Schema } from "effect"

import type { IconKey, IncomingLinks, Me, PageKey, Person, ProjectSize, SourcePage, UserPageText, WrappedInput } from "../model/source.js"
import { pageKey, SourcePage as SourcePageSchema } from "../model/source.js"
import { coauthorIcons, exchangeIcons, iconKey, LINKING_PAGES, linkCandidates, quotedIcons, titleKey } from "../stats/analyze.js"
import { uniqueBy } from "../stats/tally.js"
import { localDate, yearCutoff } from "../stats/time.js"
import { Cache } from "./cache.js"
import { AuthError, type CacheWriteError, type FetchError, fromApiError } from "./errors.js"
import { fetchPageListChunk, ListedPage } from "./page-list.js"
import { fetchPhoto } from "./photo.js"
import { CollectEvent, emit, type ExtraStep, Progress } from "./progress.js"
import { isCandidate, isScanComplete, mergeById, toSourcePage } from "./scan.js"

export interface CollectConfig {
  readonly pat: Redacted.Redacted<string>
  readonly year: number
  readonly timeZone: string
  readonly origin: string
  readonly refresh: boolean
  readonly onlyProjects: readonly string[] | null
  readonly concurrency: number
}

// 一覧は日に何度も変わるので 1 日で読み直す。それより短くしないのは、途中で止めて続きから読むとき、
// 読み終えたプロジェクトまで読み直さないため。
const LIST_MAX_AGE_MS = 24 * 3600 * 1000
const EXTRA_MAX_AGE_MS = 24 * 3600 * 1000

const ScanState = Schema.Struct({
  complete: Schema.Boolean,
  nextSkip: Schema.Number,
  total: Schema.Number,
  candidates: Schema.Array(ListedPage),
})
const CachedPage = Schema.Struct({ updated: Schema.Number, page: SourcePageSchema })
const CachedIncoming = Schema.Struct({
  updated: Schema.Number,
  count: Schema.Number,
  from: Schema.Array(Schema.Struct({ title: Schema.String, descriptions: Schema.Array(Schema.String) })),
})
const CachedUserPage = Schema.Struct({ text: Schema.NullOr(Schema.String) })
// 前の版は表示名だけを name に入れていた。形が違うキャッシュは読めずに聞き直すので、古いキャッシュでも壊れない。
const CachedUsers = Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, displayName: Schema.String }))
const CachedPhoto = Schema.Struct({ source: Schema.String, dataUrl: Schema.NullOr(Schema.String) })

type Needs = HttpClient | Cache | Progress

const cached = <A, I>(
  key: readonly string[],
  schema: Schema.Schema<A, I>,
  maxAgeMs: number,
): Effect.Effect<Option.Option<A>, never, Cache> => Effect.flatMap(Cache, (cache) => cache.read(key, schema, maxAgeMs))

const remember = <A, I>(key: readonly string[], schema: Schema.Schema<A, I>, value: A): Effect.Effect<void, CacheWriteError, Cache> =>
  Effect.flatMap(Cache, (cache) => cache.write(key, schema, value))

const call = <A>(effect: Effect.Effect<A, CosenseApiError, HttpClient>) =>
  Effect.mapError(effect, fromApiError)

const counting = (step: ExtraStep, total: number) =>
  Effect.gen(function* () {
    yield* emit(CollectEvent.StepStarted({ step, total }))
    const done = yield* Ref.make(0)
    return Effect.flatMap(Ref.updateAndGet(done, (count) => count + 1), (count) =>
      emit(CollectEvent.StepAdvanced({ step, done: count })),
    )
  })

export const collect = (config: CollectConfig): Effect.Effect<WrappedInput, FetchError | CacheWriteError, Needs> =>
  Effect.gen(function* () {
    const { year, timeZone, origin, concurrency } = config
    const api: CosenseApi = createCosenseApi({ pat: Redacted.value(config.pat), origin })

    const me = yield* call(api.me())
    if (me.id === "") return yield* Effect.fail(new AuthError({ status: 401 }))
    const joined = yield* call(api.projects())
    const wanted = config.onlyProjects?.map((name) => name.toLowerCase()) ?? null
    const projects = joined
      .map((project) => project.name)
      .filter((name) => wanted === null || wanted.includes(name.toLowerCase()))
    yield* emit(CollectEvent.Greeted({ displayName: me.displayName, projects: projects.length }))

    const base = [me.id, String(year)]
    const cutoff = yearCutoff(year)
    const candidateOf = isCandidate(me.id, cutoff)

    // 書いたページの候補と、プロジェクトの全ページの数 (一覧の答えの count) を返す。
    interface Scanned {
      readonly candidates: readonly ListedPage[]
      readonly total: number
    }

    const scanFrom = (
      project: string,
      index: number,
      found: readonly ListedPage[],
      skip: number,
    ): Effect.Effect<Scanned, FetchError | CacheWriteError, Needs> =>
      Effect.gen(function* () {
        const chunk = yield* fetchPageListChunk({ origin, pat: config.pat, project, skip })
        const merged = mergeById(found, chunk.pages.filter(candidateOf))
        const nextSkip = skip + chunk.pages.length
        const complete = isScanComplete(chunk, nextSkip, cutoff)
        yield* remember([...base, "scan", project], ScanState, {
          complete,
          nextSkip,
          total: chunk.count,
          candidates: merged,
        })
        yield* emit(CollectEvent.ListRead({ index, listed: Math.min(nextSkip, chunk.count), total: chunk.count }))
        return complete ? { candidates: merged, total: chunk.count } : yield* scanFrom(project, index, merged, nextSkip)
      })

    const scan = (project: string, index: number) =>
      Effect.gen(function* () {
        const saved = config.refresh ? Option.none() : yield* cached([...base, "scan", project], ScanState, LIST_MAX_AGE_MS)
        if (Option.isSome(saved) && saved.value.complete) return { candidates: saved.value.candidates, total: saved.value.total }
        return yield* scanFrom(
          project,
          index,
          Option.match(saved, { onNone: () => [], onSome: (state) => state.candidates }),
          Option.match(saved, { onNone: () => 0, onSome: (state) => state.nextSkip }),
        )
      })

    const readPage = (project: string, index: number, listed: ListedPage) =>
      Effect.gen(function* () {
        const key = [...base, "pages", project, listed.id]
        const saved = yield* cached(key, CachedPage, Number.POSITIVE_INFINITY)
        if (Option.isSome(saved) && saved.value.updated === listed.updated) return Option.some(saved.value.page)
        const detail = yield* call(api.getPage(project, listed.title))
        if (Option.isNone(detail)) return Option.none<SourcePage>()
        const page = toSourcePage(project, detail.value, listed)
        yield* remember(key, CachedPage, { updated: listed.updated, page })
        return Option.some(page)
      }).pipe(
        Effect.catchAll(() =>
          Effect.as(emit(CollectEvent.PageSkipped({ index })), Option.none<SourcePage>()),
        ),
      )

    const readProject = (project: string, index: number) =>
      Effect.gen(function* () {
        yield* emit(CollectEvent.ProjectStarted({ index, name: project }))
        const { candidates, total } = yield* scan(project, index)
        const done = yield* Ref.make(0)
        const pages = yield* Effect.forEach(
          candidates,
          (listed) =>
            Effect.tap(readPage(project, index, listed), () =>
              Effect.flatMap(Ref.updateAndGet(done, (count) => count + 1), (count) =>
                emit(CollectEvent.PagesRead({ index, done: count, total: candidates.length })),
              ),
            ),
          { concurrency },
        )
        const read = pages.flatMap(Option.toArray)
        yield* emit(CollectEvent.ProjectFinished({ index, pages: read.length }))
        return { pages: read, total: total as number | null }
      }).pipe(
        Effect.catchAll((error) =>
          Effect.as(emit(CollectEvent.ProjectSkipped({ index, reason: error._tag })), {
            pages: [] as SourcePage[],
            total: null,
          }),
        ),
      )

    const read = yield* Effect.forEach(projects, readProject, { concurrency })
    const pages = read.flatMap((project) => project.pages)
    // 人数は参加しているプロジェクトの一覧に入っているので、プロジェクトごとに聞き直さない。
    const projectSizes = Object.fromEntries(
      projects.map((name, index) => [
        name,
        {
          pages: read[index]?.total ?? null,
          members: joined.find((project) => project.name === name)?.usersCount ?? null,
        } satisfies ProjectSize,
      ]),
    )

    const linkTargets = linkCandidates(pages, me, year, timeZone)
    const linkAdvanced = yield* counting("links", linkTargets.length)
    const linkCounts = yield* Effect.forEach(
      linkTargets,
      (page) =>
        Effect.gen(function* () {
          const key = [...base, "incoming", page.project, page.id]
          const saved = yield* cached(key, CachedIncoming, EXTRA_MAX_AGE_MS)
          if (Option.isSome(saved) && saved.value.updated === page.updated) {
            const { count, from } = saved.value
            return [[pageKey(page.project, page.id), { count, from } satisfies IncomingLinks] as const]
          }
          const related = yield* call(api.relatedPages(page.project, page.title))
          const target = titleKey(page.title)
          const linking = related.links1hop
            .filter((other) => other.linksLc.includes(target) && localDate(other.updated, timeZone).year === year)
            .toSorted((a, b) => b.updated - a.updated)
          const from = linking
            .slice(0, LINKING_PAGES)
            .map((other) => ({ title: other.title, descriptions: other.descriptions }))
          yield* remember(key, CachedIncoming, { updated: page.updated, count: linking.length, from })
          return [[pageKey(page.project, page.id), { count: linking.length, from } satisfies IncomingLinks] as const]
        }).pipe(
          Effect.catchAll(() => Effect.succeed([])),
          Effect.tap(() => linkAdvanced),
        ),
      { concurrency },
    )
    yield* emit(CollectEvent.StepFinished({ step: "links" }))

    const userPageAdvanced = yield* counting("userPages", projects.length)
    const userPages = yield* Effect.forEach(
      projects,
      (project) =>
        Effect.gen(function* () {
          const key = [...base, "userpage", project]
          const saved = yield* cached(key, CachedUserPage, EXTRA_MAX_AGE_MS)
          const text = Option.isSome(saved)
            ? saved.value.text
            : Option.getOrNull(yield* call(api.getPageText(project, me.name)))
          if (Option.isNone(saved)) yield* remember(key, CachedUserPage, { text })
          return text !== null && text.includes("code:") ? [{ project, text } satisfies UserPageText] : []
        }).pipe(
          Effect.catchAll(() => Effect.succeed([])),
          Effect.tap(() => userPageAdvanced),
        ),
      { concurrency },
    )
    yield* emit(CollectEvent.StepFinished({ step: "userPages" }))

    const projectsWithOthers = [
      ...new Set(
        pages
          .filter((page) => page.lines.some((line) => line.userId !== me.id && line.userId !== ""))
          .map((page) => page.project),
      ),
    ]
    const namesAdvanced = yield* counting("names", projectsWithOthers.length)
    const users = yield* Effect.forEach(
      projectsWithOthers,
      (project) =>
        Effect.gen(function* () {
          const key = [...base, "users", project]
          const saved = yield* cached(key, CachedUsers, EXTRA_MAX_AGE_MS)
          if (Option.isSome(saved)) return saved.value
          const answer = yield* call(api.projectUsers(project))
          const named = answer.users.map((user) => ({
            id: user.id,
            name: user.name ?? "",
            displayName: user.displayName ?? user.name ?? "",
          }))
          yield* remember(key, CachedUsers, named)
          return named
        }).pipe(
          Effect.catchAll(() => Effect.succeed([])),
          Effect.tap(() => namesAdvanced),
        ),
      { concurrency },
    )
    yield* emit(CollectEvent.StepFinished({ step: "names" }))

    const people: Record<string, Person> = Object.fromEntries(
      users.flat().flatMap((user) => (user.displayName === "" && user.name === "" ? [] : [[user.id, user]])),
    )
    const icons = uniqueBy(
      [
        ...quotedIcons(pages, me, year, timeZone),
        ...coauthorIcons(pages, me, year, timeZone, people),
        ...exchangeIcons(pages, me, year, timeZone, people),
      ],
      (icon) => iconKey(icon.project, icon.user),
    )
    const imagesAdvanced = yield* counting("photo", 1 + icons.length)
    const photoDataUrl = yield* readPhoto(api, base, origin, me.photo)
    yield* imagesAdvanced
    const iconImages = yield* Effect.forEach(
      icons,
      (icon) =>
        Effect.tap(
          readImage(api, [...base, "icon", icon.project, titleKey(icon.user)], cosenseIconUrl(icon.project, icon.user, { origin })),
          () => imagesAdvanced,
        ).pipe(Effect.map((dataUrl) => (dataUrl === null ? [] : [[iconKey(icon.project, icon.user), dataUrl] as const]))),
      { concurrency },
    )
    yield* emit(CollectEvent.StepFinished({ step: "photo" }))

    return {
      year,
      timeZone,
      origin,
      me: { id: me.id, name: me.name, displayName: me.displayName, photoDataUrl } satisfies Me,
      projects,
      pages,
      linksFromThisYear: Object.fromEntries(linkCounts.flat()) as Record<PageKey, IncomingLinks>,
      userPages: userPages.flat(),
      people,
      iconImages: Object.fromEntries(iconImages.flat()) as Record<IconKey, string>,
      projectSizes,
    }
  })

const resolveUrl = (url: string, origin: string): string | null => {
  try {
    return new URL(url, origin).href
  } catch {
    return null
  }
}

// 取れなかった画像も null として覚えておく。毎回聞き直すと、無いアイコンのために要求が増えるため。
const readImage = (api: CosenseApi, key: readonly string[], url: string) =>
  Effect.gen(function* () {
    const saved = yield* cached(key, CachedPhoto, EXTRA_MAX_AGE_MS)
    if (Option.isSome(saved) && saved.value.source === url) return saved.value.dataUrl
    const dataUrl = yield* fetchPhoto(api, url)
    yield* Effect.ignore(remember(key, CachedPhoto, { source: url, dataUrl }))
    return dataUrl
  })

const readPhoto = (api: CosenseApi, base: readonly string[], origin: string, source: string | undefined) => {
  const url = source === undefined ? null : resolveUrl(source, origin)
  return url === null ? Effect.succeed(null) : readImage(api, [...base, "photo"], url)
}
