import type { InlineNode, Page, TopLevelBlock } from "@cosense-toolbox/parser"
import { parse } from "@cosense-toolbox/parser"
import { toHtml } from "@cosense-toolbox/parser/html"

import type { IconKey, LinkingSource, PageKey, Person, SourceLine, SourcePage, WrappedInput } from "../model/source.js"
import { pageKey } from "../model/source.js"
import type {
  LinkingPage,
  NotationCounts,
  PageRef,
  PreviewLine,
  Ranked,
  ScriptRef,
  Topic,
  WrappedData,
  WrittenLine,
} from "../model/wrapped.js"
import { argmax, histogram, longestRun, maxBy, minBy, sum, tally, topEntries, uniqueBy } from "./tally.js"
import { daysInYear, isoDateOfDayIndex, type LocalDate, localDate } from "./time.js"

export const titleKey = (title: string): string => title.toLowerCase().replaceAll(" ", "_")

export const pageUrl = (origin: string, project: string, title: string): string =>
  `${origin}/${encodeURIComponent(project)}/${encodeURIComponent(title.replaceAll(" ", "_"))}`

const pageRef = (origin: string, page: { readonly project: string; readonly title: string }): PageRef => ({
  project: page.project,
  title: page.title,
  url: pageUrl(origin, page.project, page.title),
})

export const charsOf = (text: string): number => [...text.replace(/^[ \t　]+/, "")].length

type LineKind = "title" | "line" | "codeHeader" | "code" | "tableHeader" | "table"

interface LineRole {
  readonly kind: LineKind
  readonly block: TopLevelBlock
  readonly nodes: readonly InlineNode[]
}

const rolesOfBlock = (block: TopLevelBlock): (readonly [number, LineRole])[] => {
  const at = block.position.start.line
  switch (block.type) {
    case "title":
      return [[at, { kind: "title", block, nodes: [] }]]
    case "line":
      return [[at, { kind: "line", block, nodes: block.children }]]
    case "codeBlock":
      return [
        [at, { kind: "codeHeader", block, nodes: [] }],
        ...block.lines.map((line) => [line.position.start.line, { kind: "code", block, nodes: [] }] as const),
      ]
    case "table":
      return [
        [at, { kind: "tableHeader", block, nodes: [] }],
        ...block.rows.map(
          (row) =>
            [row.position.start.line, { kind: "table", block, nodes: row.cells.flatMap((cell) => cell.children) }] as const,
        ),
      ]
    default:
      return []
  }
}

const rolesOfParsed = (page: Page): ReadonlyMap<number, LineRole> => new Map(page.children.flatMap(rolesOfBlock))

// 引用する一行のアイコンを集めるとき (collect) と集計のときとで、同じページを 2 度読み解かないように覚えておく。
const rolesByPage = new WeakMap<SourcePage, ReadonlyMap<number, LineRole>>()

const rolesOf = (page: SourcePage): ReadonlyMap<number, LineRole> => {
  const known = rolesByPage.get(page)
  if (known !== undefined) return known
  const roles = rolesOfParsed(parse(page.lines.map((line) => line.text).join("\n")))
  rolesByPage.set(page, roles)
  return roles
}

const descendants = (nodes: readonly InlineNode[]): InlineNode[] =>
  nodes.flatMap((node) => (node.type === "decoration" ? [node, ...descendants(node.children)] : [node]))

// 画像や動画の行は「書いた一行」として見せても言葉が無いので、最初・最後・一番長い一行から外す。
const MEDIA = new Set<InlineNode["type"]>(["image", "video", "audio", "embed"])

const isScriptFile = (fileName: string): ScriptRef["kind"] | null =>
  /\.(?:m?js|ts)$/i.test(fileName) ? "script" : /\.css$/i.test(fileName) ? "css" : null

interface TopicMention {
  readonly name: string
  readonly kind: Topic["kind"]
}

const mentionsIn = (nodes: readonly InlineNode[]): TopicMention[] =>
  descendants(nodes).flatMap((node): TopicMention[] =>
    node.type === "internalLink"
      ? [{ name: node.target, kind: "link" }]
      : node.type === "hashtag"
        ? [{ name: node.value, kind: "hashtag" }]
        : [],
  )

// [Foo] と #foo を別の話題にしないのは、Cosense ではどちらも同じページを指すため。
const rankTopics = (mentions: readonly TopicMention[], n: number): Topic[] => {
  const shown = new Map(mentions.toReversed().map((mention) => [titleKey(mention.name), mention]))
  return topEntries(
    tally(mentions, (mention) => titleKey(mention.name)),
    n,
  ).map(([key, count]) => ({ ...shown.get(key)!, count }))
}

const importedPages = (text: string): { project: string; title: string }[] =>
  [...text.matchAll(/\/api\/code\/([^/\s"'`]+)\/([^/\s"'`]+)\//g)].flatMap((match) => {
    try {
      return [{ project: decodeURIComponent(match[1]!), title: decodeURIComponent(match[2]!) }]
    } catch {
      return []
    }
  })

export const mineThisYear =
  (meId: string, year: number, timeZone: string) =>
  (line: SourceLine): boolean =>
    line.userId === meId && line.updated > 0 && localDate(line.updated, timeZone).year === year

// ユーザーページは中身ではなく本人を指して読まれ・リンクされるので、「読まれた」「リンクされた」の競争に入れない。
export const ownPagesWrittenThisYear = (
  pages: readonly SourcePage[],
  me: { readonly id: string; readonly name: string },
  isMineThisYear: (line: SourceLine) => boolean,
): SourcePage[] =>
  pages.filter(
    (page) => page.creatorId === me.id && titleKey(page.title) !== titleKey(me.name) && page.lines.some(isMineThisYear),
  )

// 関連ページを聞くのは 1 ページに 1 回の要求になるので、いまリンクの多いページに絞る。
export const LINK_CANDIDATES = 8

export const linkCandidates = (
  pages: readonly SourcePage[],
  me: { readonly id: string; readonly name: string },
  year: number,
  timeZone: string,
): SourcePage[] =>
  ownPagesWrittenThisYear(pages, me, mineThisYear(me.id, year, timeZone))
    .toSorted((a, b) => b.linkedFromCount - a.linkedFromCount)
    .slice(0, LINK_CANDIDATES)

// [name.icon] は同じプロジェクトの name のページを、[/other/name.icon] は other の name のページを指す。
export const iconKey = (project: string, user: string): IconKey => {
  const [, other, ...rest] = user.startsWith("/") ? user.split("/") : []
  return other === undefined || rest.length === 0 ? `${project}/${titleKey(user)}` : `${other}/${titleKey(rest.join("/"))}`
}

export interface IconRef {
  readonly project: string
  readonly user: string
}

const renderLine = (origin: string, project: string, text: string, icons: WrappedInput["iconImages"]): string => {
  // parser はページの 1 行目をタイトルとして読むので、ダミーのタイトルを付けてから外す。
  const parsed = parse(`_\n${text}`)
  return toHtml(
    { ...parsed, children: parsed.children.filter((block) => block.type !== "title") },
    {
      pageUrl: (title) =>
        title.startsWith("/")
          ? `${origin}/${title.slice(1).split("/").map(encodeURIComponent).join("/")}`
          : pageUrl(origin, project, title),
      iconImageUrl: (node) => icons[iconKey(project, node.user)] ?? null,
    },
  )
}

interface MyLine {
  readonly page: SourcePage
  readonly line: SourceLine
  readonly role: LineRole | undefined
  readonly chars: number
  readonly at: LocalDate
}

interface PageReading {
  readonly page: SourcePage
  readonly roles: ReadonlyMap<number, LineRole>
  readonly mine: readonly MyLine[]
}

const readPage = (page: SourcePage, isMine: (line: SourceLine) => boolean, timeZone: string): PageReading | null => {
  if (!page.lines.some(isMine)) return null
  const roles = rolesOf(page)
  const mine = page.lines.flatMap((line, index): MyLine[] =>
    isMine(line)
      ? [{ page, line, role: roles.get(index), chars: charsOf(line.text), at: localDate(line.updated, timeZone) }]
      : [],
  )
  return { page, roles, mine }
}

const isCode = (line: MyLine): boolean => line.role?.kind === "code" || line.role?.kind === "codeHeader"

const countNotation = (lines: readonly MyLine[]): NotationCounts => {
  const prose = lines.filter((line) => !isCode(line))
  const nodes = prose.flatMap((line) => descendants(line.role?.nodes ?? []))
  const count = (type: InlineNode["type"]): number => nodes.filter((node) => node.type === type).length
  const plainLines = prose.flatMap((line) =>
    line.role?.block.type === "line" && line.role.kind === "line" ? [{ line, block: line.role.block }] : [],
  )
  return {
    links: count("internalLink"),
    hashtags: count("hashtag"),
    projectLinks: count("projectLink"),
    externalLinks: count("externalLink"),
    icons: sum(nodes.map((node) => (node.type === "icon" ? node.count : 0))),
    images: count("image"),
    bold: nodes.filter((node) => node.type === "decoration" && node.bold).length,
    inlineCode: count("inlineCode"),
    formulas: count("formula"),
    codeLines: lines.filter((line) => line.role?.kind === "code").length,
    tableLines: lines.filter((line) => line.role?.kind === "table").length,
    quotes: plainLines.filter(({ block }) => block.quote).length,
    linesByIndent: histogram(
      plainLines.filter(({ line }) => line.line.text.trim() !== ""),
      6,
      ({ block }) => Math.min(block.indent, 5),
    ),
  }
}

const scriptsWritten = (reading: PageReading, origin: string): ScriptRef[] => {
  const linesByBlock = tally(
    reading.mine.filter((line) => line.role?.block.type === "codeBlock" && isCode(line)),
    (line) => line.role!.block,
  )
  return [...linesByBlock].flatMap(([block, linesWritten]) => {
    const kind = block.type === "codeBlock" ? isScriptFile(block.filename) : null
    return block.type === "codeBlock" && kind !== null
      ? [{ ...pageRef(origin, reading.page), fileName: block.filename, kind, linesWritten }]
      : []
  })
}

const scriptsUsed = (input: WrappedInput): PageRef[] =>
  uniqueBy(
    input.userPages.flatMap((userPage) =>
      parse(userPage.text).children.flatMap((block) =>
        block.type === "codeBlock" && /^(?:script\.js|style\.css)$/i.test(block.filename)
          ? importedPages(block.lines.map((line) => line.value).join("\n"))
          : [],
      ),
    ),
    (target) => `${target.project}/${titleKey(target.title)}`,
  )
    .slice(0, 12)
    .map((target) => pageRef(input.origin, target))

const writtenLine = (origin: string, icons: WrappedInput["iconImages"], entry: MyLine | null): WrittenLine | null =>
  entry === null
    ? null
    : {
        html: renderLine(origin, entry.page.project, entry.line.text, icons),
        chars: entry.chars,
        at: entry.line.updated,
        page: pageRef(origin, entry.page),
      }

// 選ぶ数は、背景に流したときに同じ行が何度も回ってこない程度。均等に選ぶのは、たくさん書いた月の行ばかりにならないようにするため。
const SNIPPETS = 40
const PREVIEW_LINES = 6
const PREVIEW_CHARS = 48

// 空の行は見本にしても何も見えないので飛ばす。
const previewOfTexts = (texts: readonly string[]): PreviewLine[] =>
  texts
    .map((text) => {
      const indent = /^[ \t\u3000]*/.exec(text)?.[0].length ?? 0
      const chars = [...text.slice(indent).trimEnd()]
      return { text: chars.length > PREVIEW_CHARS ? `${chars.slice(0, PREVIEW_CHARS - 1).join("")}…` : chars.join(""), indent }
    })
    .filter((line) => line.text !== "")
    .slice(0, PREVIEW_LINES)

// タイトルの行を除いた冒頭の行。
export const previewOf = (page: SourcePage): PreviewLine[] => previewOfTexts(page.lines.slice(1).map((line) => line.text))

// 図の枝は、一周に並べても重ならない数まで。
export const LINKING_PAGES = 14

const linkingPage = (origin: string, project: string, source: LinkingSource): LinkingPage => ({
  ...pageRef(origin, { project, title: source.title }),
  preview: previewOfTexts(source.descriptions),
})

const SNIPPET_CHARS = 36
const SNIPPET_MIN_CHARS = 6

const snippetsOf = (lines: readonly MyLine[]): string[] => {
  const texts = lines
    .toSorted((a, b) => a.line.updated - b.line.updated)
    .map((entry) => [...entry.line.text.trim()])
    .filter((chars) => chars.length >= SNIPPET_MIN_CHARS)
  const step = Math.max(1, texts.length / SNIPPETS)
  return Array.from({ length: Math.min(SNIPPETS, texts.length) }, (_, index) => texts[Math.floor(index * step)]!).map(
    (chars) => (chars.length > SNIPPET_CHARS ? `${chars.slice(0, SNIPPET_CHARS - 1).join("")}…` : chars.join("")),
  )
}

const PAGES_PER_SLOT = 3

// 日や時間帯ごとに、そこでたくさん書いたページを並べる。
const pagesBySlot = (origin: string, lines: readonly MyLine[], slots: number, slotOf: (line: MyLine) => number): PageRef[][] => {
  const bySlot = Array.from({ length: slots }, () => new Map<SourcePage, number>())
  for (const entry of lines) {
    const pages = bySlot[slotOf(entry)]
    pages?.set(entry.page, (pages.get(entry.page) ?? 0) + entry.chars)
  }
  return bySlot.map((pages) => topEntries(pages, PAGES_PER_SLOT).map(([page]) => pageRef(origin, page)))
}

// 一番長い一行・最初の一行・最後の一行の候補。画像や動画の行と、文字の無い行は外す。
const quotableOf = (lines: readonly MyLine[]): MyLine[] =>
  lines.filter(
    (line) =>
      !isCode(line) &&
      line.role?.kind === "line" &&
      line.chars > 0 &&
      !descendants(line.role.nodes).some((node) => MEDIA.has(node.type)),
  )

const quotesOf = (quotable: readonly MyLine[]) => ({
  longest: maxBy(quotable, (line) => line.chars),
  first: minBy(quotable, (line) => line.line.updated),
  last: maxBy(quotable, (line) => line.line.updated),
})

// 引用する一行に出てくるアイコン。画像を取るのは CLI (collect) で、集計はその画像を受け取って描く。
export const quotedIcons = (
  pages: readonly SourcePage[],
  me: { readonly id: string },
  year: number,
  timeZone: string,
): IconRef[] => {
  const isMine = mineThisYear(me.id, year, timeZone)
  const quotes = quotesOf(quotableOf(pages.flatMap((page) => readPage(page, isMine, timeZone)?.mine ?? [])))
  const icons = [quotes.first, quotes.longest, quotes.last].flatMap((line) =>
    line === null
      ? []
      : descendants(line.role?.nodes ?? []).flatMap((node) =>
          node.type === "icon" ? [{ project: line.page.project, user: node.user }] : [],
        ),
  )
  return uniqueBy(icons, (icon) => iconKey(icon.project, icon.user))
}

// ページに書いたほかの人の id。year を渡すと、その年に書き換えた行の人だけにする。
const othersOn = (page: SourcePage, meId: string, timeZone: string, year: number | null): Set<string> =>
  new Set(
    page.lines
      .filter(
        (line) =>
          line.userId !== "" && line.userId !== meId && (year === null || localDate(line.updated, timeZone).year === year),
      )
      .map((line) => line.userId),
  )

interface Coauthor {
  readonly id: string
  readonly pages: number
  // その人と一番多くのページを一緒に書いたプロジェクト。アイコンは、このプロジェクトのその人のユーザーページから読む。
  readonly project: string
}

// その年に自分と同じページに書いた人を、一緒に書いたページの多い順に並べる。
const coauthorsOf = (readings: readonly PageReading[], meId: string, year: number, timeZone: string): Coauthor[] => {
  const shared = readings.flatMap((reading) =>
    [...othersOn(reading.page, meId, timeZone, year)].map((id) => ({ id, project: reading.page.project })),
  )
  return topEntries(
    tally(shared, (entry) => entry.id),
    Number.POSITIVE_INFINITY,
  ).map(([id, pages]) => ({
    id,
    pages,
    project: topEntries(
      tally(
        shared.filter((entry) => entry.id === id),
        (entry) => entry.project,
      ),
      1,
    )[0]![0],
  }))
}

// 一緒に書いた人の画面に並べる人数。
const COAUTHORS_SHOWN = 5

// 一緒に書いた人の丸に出すアイコン。画像を取るのは CLI (collect) で、名前 (ユーザーページのタイトル) が分からない人は読まない。
export const coauthorIcons = (
  pages: readonly SourcePage[],
  me: { readonly id: string },
  year: number,
  timeZone: string,
  people: Readonly<Record<string, Person>>,
): IconRef[] => {
  const isMine = mineThisYear(me.id, year, timeZone)
  const readings = pages.flatMap((page) => readPage(page, isMine, timeZone) ?? [])
  return coauthorsOf(readings, me.id, year, timeZone)
    .slice(0, COAUTHORS_SHOWN)
    .flatMap(({ id, project }) => {
      const name = people[id]?.name
      return name === undefined || name === "" ? [] : [{ project, user: name }]
    })
}

export interface BuildOptions {
  readonly demo?: boolean
  readonly now?: Date
}

export const buildWrapped = (input: WrappedInput, options: BuildOptions = {}): WrappedData => {
  const { year, timeZone, origin, me } = input
  const isMine = mineThisYear(me.id, year, timeZone)
  const readings = input.pages.flatMap((page) => readPage(page, isMine, timeZone) ?? [])
  const myLines = readings.flatMap((reading) => reading.mine)

  const charsByDayOfYear = histogram(myLines, daysInYear(year), (line) => line.at.dayOfYear0, (line) => line.chars)
  const activeDays = charsByDayOfYear.filter((chars) => chars > 0).length
  const topDayIndex = argmax(charsByDayOfYear)
  const streak = longestRun(charsByDayOfYear)

  const charsByPage = tally(myLines, (line) => line.page, (line) => line.chars)
  const charsByProject = tally(myLines, (line) => line.page.project, (line) => line.chars)
  const pagesByProject = tally(readings, (reading) => reading.page.project)

  const prose = myLines.filter((line) => !isCode(line))
  const quotable = quotableOf(myLines)
  const quotes = quotesOf(quotable)

  const coauthors = coauthorsOf(readings, me.id, year, timeZone)

  const discussionReadings = readings.filter(
    (reading) => reading.page.creatorId !== me.id && othersOn(reading.page, me.id, timeZone, null).size > 0,
  )
  const discussionPages = discussionReadings.map((reading) => ({
    item: pageRef(origin, reading.page),
    count: reading.mine.length,
    people: othersOn(reading.page, me.id, timeZone, null).size + 1,
  }))
  // 議論の話題は、行の数ではなくページの数で数える。長い議論のページ 1 つの話題ばかりが並ばないように。
  const discussionTopics = discussionReadings.flatMap((reading) =>
    uniqueBy(
      [...reading.roles.values()].flatMap((role) => mentionsIn(role.nodes)),
      (mention) => titleKey(mention.name),
    ),
  )

  const own = ownPagesWrittenThisYear(input.pages, me, isMine)
  const linksFrom = (page: SourcePage) => input.linksFromThisYear[pageKey(page.project, page.id) satisfies PageKey]
  const mostLinked = own
    .map((page) => ({ page, links: linksFrom(page) }))
    .map(({ page, links }) => ({ page, links, thisYear: links?.count ?? -1 }))
    .filter(({ page, thisYear }) => thisYear > 0 || page.linkedFromCount > 0)
    .toSorted((a, b) => b.thisYear - a.thisYear || b.page.linkedFromCount - a.page.linkedFromCount)
    .slice(0, 5)
    .map(({ page, links, thisYear }) => ({
      item: pageRef(origin, page),
      count: Math.max(thisYear, 0),
      linkedFromCount: page.linkedFromCount,
      linkedFrom: (links?.from ?? []).slice(0, LINKING_PAGES).map((source) => linkingPage(origin, page.project, source)),
    }))

  const viewedPool = own.length > 0 ? own : readings.map((reading) => reading.page)
  const mostViewed = viewedPool
    .toSorted((a, b) => b.views - a.views)
    .slice(0, 5)
    .map((page) => ({ item: pageRef(origin, page), count: page.views, preview: previewOf(page) }))

  const newPages = input.pages
    .filter((page) => page.creatorId === me.id && localDate(page.created, timeZone).year === year)
    .toSorted((a, b) => b.created - a.created)
  const createdByProject = tally(newPages, (page) => page.project)

  return {
    version: 1,
    year,
    timeZone,
    generatedAt: (options.now ?? new Date()).toISOString(),
    demo: options.demo ?? false,
    user: { name: me.name, displayName: me.displayName, photoDataUrl: me.photoDataUrl },
    totals: {
      chars: sum(myLines.map((line) => line.chars)),
      lines: myLines.length,
      pages: charsByPage.size,
      pagesCreated: newPages.length,
      projects: charsByProject.size,
      projectsJoined: input.projects.length,
      activeDays,
      coauthors: coauthors.length,
    },
    charsByMonth: histogram(myLines, 12, (line) => line.at.month1to12 - 1, (line) => line.chars),
    charsByWeekday: histogram(myLines, 7, (line) => line.at.weekdaySunday0, (line) => line.chars),
    charsByHour: histogram(myLines, 24, (line) => line.at.hour0to23, (line) => line.chars),
    charsByDayOfYear,
    pagesByDayOfYear: pagesBySlot(origin, myLines, daysInYear(year), (line) => line.at.dayOfYear0),
    pagesByHour: pagesBySlot(origin, myLines, 24, (line) => line.at.hour0to23),
    lineSnippets: snippetsOf(quotable),
    topDay:
      topDayIndex < 0 ? null : { date: isoDateOfDayIndex(year, topDayIndex), chars: charsByDayOfYear[topDayIndex]! },
    longestStreak:
      streak === null
        ? null
        : {
            days: streak.length,
            start: isoDateOfDayIndex(year, streak.start),
            end: isoDateOfDayIndex(year, streak.start + streak.length - 1),
          },
    topPages: topEntries(charsByPage, 10).map(([page, count]): Ranked<PageRef> => ({ item: pageRef(origin, page), count })),
    newPages: newPages.slice(0, 24).map((page) => pageRef(origin, page)),
    topics: rankTopics(
      prose.flatMap((line) => mentionsIn(line.role?.nodes ?? [])),
      30,
    ),
    mostLinked,
    mostViewed,
    discussions: {
      count: discussionPages.length,
      pages: discussionPages.toSorted((a, b) => b.people - a.people || b.count - a.count).slice(0, 8),
      topics: rankTopics(discussionTopics, 16),
    },
    userScripts: {
      made: readings
        .flatMap((reading) => scriptsWritten(reading, origin))
        .toSorted((a, b) => b.linesWritten - a.linesWritten)
        .slice(0, 12),
      used: scriptsUsed(input),
    },
    projects: topEntries(charsByProject, 12).map(([project, count]) => ({
      item: project,
      count,
      pages: pagesByProject.get(project) ?? 0,
      pagesCreated: createdByProject.get(project) ?? 0,
      projectPages: input.projectSizes[project]?.pages ?? null,
      members: input.projectSizes[project]?.members ?? null,
    })),
    coauthors: coauthors.slice(0, COAUTHORS_SHOWN).map(({ id, pages, project }) => {
      const person = input.people[id]
      return {
        item: person?.displayName || person?.name || "someone",
        count: pages,
        icon: person === undefined || person.name === "" ? null : (input.iconImages[iconKey(project, person.name)] ?? null),
      }
    }),
    notation: countNotation(myLines),
    longestLine: writtenLine(origin, input.iconImages, quotes.longest),
    firstLine: writtenLine(origin, input.iconImages, quotes.first),
    lastLine: writtenLine(origin, input.iconImages, quotes.last),
  }
}
