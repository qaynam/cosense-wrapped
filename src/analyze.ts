import type { InlineNode, Page, TopLevelBlock } from "@cosense-toolbox/parser"
import { parse } from "@cosense-toolbox/parser"
import { toHtml } from "@cosense-toolbox/parser/html"

import { localDate } from "./time.js"
import type {
  PageRef,
  Ranked,
  ScriptRef,
  SourceLine,
  SourcePage,
  Topic,
  WrappedData,
  WrappedInput,
  WrittenLine,
} from "./types.js"
import { pageKey } from "./types.js"

/** Cosense は、大文字と小文字、空白と `_` だけが違うタイトルを同じページとする。 */
export const titleKey = (title: string): string => title.toLowerCase().replaceAll(" ", "_")

export const pageUrl = (origin: string, project: string, title: string): string =>
  `${origin}/${encodeURIComponent(project)}/${encodeURIComponent(title.replaceAll(" ", "_"))}`

const pageRef = (origin: string, page: { project: string; title: string }): PageRef => ({
  project: page.project,
  title: page.title,
  url: pageUrl(origin, page.project, page.title),
})

/** 行の文字数。字下げを除いたコードポイントの数。 */
export const charsOf = (text: string): number => [...text.replace(/^[ \t　]+/, "")].length

/** ページをパースしてわかる、その行の役割。 */
interface LineRole {
  readonly kind: "title" | "line" | "codeHeader" | "code" | "tableHeader" | "table"
  readonly block: TopLevelBlock
  /** 普通の行ではその行の、表の行ではセルの、インラインのノード。 */
  readonly nodes: readonly InlineNode[]
}

const rolesOf = (page: Page): Map<number, LineRole> => {
  const roles = new Map<number, LineRole>()
  for (const block of page.children) {
    const at = block.position.start.line
    switch (block.type) {
      case "title":
        roles.set(at, { kind: "title", block, nodes: [] })
        break
      case "line":
        roles.set(at, { kind: "line", block, nodes: block.children })
        break
      case "codeBlock":
        roles.set(at, { kind: "codeHeader", block, nodes: [] })
        for (const line of block.lines) roles.set(line.position.start.line, { kind: "code", block, nodes: [] })
        break
      case "table":
        roles.set(at, { kind: "tableHeader", block, nodes: [] })
        for (const row of block.rows) {
          roles.set(row.position.start.line, {
            kind: "table",
            block,
            nodes: row.cells.flatMap((cell) => cell.children),
          })
        }
        break
    }
  }
  return roles
}

/** これを含む行は、言葉より画像やプレーヤーなので、「書いた行」としては見せない。 */
const MEDIA = new Set<InlineNode["type"]>(["image", "video", "audio", "embed"])

/** 装飾の中も含めた、すべてのインラインのノード。 */
function* walk(nodes: readonly InlineNode[]): Generator<InlineNode> {
  for (const node of nodes) {
    yield node
    if (node.type === "decoration") yield* walk(node.children)
  }
}

class Counter<K> {
  readonly #counts = new Map<K, number>()
  add(key: K, by = 1): void {
    this.#counts.set(key, (this.#counts.get(key) ?? 0) + by)
  }
  get(key: K): number {
    return this.#counts.get(key) ?? 0
  }
  get size(): number {
    return this.#counts.size
  }
  top(n: number): [K, number][] {
    return [...this.#counts].sort((a, b) => b[1] - a[1]).slice(0, n)
  }
}

/** リンク先とタグを、同じページ名なら 1 つにまとめて数える。名前は最初に出てきた書き方で見せる。 */
class TopicCounter {
  readonly #counts = new Counter<string>()
  readonly #shown = new Map<string, { name: string; kind: Topic["kind"] }>()
  add(name: string, kind: Topic["kind"]): void {
    const key = titleKey(name)
    if (!this.#shown.has(key)) this.#shown.set(key, { name, kind })
    this.#counts.add(key)
  }
  top(n: number): Topic[] {
    return this.#counts.top(n).map(([key, count]) => ({ ...this.#shown.get(key)!, count }))
  }
}

const topicsIn = (nodes: readonly InlineNode[]): { name: string; kind: Topic["kind"] }[] => {
  const found: { name: string; kind: Topic["kind"] }[] = []
  for (const node of walk(nodes)) {
    if (node.type === "internalLink") found.push({ name: node.target, kind: "link" })
    else if (node.type === "hashtag") found.push({ name: node.value, kind: "hashtag" })
  }
  return found
}

/** `/api/code/:project/:title/:file` で UserScript / UserCSS として読み込まれているページ。 */
const importedPages = (text: string): { project: string; title: string }[] => {
  const found: { project: string; title: string }[] = []
  for (const match of text.matchAll(/\/api\/code\/([^/\s"'`]+)\/([^/\s"'`]+)\//g)) {
    try {
      found.push({ project: decodeURIComponent(match[1]!), title: decodeURIComponent(match[2]!) })
    } catch {
      // パスのエスケープが壊れていて、ページ名にできない
    }
  }
  return found
}

const scriptKind = (fileName: string): ScriptRef["kind"] | null => {
  if (/\.(?:m?js|ts)$/i.test(fileName)) return "script"
  if (/\.css$/i.test(fileName)) return "css"
  return null
}

/**
 * 「一番リンクされた」「一番読まれた」を競う自分のページ。自分が作り、その年に書いたページ。
 * 自分のユーザーページは、中身ではなく自分を指して読まれ・リンクされるので除く。
 * 集める側も、リンクを数えるページを選ぶのに使う。
 */
export const ownPagesWrittenThisYear = (
  pages: readonly SourcePage[],
  me: { readonly id: string; readonly name: string },
  isMineThisYear: (line: SourceLine) => boolean,
): SourcePage[] =>
  pages.filter(
    (page) => page.creatorId === me.id && titleKey(page.title) !== titleKey(me.name) && page.lines.some(isMineThisYear),
  )

export const mineThisYear =
  (meId: string, year: number, timeZone: string) =>
  (line: SourceLine): boolean =>
    line.userId === meId && line.updated > 0 && localDate(line.updated, timeZone).year === year

/** 「一番リンクされた」のために、関連ページを Cosense に聞くページの数。 */
export const LINK_CANDIDATES = 8

export const linkCandidates = (
  pages: readonly SourcePage[],
  me: { readonly id: string; readonly name: string },
  year: number,
  timeZone: string,
): SourcePage[] =>
  ownPagesWrittenThisYear(pages, me, mineThisYear(me.id, year, timeZone))
    .toSorted((a, b) => b.linked - a.linked)
    .slice(0, LINK_CANDIDATES)

/** 1 行を parser の `toHtml` で描く。リンクはその行のプロジェクトのページを指す。 */
const renderLine = (origin: string, project: string, text: string): string => {
  const parsed = parse(`_\n${text}`)
  const page: Page = { ...parsed, children: parsed.children.filter((block) => block.type !== "title") }
  return toHtml(page, {
    pageUrl: (title) =>
      title.startsWith("/")
        ? `${origin}/${title.slice(1).split("/").map(encodeURIComponent).join("/")}`
        : pageUrl(origin, project, title),
  })
}

const daysInYear = (year: number): number => ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365)

const dateOfIndex = (year: number, index: number): string =>
  new Date(Date.UTC(year, 0, 1 + index)).toISOString().slice(0, 10)

/** 集めたもの (またはデモの作り物) から、ページが見せる数字を作る。入出力はしない。 */
export const buildWrapped = (input: WrappedInput, options: { demo?: boolean; now?: Date } = {}): WrappedData => {
  const { year, timeZone, origin, me } = input
  const isMine = mineThisYear(me.id, year, timeZone)
  const yearDays = daysInYear(year)

  const byMonth = Array<number>(12).fill(0)
  const byWeekday = Array<number>(7).fill(0)
  const byHour = Array<number>(24).fill(0)
  const byDay = Array<number>(yearDays).fill(0)

  let chars = 0
  let lines = 0
  const charsByPage = new Counter<SourcePage>()
  const charsByProject = new Counter<string>()
  const pagesByProject = new Counter<string>()
  const topics = new TopicCounter()
  const discussionTopics = new TopicCounter()
  const discussions: (Ranked<PageRef> & { people: number })[] = []
  const coauthorPages = new Counter<string>()
  const made: ScriptRef[] = []
  const notation = {
    links: 0,
    hashtags: 0,
    projectLinks: 0,
    externalLinks: 0,
    icons: 0,
    images: 0,
    bold: 0,
    inlineCode: 0,
    formulas: 0,
    codeLines: 0,
    tableLines: 0,
    quotes: 0,
    indents: Array<number>(6).fill(0),
  }
  let longest: { line: SourceLine; page: SourcePage; chars: number } | null = null
  let first: { line: SourceLine; page: SourcePage } | null = null
  let last: { line: SourceLine; page: SourcePage } | null = null

  for (const page of input.pages) {
    const mineIndexes = page.lines.flatMap((line, index) => (isMine(line) ? [index] : []))
    if (mineIndexes.length === 0) continue

    const parsed = parse(page.lines.map((line) => line.text).join("\n"))
    const roles = rolesOf(parsed)
    const scriptLines = new Map<TopLevelBlock, number>()

    for (const index of mineIndexes) {
      const line = page.lines[index]!
      const role = roles.get(index)
      const typed = charsOf(line.text)
      const at = localDate(line.updated, timeZone)

      chars += typed
      lines += 1
      charsByPage.add(page, typed)
      charsByProject.add(page.project, typed)
      byMonth[at.month - 1]! += typed
      byWeekday[at.weekday]! += typed
      byHour[at.hour]! += typed
      byDay[at.dayOfYear]! += typed

      if (role?.kind === "code" || role?.kind === "codeHeader") {
        if (role.kind === "code") notation.codeLines += 1
        if (role.block.type === "codeBlock" && scriptKind(role.block.filename) !== null) {
          scriptLines.set(role.block, (scriptLines.get(role.block) ?? 0) + 1)
        }
        continue
      }
      if (role?.kind === "table") notation.tableLines += 1
      if (role?.kind === "line" && role.block.type === "line") {
        if (role.block.quote) notation.quotes += 1
        if (line.text.trim() !== "") notation.indents[Math.min(role.block.indent, 5)]! += 1
      }

      for (const node of walk(role?.nodes ?? [])) {
        switch (node.type) {
          case "internalLink":
            notation.links += 1
            topics.add(node.target, "link")
            break
          case "hashtag":
            notation.hashtags += 1
            topics.add(node.value, "hashtag")
            break
          case "projectLink":
            notation.projectLinks += 1
            break
          case "externalLink":
            notation.externalLinks += 1
            break
          case "icon":
            notation.icons += node.count
            break
          case "image":
            notation.images += 1
            break
          case "decoration":
            if (node.bold) notation.bold += 1
            break
          case "inlineCode":
            notation.inlineCode += 1
            break
          case "formula":
            notation.formulas += 1
            break
        }
      }

      const media = walk(role?.nodes ?? []).some((node) => MEDIA.has(node.type))
      if (role?.kind === "line" && typed > 0 && !media) {
        if (longest === null || typed > longest.chars) longest = { line, page, chars: typed }
        if (first === null || line.updated < first.line.updated) first = { line, page }
        if (last === null || line.updated > last.line.updated) last = { line, page }
      }
    }

    pagesByProject.add(page.project)

    for (const [block, count] of scriptLines) {
      if (block.type !== "codeBlock") continue
      made.push({
        ...pageRef(origin, page),
        fileName: block.filename,
        kind: scriptKind(block.filename)!,
        lines: count,
      })
    }

    const others = new Set(page.lines.map((line) => line.userId).filter((id) => id !== "" && id !== me.id))
    const othersThisYear = new Set(
      page.lines
        .filter((line) => line.userId !== me.id && line.userId !== "" && localDate(line.updated, timeZone).year === year)
        .map((line) => line.userId),
    )
    for (const id of othersThisYear) coauthorPages.add(id)

    if (page.creatorId !== me.id && others.size > 0) {
      discussions.push({ item: pageRef(origin, page), count: mineIndexes.length, people: others.size + 1 })
      const seen = new Set<string>()
      for (const role of roles.values()) {
        for (const topic of topicsIn(role.nodes)) {
          if (seen.has(titleKey(topic.name))) continue
          seen.add(titleKey(topic.name))
          discussionTopics.add(topic.name, topic.kind)
        }
      }
    }
  }

  const written = (entry: { line: SourceLine; page: SourcePage } | null): WrittenLine | null =>
    entry === null
      ? null
      : {
          html: renderLine(origin, entry.page.project, entry.line.text),
          chars: charsOf(entry.line.text),
          at: entry.line.updated,
          page: pageRef(origin, entry.page),
        }

  const activeDays = byDay.filter((day) => day > 0).length
  const topDayIndex = byDay.reduce((best, day, index) => (day > byDay[best]! ? index : best), 0)

  let streak: { days: number; start: number } | null = null
  for (let index = 0, run = 0; index < byDay.length; index++) {
    run = byDay[index]! > 0 ? run + 1 : 0
    if (run > 0 && (streak === null || run > streak.days)) streak = { days: run, start: index - run + 1 }
  }

  const own = ownPagesWrittenThisYear(input.pages, me, isMine)
  const mostLinked = own
    .map((page) => ({
      item: pageRef(origin, page),
      count: input.incomingThisYear[pageKey(page.project, page.id)] ?? -1,
      linkedTotal: page.linked,
    }))
    .filter((entry) => entry.count > 0 || entry.linkedTotal > 0)
    .toSorted((a, b) => b.count - a.count || b.linkedTotal - a.linkedTotal)
    .slice(0, 5)
    .map((entry) => ({ ...entry, count: Math.max(entry.count, 0) }))

  const viewedPool = own.length > 0 ? own : input.pages.filter((page) => page.lines.some(isMine))
  const mostViewed = viewedPool
    .toSorted((a, b) => b.views - a.views)
    .slice(0, 5)
    .map((page) => ({ item: pageRef(origin, page), count: page.views }))

  const used = new Map<string, PageRef>()
  for (const userPage of input.userPages) {
    const parsed = parse(userPage.text)
    for (const block of parsed.children) {
      if (block.type !== "codeBlock" || !/^(?:script\.js|style\.css)$/i.test(block.filename)) continue
      for (const target of importedPages(block.lines.map((line) => line.value).join("\n"))) {
        const key = `${target.project}/${titleKey(target.title)}`
        if (!used.has(key)) used.set(key, pageRef(origin, target))
      }
    }
  }

  const newPages = input.pages
    .filter((page) => page.creatorId === me.id && localDate(page.created, timeZone).year === year)
    .toSorted((a, b) => b.created - a.created)

  return {
    version: 1,
    year,
    timeZone,
    generatedAt: (options.now ?? new Date()).toISOString(),
    demo: options.demo ?? false,
    user: { name: me.name, displayName: me.displayName },
    totals: {
      chars,
      lines,
      pages: charsByPage.size,
      pagesCreated: newPages.length,
      projects: charsByProject.size,
      projectsJoined: input.projects.length,
      activeDays,
      coauthors: coauthorPages.size,
    },
    byMonth,
    byWeekday,
    byHour,
    byDay,
    topDay: activeDays === 0 ? null : { date: dateOfIndex(year, topDayIndex), chars: byDay[topDayIndex]! },
    longestStreak:
      streak === null
        ? null
        : {
            days: streak.days,
            start: dateOfIndex(year, streak.start),
            end: dateOfIndex(year, streak.start + streak.days - 1),
          },
    topPages: charsByPage.top(10).map(([page, count]) => ({ item: pageRef(origin, page), count })),
    newPages: newPages.slice(0, 24).map((page) => pageRef(origin, page)),
    topics: topics.top(30),
    mostLinked,
    mostViewed,
    discussions: {
      count: discussions.length,
      pages: discussions.toSorted((a, b) => b.people - a.people || b.count - a.count).slice(0, 8),
      topics: discussionTopics.top(16),
    },
    userScripts: {
      made: made.toSorted((a, b) => b.lines - a.lines).slice(0, 12),
      used: [...used.values()].slice(0, 12),
    },
    projects: charsByProject
      .top(12)
      .map(([project, count]) => ({ item: project, count, pages: pagesByProject.get(project) })),
    coauthors: coauthorPages
      .top(5)
      .map(([id, count]) => ({ item: input.userNames[id] ?? "someone", count })),
    notation,
    longestLine: written(longest),
    firstLine: written(first),
    lastLine: written(last),
  }
}
