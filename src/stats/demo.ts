// プロジェクトも人もページも、すべて架空。実データから作った例は、公開するリポジトリに入れられないため。
import type { IncomingLinks, Me, PageKey, SourceLine, SourcePage, WrappedInput } from "../model/source.js"
import { pageKey } from "../model/source.js"
import { iconKey, LINK_CANDIDATES, LINKING_PAGES, mineThisYear, ownPagesWrittenThisYear } from "./analyze.js"

// 似顔絵の写真は使えない (実在の人に見える) ので、色と形だけで描いたアバターにする。
const avatar = (colors: { readonly back: string; readonly shirt: string; readonly hair: string }): string =>
  `data:image/svg+xml;base64,${btoa(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">',
      `<rect width="96" height="96" fill="${colors.back}"/>`,
      `<circle cx="48" cy="112" r="44" fill="${colors.shirt}"/>`,
      '<circle cx="48" cy="46" r="21" fill="#ffcfc6"/>',
      `<path d="M26 44c0-15 10-23 22-23s22 8 22 23c-6-9-13-12-22-12s-16 3-22 12z" fill="${colors.hair}"/>`,
      '<circle cx="40" cy="48" r="2.6" fill="#1f2328"/><circle cx="56" cy="48" r="2.6" fill="#1f2328"/>',
      '<path d="M42 56q6 5 12 0" stroke="#1f2328" stroke-width="2.4" fill="none" stroke-linecap="round"/>',
      "</svg>",
    ].join(""),
  )}`

export const DEMO_AVATAR = avatar({ back: "#ffe45c", shirt: "#3d72f5", hair: "#342d9c" })

const ME: Me = { id: "demo-user-0001", name: "tsumugi", displayName: "つむぎ", photoDataUrl: DEMO_AVATAR }
const KAI = { id: "demo-user-0002", name: "kai", displayName: "かい", icon: avatar({ back: "#cfe0ff", shirt: "#2fae80", hair: "#5a3a22" }) }
const RIN = { id: "demo-user-0003", name: "rin", displayName: "りん", icon: avatar({ back: "#ffd8e4", shirt: "#342d9c", hair: "#1f2328" }) }
const SORA = { id: "demo-user-0004", name: "sora", displayName: "そら", icon: avatar({ back: "#d6f2e6", shirt: "#c4462f", hair: "#8a5a2b" }) }
const MOMO = { id: "demo-user-0005", name: "momo", displayName: "もも", icon: avatar({ back: "#fff1b8", shirt: "#d9487c", hair: "#3b2a55" }) }
const OTHERS = [KAI, RIN, SORA, MOMO]
const PROJECTS = ["tsumugi-notes", "kitchen-lab", "book-circle", "open-garden", "tiny-tools"]
// プロジェクトのいまの大きさ。書いたページより多ければよいので、数は決め打ちにする。
const PROJECT_SIZES: Readonly<Record<string, { readonly pages: number; readonly members: number }>> = {
  "tsumugi-notes": { pages: 1_284, members: 1 },
  "kitchen-lab": { pages: 862, members: 7 },
  "book-circle": { pages: 2_315, members: 12 },
  "open-garden": { pages: 5_406, members: 38 },
  "tiny-tools": { pages: 417, members: 4 },
}

// Math.random を使わないのは、スクリーンショットとテストで毎回同じデータにしたいため。
const random = (seed: number) => {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!
  const weighted = (weights: readonly number[]): number => {
    const total = weights.reduce((sum, weight) => sum + weight, 0)
    let roll = next() * total
    for (const [index, weight] of weights.entries()) {
      roll -= weight
      if (roll < 0) return index
    }
    return weights.length - 1
  }
  return { next, pick, weighted, int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)) }
}

const TOPICS = [
  "ぬか漬け",
  "発酵",
  "読書会",
  "庭仕事",
  "UserScript",
  "週報",
  "散歩",
  "コーヒー",
  "パン作り",
  "設計メモ",
  "振り返り",
  "写真",
  "旅の記録",
  "家計",
  "ことば集め",
  "ハーブ",
]
const TAGS = ["memo", "todo", "idea", "読みたい", "やってみた", "要相談", "2-hop", "季節"]
const PHRASES = [
  "今日はすこし寒かったので、早めに切り上げた",
  "思っていたより時間がかかったけど、手順は見えてきた",
  "あとで読み返すために、気づいたことを箇条書きにしておく",
  "次はもう少し塩を控えめにしてみる",
  "みんなの意見を聞いてから決めたい",
  "去年のページとつなげておくと、変化が追える",
  "小さく試して、うまくいったら広げる",
  "図にすると分かりやすいかもしれない",
  "この話は別のページに切り出したほうがよさそう",
  "参考になったページをリンクしておく",
  "朝のうちに片づけると一日が軽い",
  "読み終わったら感想を足す",
]
const TITLES = [
  "ぬか床の様子",
  "読書会: 砂の本",
  "庭の水やり当番",
  "週報",
  "コーヒーの淹れかた",
  "パンの発酵時間",
  "散歩で見つけた花",
  "設計メモ: 小さな道具",
  "振り返り",
  "旅の記録: 海辺の町",
  "ハーブの育てかた",
  "ことば集め",
  "家計の見直し",
  "写真の整理",
  "読みたい本",
  "夜のメモ",
]

const iconOf = (name: string): string => `[${name}.icon]`

export const demoInput = (year: number, timeZone = "Asia/Tokyo"): WrappedInput => {
  const rand = random(year * 7919)
  const start = Date.UTC(year, 0, 1) / 1000 - 9 * 3600
  const monthWeights = [6, 5, 9, 7, 6, 5, 4, 5, 7, 10, 8, 6]
  const weekdayWeights = [10, 6, 5, 6, 5, 7, 9]
  const hourWeights = [6, 4, 2, 1, 0.5, 0.5, 1, 2, 3, 3, 3, 3, 4, 3, 3, 3, 3, 3, 4, 5, 6, 8, 9, 8]

  const daysBefore = (month: number): number => {
    let days = 0
    for (let m = 0; m < month; m++) days += new Date(Date.UTC(year, m + 1, 0)).getUTCDate()
    return days
  }

  const momentThisYear = (): number => {
    for (;;) {
      const month = rand.weighted(monthWeights)
      const day = rand.int(0, new Date(Date.UTC(year, month + 1, 0)).getUTCDate() - 1)
      const dayOfYear = daysBefore(month) + day
      const weekday = new Date(Date.UTC(year, 0, 1 + dayOfYear)).getUTCDay()
      if (rand.next() * 10 > weekdayWeights[weekday]!) continue
      const hour = rand.weighted(hourWeights)
      return start + dayOfYear * 86_400 + hour * 3600 + rand.int(0, 3599)
    }
  }

  let lineCounter = 0
  const lineId = (): string => (lineCounter++).toString(16).padStart(24, "0")

  const sentence = (): string => {
    const topic = rand.pick(TOPICS)
    const roll = rand.next()
    if (roll < 0.3) return `[${topic}] について: ${rand.pick(PHRASES)}`
    if (roll < 0.45) return `${rand.pick(PHRASES)} #${rand.pick(TAGS)}`
    if (roll < 0.55) return `[* ${topic}]`
    if (roll < 0.62) return `${iconOf(ME.name)} ${rand.pick(PHRASES)}`
    if (roll < 0.67) return `[https://example.com/photos/${rand.int(100, 999)}.jpg]`
    if (roll < 0.72) return `\`${topic}\` を [${rand.pick(TOPICS)}] とつなげる`
    if (roll < 0.76) return `> ${rand.pick(PHRASES)}`
    return `${rand.pick(PHRASES)}。[${topic}]`
  }

  const pages: SourcePage[] = []
  const usedTitles = new Set<string>()
  // 同じタイトルを 2 度使うと別のページにならないので、Cosense の人がよくするように日付を付けて分ける。
  const titleFor = (created: number): string => {
    const date = new Date(created * 1000)
    const stamp = `${date.getUTCMonth() + 1}/${date.getUTCDate()}`
    for (;;) {
      const base = rand.pick(TITLES)
      const title = base === "週報" ? `週報 ${year}-W${String(rand.int(1, 52)).padStart(2, "0")}` : base
      const unique = usedTitles.has(title) ? `${title} ${stamp}` : title
      if (!usedTitles.has(unique)) {
        usedTitles.add(unique)
        return unique
      }
    }
  }

  const makePage = (project: string, creator: string, mineShare: number): SourcePage => {
    const created = rand.next() < 0.7 ? momentThisYear() : start - rand.int(30, 900) * 86_400
    const title = titleFor(created)
    const lines: SourceLine[] = [{ id: lineId(), text: title, updated: created, userId: creator }]
    const count = rand.int(5, 26)
    for (let i = 0; i < count; i++) {
      const mine = rand.next() < mineShare
      const author = mine ? ME.id : rand.pick(OTHERS).id
      const indent = rand.weighted([6, 4, 2, 1])
      const updated = Math.max(created, mine || rand.next() < 0.6 ? momentThisYear() : created)
      lines.push({ id: lineId(), text: `${" ".repeat(indent)}${sentence()}`, updated, userId: author })
    }
    const updated = Math.max(...lines.map((line) => line.updated))
    return {
      project,
      id: `demo-page-${String(pages.length + 1).padStart(4, "0")}`,
      title,
      created,
      updated,
      views: Math.round(rand.next() ** 3 * 900) + rand.int(1, 20),
      linkedFromCount: Math.round(rand.next() ** 2 * 40),
      creatorId: creator,
      lines,
    }
  }

  for (let i = 0; i < 150; i++) {
    const project = rand.pick(PROJECTS.slice(0, 4))
    pages.push(makePage(project, ME.id, 0.85))
  }
  for (let i = 0; i < 46; i++) {
    const project = rand.pick(PROJECTS)
    pages.push(makePage(project, rand.pick(OTHERS).id, 0.15))
  }

  const scriptPage = (project: string, title: string, fileName: string, code: readonly string[]): SourcePage => {
    const at = momentThisYear()
    const text = [title, "ちょっとした道具をつくった。#UserScript", `code:${fileName}`, ...code.map((line) => ` ${line}`)]
    return {
      project,
      id: `demo-page-${String(pages.length + 1).padStart(4, "0")}`,
      title,
      created: at,
      updated: at,
      views: rand.int(40, 300),
      linkedFromCount: rand.int(2, 12),
      creatorId: ME.id,
      lines: text.map((line) => ({ id: lineId(), text: line, updated: at, userId: ME.id })),
    }
  }
  pages.push(
    scriptPage("tiny-tools", "行を並べ替える", "script.js", [
      'import { sortLines } from "./sort.js"',
      'scrapbox.PageMenu.addMenu({ title: "並べ替え", onClick: sortLines })',
    ]),
    scriptPage("tiny-tools", "今日の日付を入れる", "script.js", [
      'scrapbox.PopupMenu.addButton({ title: "今日", onClick: () => new Date().toLocaleDateString() })',
    ]),
    scriptPage("tiny-tools", "やわらかい見出し", "style.css", [
      ".line .level-2 { letter-spacing: .04em }",
      ".line .level-3 { color: var(--page-link-color) }",
    ]),
  )

  // 年が明けてすぐの一行を、アイコンの記法から始める。最初の一行のカードで、アイコンが画像で出るところを見せるため。
  const newYear = start + 60
  pages.push({
    project: "tsumugi-notes",
    id: `demo-page-${String(pages.length + 1).padStart(4, "0")}`,
    title: "書き初め",
    created: newYear,
    updated: newYear,
    views: 12,
    linkedFromCount: 1,
    creatorId: ME.id,
    lines: ["書き初め", `${iconOf(ME.name)} 今年も、思いついたことはまずここに書く`].map((text) => ({
      id: lineId(),
      text,
      updated: newYear,
      userId: ME.id,
    })),
  })

  // 議論の画面のやり取りの見本。乱数の文では返信に見えないので、読書会の相談を決め打ちで書く。
  // 行の終わりのアイコンは、Cosense の議論で書いた人が付ける印。
  const thread: readonly (readonly [{ readonly id: string; readonly name: string }, string])[] = [
    [KAI, "次の読書会で読む本を決めたい"],
    [KAI, " 候補があれば、下に書いてください"],
    [RIN, " [砂の本] と同じ作家の短編集はどうだろう"],
    [ME, "  短編集なら、1 回に 2 編ずつ読めそう"],
    [SORA, "  長いものも読みたい。夏休みに合わせるとか"],
    [ME, "   夏なら [旅の記録: 海辺の町] で話した紀行文もいい"],
    [MOMO, "    それ、ずっと読んでみたかった"],
    [KAI, " 当日の進め方"],
    [SORA, "  図書館の予約は引き受けます"],
    [ME, "   助かります。返す日も書いておいてください"],
    [RIN, "  場所はいつもの喫茶店でいい？"],
    [ME, "   いいと思う。奥の席なら静かに話せる"],
    [KAI, " では、短編集を先にして、夏に紀行文にしよう"],
    [ME, "  賛成。日程のページも作っておく"],
    [RIN, "   ありがとう、助かる"],
    [MOMO, " 当日は焼き菓子を持っていきます"],
    [ME, "  楽しみにしてる"],
  ]
  const threadAt = start + 101 * 86_400 + 21 * 3600
  pages.push({
    project: "book-circle",
    id: `demo-page-${String(pages.length + 1).padStart(4, "0")}`,
    title: "次の読書会で読む本",
    created: threadAt,
    updated: threadAt + thread.length * 300,
    views: 64,
    linkedFromCount: 3,
    creatorId: KAI.id,
    lines: [
      { id: lineId(), text: "次の読書会で読む本", updated: threadAt, userId: KAI.id },
      ...thread.map(([person, text], index) => ({
        id: lineId(),
        text: `${text} ${iconOf(person.name)}`,
        updated: threadAt + (index + 1) * 300,
        userId: person.id,
      })),
    ],
  })

  const isMine = mineThisYear(ME.id, year, timeZone)
  // リンク元は、同じプロジェクトのほかのページから選ぶ。Cosense の関連ページと同じく、冒頭の数行を付ける。
  const linkingFrom = (target: SourcePage, count: number): IncomingLinks["from"] =>
    pages
      .filter((page) => page.project === target.project && page !== target)
      .slice(0, Math.min(count, LINKING_PAGES))
      .map((page) => ({ title: page.title, descriptions: page.lines.slice(1, 6).map((line) => line.text) }))
  const linksFromThisYear: Record<PageKey, IncomingLinks> = Object.fromEntries(
    ownPagesWrittenThisYear(pages, ME, isMine)
      .toSorted((a, b) => b.linkedFromCount - a.linkedFromCount)
      .slice(0, LINK_CANDIDATES)
      .map((page) => {
        const count = Math.round(page.linkedFromCount * (0.3 + rand.next() * 0.6))
        return [pageKey(page.project, page.id), { count, from: linkingFrom(page, count) }]
      }),
  )

  return {
    year,
    timeZone,
    origin: "https://scrapbox.io",
    me: ME,
    projects: PROJECTS,
    pages,
    linksFromThisYear,
    userPages: [
      {
        project: "tsumugi-notes",
        text: [
          ME.name,
          "code:script.js",
          ' import "/api/code/tiny-tools/行を並べ替える/script.js"',
          ' import "/api/code/tiny-tools/今日の日付を入れる/script.js"',
          ' import "/api/code/open-garden/リンクを数える/script.js"',
          "code:style.css",
          ' @import "/api/code/tiny-tools/やわらかい見出し/style.css";',
        ].join("\n"),
      },
    ],
    people: Object.fromEntries(OTHERS.map((other) => [other.id, { name: other.name, displayName: other.displayName }])),
    // 自分と一緒に書いた人のアイコンは、どのプロジェクトでも、その人の作り物のアバターにする。
    iconImages: Object.fromEntries(
      [{ name: ME.name, icon: DEMO_AVATAR }, ...OTHERS].flatMap((person) =>
        PROJECTS.map((project) => [iconKey(project, person.name), person.icon]),
      ),
    ),
    projectSizes: PROJECT_SIZES,
    listSkipped: null,
  }
}
