import { describe, expect, it } from "vitest"

import type { SourceLine, SourcePage, WrappedInput } from "../../src/model/source.js"
import { buildWrapped, charsOf, coauthorIcons, exchangeIcons, iconKey, linkCandidates, quotedIcons } from "../../src/stats/analyze.js"
import { demoInput } from "../../src/stats/demo.js"

const ME = { id: "me-0001", name: "example-user", displayName: "Example", photoDataUrl: null }
const OTHER = "other-0002"
const TZ = "Asia/Tokyo"

const tokyoUnixSeconds = (iso: string): number => Date.parse(`${iso}+09:00`) / 1000

let lineNumber = 0
const line = (text: string, at: string, userId = ME.id): SourceLine => ({
  id: String(lineNumber++).padStart(24, "0"),
  text,
  updated: tokyoUnixSeconds(at),
  userId,
})

const page = (fields: Partial<SourcePage> & Pick<SourcePage, "title" | "lines">): SourcePage => ({
  project: "sample-project",
  id: `page-${fields.title}`,
  created: fields.lines[0]!.updated,
  updated: Math.max(...fields.lines.map((entry) => entry.updated)),
  views: 0,
  linkedFromCount: 0,
  creatorId: ME.id,
  ...fields,
})

const input = (pages: SourcePage[], extra: Partial<WrappedInput> = {}): WrappedInput => ({
  year: 2026,
  timeZone: TZ,
  origin: "https://scrapbox.io",
  me: ME,
  projects: ["sample-project"],
  pages,
  linksFromThisYear: {},
  userPages: [],
  people: {},
  iconImages: {},
  projectSizes: {},
  listSkipped: null,
  ...extra,
})

describe("charsOf", () => {
  it("字下げを数えず、絵文字も 1 文字と数える", () => {
    expect(charsOf("  \tあいう")).toBe(3)
    expect(charsOf("🍙ok")).toBe(3)
  })
})

describe("buildWrapped", () => {
  it("その年に自分が書いた行だけを数える", () => {
    const data = buildWrapped(
      input([
        page({
          title: "メモ",
          lines: [
            line("メモ", "2026-03-01T10:00:00"),
            line("今年の行 [リンク]", "2026-03-01T10:05:00"),
            line("去年の行", "2025-12-31T23:59:00"),
            line("ほかの人の行", "2026-03-02T09:00:00", OTHER),
          ],
        }),
      ]),
    )
    expect(data.totals.chars).toBe(2 + 10)
    expect(data.totals.lines).toBe(2)
    expect(data.charsByMonth[2]).toBe(12)
    expect(data.topics).toEqual([{ name: "リンク", kind: "link", count: 1 }])
    expect(data.totals.coauthors).toBe(1)
  })

  it("プロジェクトごとに、その年に書いた文字とページ、その年に作ったページ、いまのページ数と人数を出す", () => {
    const data = buildWrapped(
      input(
        [
          page({ title: "今年作った", lines: [line("今年作った", "2026-02-01T10:00:00"), line("abc", "2026-02-01T10:01:00")] }),
          page({
            title: "前からある",
            created: tokyoUnixSeconds("2025-06-01T10:00:00"),
            lines: [line("前からある", "2025-06-01T10:00:00"), line("de", "2026-03-01T10:00:00")],
          }),
          page({ project: "other-project", title: "よそ", lines: [line("よそ", "2026-04-01T10:00:00")] }),
        ],
        { projects: ["sample-project", "other-project"], projectSizes: { "sample-project": { pages: 120, members: 3 } } },
      ),
    )
    expect(data.projects).toEqual([
      { item: "sample-project", count: 5 + 3 + 2, pages: 2, pagesCreated: 1, projectPages: 120, members: 3 },
      { item: "other-project", count: 2, pages: 1, pagesCreated: 1, projectPages: null, members: null },
    ])
  })

  it("一覧を読まずに飛ばしたプロジェクトは、計算方法のページのためにそのまま渡す", () => {
    const listSkipped = { limit: 50_000, projects: [{ name: "sample-project", yearPages: 62_000 }] }
    expect(buildWrapped(input([], { listSkipped })).listSkipped).toEqual(listSkipped)
    expect(buildWrapped(input([])).listSkipped).toBeNull()
  })

  it("年の境目は指定したタイムゾーンで決める", () => {
    // 東京の 1 月 1 日 0 時 30 分は、UTC ではまだ前の年
    const data = buildWrapped(input([page({ title: "元日", lines: [line("元日", "2026-01-01T00:30:00")] })]))
    expect(data.totals.lines).toBe(1)
    expect(data.charsByDayOfYear[0]).toBe(2)
    expect(data.charsByHour[0]).toBe(2)
    expect(data.topDay).toEqual({ date: "2026-01-01", chars: 2 })
  })

  it("一番長く続けて書いた日数を数える", () => {
    const data = buildWrapped(
      input([
        page({
          title: "日記",
          lines: [
            line("日記", "2026-05-01T08:00:00"),
            line("a", "2026-05-02T08:00:00"),
            line("b", "2026-05-03T08:00:00"),
            line("c", "2026-05-10T08:00:00"),
          ],
        }),
      ]),
    )
    expect(data.longestStreak).toEqual({ days: 3, start: "2026-05-01", end: "2026-05-03" })
    expect(data.totals.activeDays).toBe(4)
  })

  it("ほかの人が作ったページに書いたら、議論に加わったページとして数え、そのページの話題を集める", () => {
    const data = buildWrapped(
      input([
        page({
          title: "相談",
          creatorId: OTHER,
          lines: [
            line("相談", "2026-04-01T10:00:00", OTHER),
            line("[設計] どうしよう #要相談", "2026-04-01T10:00:00", OTHER),
            line("[設計] はこうしたい", "2026-04-02T10:00:00"),
          ],
        }),
      ]),
    )
    expect(data.discussions.count).toBe(1)
    expect(data.discussions.pages[0]).toMatchObject({ item: { title: "相談" }, people: 2, count: 1 })
    expect(data.discussions.topics.map((topic) => topic.name)).toEqual(["設計", "要相談"])
  })

  it("月と曜日ごとに、書いた文字・行・ページ・日と、作ったページを数える", () => {
    const data = buildWrapped(
      input([
        page({
          title: "三月",
          lines: [line("三月", "2026-03-02T10:00:00"), line("あい", "2026-03-02T11:00:00"), line("うえお", "2026-03-04T11:00:00")],
        }),
        page({
          title: "古いページ",
          lines: [line("古いページ", "2025-12-01T10:00:00", OTHER), line("かき", "2026-03-02T12:00:00")],
          creatorId: OTHER,
        }),
      ]),
    )
    // 3 月 2 日は月曜、3 月 4 日は水曜。
    expect(data.byMonth[2]).toEqual({ chars: 9, lines: 4, pages: 2, pagesCreated: 1, activeDays: 2 })
    expect(data.byMonth[3]).toEqual({ chars: 0, lines: 0, pages: 0, pagesCreated: 0, activeDays: 0 })
    expect(data.byWeekday[1]).toEqual({ chars: 6, lines: 3, pages: 2, pagesCreated: 1, activeDays: 1 })
    expect(data.byWeekday[3]).toEqual({ chars: 3, lines: 1, pages: 1, pagesCreated: 0, activeDays: 1 })
  })

  it("議論のやり取りは、ほかの人の行のすぐ下に書いた返信を、前後の行ごと上から出し、行の印のアイコンを外す", () => {
    const third = "other-0003"
    const people = {
      [OTHER]: { name: "other-user", displayName: "Other" },
      [third]: { name: "third-user", displayName: "Third" },
    }
    const thread = page({
      title: "相談",
      creatorId: OTHER,
      lines: [
        line("相談", "2026-04-01T10:00:00", OTHER),
        line("[other-user.icon] どうしよう", "2026-04-01T10:00:00", OTHER),
        line(" こうしたい [example-user.icon]", "2026-04-02T10:00:00"),
        line(" 理由も書く", "2026-04-02T10:01:00"),
        line("  なるほど [third-user.icon]", "2026-04-03T10:00:00", third),
        line("別の話", "2026-04-03T11:00:00", OTHER),
        line("code:a.js", "2026-04-03T11:00:00", OTHER),
        line(" 長い議論", "2026-04-03T11:00:00", OTHER),
        line("それで", "2026-04-04T10:00:00", OTHER),
        line(" そうしよう", "2026-04-05T10:00:00"),
      ],
    })
    const quiet = page({
      title: "ひとこと",
      creatorId: OTHER,
      lines: [
        line("ひとこと", "2026-04-01T10:00:00", OTHER),
        line("書いた", "2026-04-01T10:00:00"),
        line("見た", "2026-04-02T10:00:00", third),
        line("見た", "2026-04-02T10:00:00", "other-0004"),
      ],
    })
    // 加わった人は「ひとこと」のほうが多いが、返信のある「相談」を先頭にする。
    const image = "data:image/png;base64,AAAA"
    const data = buildWrapped(
      input([quiet, thread], { people, iconImages: { [iconKey("sample-project", "third-user")]: image } }),
    )
    expect(data.discussions.pages.map((entry) => entry.item.title)).toEqual(["相談", "ひとこと"])
    expect(data.discussions.exchange).toEqual([
      { text: "どうしよう", indent: 0, mine: false, author: "Other", icon: null, gap: false },
      { text: "こうしたい", indent: 1, mine: true, author: "Example", icon: null, gap: false },
      { text: "理由も書く", indent: 1, mine: true, author: "Example", icon: null, gap: false },
      { text: "なるほど", indent: 2, mine: false, author: "Third", icon: image, gap: false },
      { text: "それで", indent: 0, mine: false, author: "Other", icon: null, gap: true },
      { text: "そうしよう", indent: 1, mine: true, author: "Example", icon: null, gap: false },
    ])
    expect(exchangeIcons([quiet, thread], ME, 2026, TZ, people)).toEqual([
      { project: "sample-project", user: "other-user" },
      { project: "sample-project", user: "third-user" },
    ])
  })

  it("やり取りは 7 行までにし、長い行は 40 文字で切る", () => {
    const lines = [line("長い議論", "2026-04-01T10:00:00", OTHER)]
    for (let index = 0; index < 6; index++) {
      lines.push(line(`問い ${index}`, "2026-04-01T10:00:00", OTHER), line("答".repeat(45), "2026-04-02T10:00:00"))
    }
    const data = buildWrapped(input([page({ title: "長い議論", creatorId: OTHER, lines })]))
    expect(data.discussions.exchange).toHaveLength(7)
    expect(data.discussions.exchange[1]?.text).toBe(`${"答".repeat(39)}…`)
  })

  it("一番多くのページを一緒に書いた人と、2 人で書いたページ数と行数、2 人の行が一番多いページを出す", () => {
    const third = "other-0003"
    const pages = [
      page({
        title: "多い",
        lines: [
          line("多い", "2026-05-01T10:00:00"),
          line("自分の行", "2026-05-01T10:00:00"),
          line("相手の行", "2026-05-02T10:00:00", OTHER),
          line("相手の行", "2026-05-02T10:00:00", OTHER),
          line("三人目の行", "2026-05-02T10:00:00", third),
          line("去年の相手の行", "2025-05-02T10:00:00", OTHER),
          line("", "2026-05-02T10:00:00", OTHER),
        ],
      }),
      page({ title: "少ない", lines: [line("少ない", "2026-05-01T10:00:00"), line("相手の行", "2026-05-03T10:00:00", OTHER)] }),
      page({ title: "三人目だけ", lines: [line("三人目だけ", "2026-05-01T10:00:00"), line("行", "2026-05-03T10:00:00", third)] }),
    ]
    const people = { [OTHER]: { name: "other-user", displayName: "Other" } }
    const data = buildWrapped(input(pages, { people }))
    expect(data.partner).toMatchObject({ name: "Other", icon: null, pages: 2, lines: 4, page: { title: "多い", lines: 3 } })
    expect(data.partner?.page?.preview[0]).toEqual({ text: "自分の行", indent: 0 })
  })

  it("一緒に書いた人がいなければ、議論のやり取りも一緒に書いた人も出さない", () => {
    const data = buildWrapped(input([page({ title: "ひとり", lines: [line("ひとり", "2026-05-01T10:00:00")] })]))
    expect(data.partner).toBeNull()
    expect(data.discussions.exchange).toEqual([])
  })

  it("自分が書いた code:script.js と、ユーザーページが読み込むスクリプトを見つける", () => {
    const data = buildWrapped(
      input(
        [
          page({
            title: "道具",
            lines: [
              line("道具", "2026-06-01T10:00:00"),
              line("code:script.js", "2026-06-01T10:00:00"),
              line(" console.log(1)", "2026-06-01T10:00:00"),
              line(" console.log(2)", "2026-06-01T10:00:00"),
            ],
          }),
        ],
        {
          userPages: [
            {
              project: "sample-project",
              text: 'example-user\ncode:script.js\n import "/api/code/shared-tools/%E9%81%93%E5%85%B7/script.js"',
            },
          ],
        },
      ),
    )
    expect(data.userScripts.made).toEqual([
      expect.objectContaining({ title: "道具", fileName: "script.js", kind: "script", linesWritten: 3 }),
    ])
    expect(data.userScripts.used).toEqual([
      { project: "shared-tools", title: "道具", url: "https://scrapbox.io/shared-tools/%E9%81%93%E5%85%B7" },
    ])
    expect(data.notation.codeLines).toBe(2)
  })

  it("今年のリンクの数で、一番関連付けられたページを決める", () => {
    const pages = [
      page({ title: "A", linkedFromCount: 30, lines: [line("A", "2026-02-01T10:00:00")] }),
      page({ title: "B", linkedFromCount: 10, lines: [line("B", "2026-02-01T10:00:00")] }),
    ]
    const data = buildWrapped(
      input(pages, {
        linksFromThisYear: { "sample-project/page-A": { count: 2, from: [] }, "sample-project/page-B": { count: 7, from: [] } },
      }),
    )
    expect(data.mostLinked.map((entry) => [entry.item.title, entry.count, entry.linkedFromCount])).toEqual([
      ["B", 7, 10],
      ["A", 2, 30],
    ])
    expect(linkCandidates(pages, ME, 2026, TZ).map((entry) => entry.title)).toEqual(["A", "B"])
  })

  it("リンク元のページに、URL と、字下げを外して 48 文字で切った冒頭の行を付ける", () => {
    const pages = [page({ title: "A", linkedFromCount: 3, lines: [line("A", "2026-02-01T10:00:00")] })]
    const data = buildWrapped(
      input(pages, {
        linksFromThisYear: {
          "sample-project/page-A": {
            count: 3,
            from: [{ title: "読んだ本", descriptions: ["[A] を読んだ", " 字下げした行", "", "長".repeat(60)] }],
          },
        },
      }),
    )
    expect(data.mostLinked[0]?.linkedFrom).toEqual([
      {
        project: "sample-project",
        title: "読んだ本",
        url: "https://scrapbox.io/sample-project/%E8%AA%AD%E3%82%93%E3%81%A0%E6%9C%AC",
        preview: [
          { text: "[A] を読んだ", indent: 0 },
          { text: "字下げした行", indent: 1 },
          { text: `${"長".repeat(47)}…`, indent: 0 },
        ],
      },
    ])
  })

  it("自分のユーザーページは、読まれた・リンクされたページに入れない", () => {
    const pages = [
      page({ title: "example-user", views: 900, linkedFromCount: 50, lines: [line("example-user", "2026-02-01T10:00:00")] }),
      page({ title: "notes", views: 40, linkedFromCount: 3, lines: [line("notes", "2026-02-01T10:00:00")] }),
    ]
    const data = buildWrapped(input(pages))
    expect(data.mostViewed.map((entry) => entry.item.title)).toEqual(["notes"])
    expect(data.mostLinked.map((entry) => entry.item.title)).toEqual(["notes"])
    expect(linkCandidates(pages, ME, 2026, TZ).map((entry) => entry.title)).toEqual(["notes"])
  })

  it("読まれたページに、タイトルを除いた冒頭の行を字下げごと付ける", () => {
    const pages = [
      page({
        title: "notes",
        views: 40,
        lines: [
          line("notes", "2026-02-01T10:00:00"),
          line("", "2026-02-01T10:00:00"),
          line("最初の行", "2026-02-01T10:00:00"),
          line("  字下げした行", "2026-02-01T10:00:00"),
          line("長".repeat(60), "2026-02-01T10:00:00"),
        ],
      }),
    ]
    expect(buildWrapped(input(pages)).mostViewed[0]?.preview).toEqual([
      { text: "最初の行", indent: 0 },
      { text: "字下げした行", indent: 2 },
      { text: `${"長".repeat(47)}…`, indent: 0 },
    ])
  })

  it("一番長い行を、parser の HTML にして返す", () => {
    const data = buildWrapped(
      input([page({ title: "長い", lines: [line("長い", "2026-07-01T10:00:00"), line("[* 太字] と [リンク]", "2026-07-01T10:00:00")] })]),
    )
    expect(data.longestLine?.html).toContain('href="https://scrapbox.io/sample-project/%E3%83%AA%E3%83%B3%E3%82%AF"')
    expect(data.longestLine?.html).toContain("<strong>太字</strong>")
  })

  it("アイコンの画像を受け取ったら、引用する一行のアイコンを画像で描き、無いアイコンは名前の文字で描く", () => {
    const lines = [line("一行", "2026-07-01T10:00:00"), line("[example-user.icon] と [nobody.icon] が書いた", "2026-07-01T10:00:00")]
    const pages = [page({ title: "一行", lines })]
    const image = "data:image/png;base64,AAAA"
    const html = buildWrapped(input(pages, { iconImages: { [iconKey("sample-project", "example-user")]: image } })).longestLine?.html
    expect(html).toContain(`<img class="icon" src="${image}" alt="example-user"`)
    expect(html).toContain(">nobody</a>")
    expect(quotedIcons(pages, ME, 2026, TZ)).toEqual([
      { project: "sample-project", user: "example-user" },
      { project: "sample-project", user: "nobody" },
    ])
  })

  it("一緒に書いた人に、その人と一番多くのページを一緒に書いたプロジェクトのアイコンを付け、無ければ null にする", () => {
    const third = "other-0003"
    const shared = (project: string, title: string, others: readonly string[]): SourcePage =>
      page({
        project,
        title,
        lines: [line(title, "2026-05-01T10:00:00"), ...others.map((id) => line("ほかの人の行", "2026-05-02T10:00:00", id))],
      })
    const pages = [
      shared("sample-project", "a", [OTHER]),
      shared("other-project", "b", [OTHER, third]),
      shared("other-project", "c", [OTHER]),
    ]
    const people = {
      [OTHER]: { name: "other-user", displayName: "Other" },
      [third]: { name: "third-user", displayName: "Third" },
    }
    const image = "data:image/png;base64,AAAA"
    expect(coauthorIcons(pages, ME, 2026, TZ, people)).toEqual([
      { project: "other-project", user: "other-user" },
      { project: "other-project", user: "third-user" },
    ])
    const data = buildWrapped(input(pages, { people, iconImages: { [iconKey("other-project", "other-user")]: image } }))
    expect(data.coauthors).toEqual([
      { item: "Other", count: 3, icon: image },
      { item: "Third", count: 1, icon: null },
    ])
  })

  it("名前の分からない人のアイコンは読まない", () => {
    const pages = [page({ title: "a", lines: [line("a", "2026-05-01T10:00:00"), line("b", "2026-05-01T10:00:00", OTHER)] })]
    expect(coauthorIcons(pages, ME, 2026, TZ, {})).toEqual([])
    expect(buildWrapped(input(pages)).coauthors).toEqual([{ item: "someone", count: 1, icon: null }])
  })

  it("ほかのプロジェクトを指すアイコンは、そのプロジェクトのページとして引く", () => {
    expect(iconKey("sample-project", "/other-project/Some User")).toBe("other-project/some_user")
    expect(iconKey("sample-project", "Some User")).toBe("sample-project/some_user")
  })

  it("日ごとに、その日たくさん書いたページを 3 つまで返す", () => {
    const at = "2026-03-01T10:00:00"
    const data = buildWrapped(
      input([
        page({ title: "中", lines: [line("中", at), line("あいうえお", at)] }),
        page({ title: "多い", lines: [line("多い", at), line("あいうえおかきくけこさしすせそ", at)] }),
        page({ title: "最小", lines: [line("最小", at)] }),
        page({ title: "少し", lines: [line("少し", at), line("あ", at)] }),
      ]),
    )
    expect(data.pagesByDayOfYear).toHaveLength(365)
    expect(data.pagesByDayOfYear[59]?.map((ref) => ref.title)).toEqual(["多い", "中", "少し"])
    expect(data.pagesByDayOfYear[59]?.[0]?.url).toBe("https://scrapbox.io/sample-project/%E5%A4%9A%E3%81%84")
    expect(data.pagesByDayOfYear[60]).toEqual([])
  })

  it("時間帯ごとに、その時間にたくさん書いたページを 3 つまで返す", () => {
    const data = buildWrapped(
      input([
        page({ title: "夜", lines: [line("夜", "2026-03-01T21:10:00"), line("あいうえお", "2026-03-02T21:40:00")] }),
        page({ title: "朝", lines: [line("朝", "2026-03-01T07:00:00")] }),
      ]),
    )
    expect(data.pagesByHour).toHaveLength(24)
    expect(data.pagesByHour[21]?.map((ref) => ref.title)).toEqual(["夜"])
    expect(data.pagesByHour[7]?.map((ref) => ref.title)).toEqual(["朝"])
    expect(data.pagesByHour[12]).toEqual([])
  })

  it("行の断片は、字下げを外し、短すぎる行を除き、長い行は 36 文字で切って、書いた順に返す", () => {
    const data = buildWrapped(
      input([
        page({
          title: "断片",
          lines: [
            line("断片", "2026-05-01T09:00:00"),
            line("長".repeat(50), "2026-05-02T10:00:00"),
            line("  字下げした行です", "2026-05-01T10:00:00"),
            line("短い", "2026-05-01T10:01:00"),
          ],
        }),
      ]),
    )
    expect(data.lineSnippets).toEqual(["字下げした行です", `${"長".repeat(35)}…`])
  })
})

describe("demoInput", () => {
  it("毎回同じデータになり、どの画面にも何かが出る", () => {
    const first = buildWrapped(demoInput(2026), { demo: true, now: new Date(0) })
    const second = buildWrapped(demoInput(2026), { demo: true, now: new Date(0) })
    expect(second).toEqual(first)
    expect(first.totals.chars).toBeGreaterThan(10_000)
    expect(first.discussions.count).toBeGreaterThan(0)
    expect(first.userScripts.made.length).toBeGreaterThan(0)
    expect(first.userScripts.used.length).toBeGreaterThan(0)
    expect(first.mostLinked.length).toBeGreaterThan(0)
    expect(first.mostLinked[0]?.linkedFrom.length).toBeGreaterThan(0)
    expect(first.longestStreak?.days).toBeGreaterThan(1)
    expect(first.coauthors.length).toBeGreaterThan(0)
    for (const coauthor of first.coauthors) expect(coauthor.icon).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(first.partner?.page).not.toBeNull()
    expect(first.discussions.exchange.some((said) => said.mine)).toBe(true)
    expect(first.discussions.exchange.some((said) => !said.mine)).toBe(true)
    for (const said of first.discussions.exchange) expect(said.icon).toMatch(/^data:image\/svg\+xml;base64,/)
  })

  it("一覧を読まずに飛ばしたプロジェクトは無い", () => {
    expect(buildWrapped(demoInput(2026), { demo: true }).listSkipped).toBeNull()
  })
})
