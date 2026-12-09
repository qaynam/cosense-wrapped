// 利用者のページから来た文字列は、すべて esc を通してから HTML に埋める。ページのタイトルや行は
// 何でも書けるので、通さないとそのまま HTML として動く。
import type { ExchangeLine, PageRef, PreviewLine, Topic, WrappedData } from "../../../../src/model/wrapped"
import { CARD_CAPTION, cardContent, DEFAULT_CARD_OPTIONS } from "../share/card-content"
import { argmax, charsLikened, cssString, dayLabel, esc, momentLabel, num, partOfDay, weekdayName } from "./format"
import { piecesOf } from "./notation"

export type Theme = "ground" | "paper" | "blue" | "code" | "badge" | "lemon" | "ink"

export interface Slide {
  readonly id: string
  readonly theme: Theme
  readonly html: string
}

// 括弧とカーソルを見せてから畳むのは、編集中の行からカーソルが離れるとリンクになる Cosense の見た目をなぞるため。
const bracket = (inner: string): string =>
  `<span class="br" data-a="bracket"><span class="br-mark br-open" aria-hidden="true">[</span><span class="br-text">${inner}</span><span class="br-mark br-close" aria-hidden="true">]</span></span>`

const counter = (value: number): string => `<span data-count="${value}">${num(value)}</span>`

// 桁ごとのリール。並びの 2 番目が答えの数字なので、動かさなければそのまま数字として読める。
// 先頭に 1 つ上の数字を置くのは、止まるときに少し行き過ぎて戻ったとき、上の札がのぞくようにするため。
// 右の桁ほど札を多くして、速く回して見せる。
const reel = (value: number): string => {
  let column = 0
  const cells = [...num(value)].map((char) => {
    if (!/\d/.test(char)) return `<span class="reel-sep">${char}</span>`
    const digit = Number(char)
    const count = 16 + column * 6
    column += 1
    const strip = Array.from({ length: count }, (_, index) => `<span>${(digit + 11 - index) % 10}</span>`).join("")
    return `<span class="reel"><span class="reel-face">${char}</span><span class="reel-strip">${strip}</span></span>`
  })
  return `<span class="reels" data-reel role="img" aria-label="${num(value)}"><span aria-hidden="true">${cells.join("")}</span></span><span class="reel-caret" aria-hidden="true"></span>`
}

const external = (ref: PageRef, inner: string, className = ""): string =>
  `<a class="${className}" href="${esc(ref.url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`

const projectLabel = (project: string): string => `<span class="project">/${esc(project)}</span>`

const initialOf = (name: string): string => esc([...name.trim()][0]?.toUpperCase() ?? "?")

const icon = (name: string, size: "s" | "m" | "l" = "m"): string =>
  `<span class="icon icon-${size}" aria-hidden="true">${initialOf(name)}</span>`

// data: の画像だけを使う。CLI が埋めたもの以外 (http の URL など) を読み込むと、ページを開くたびに外へ要求が出る。
const PHOTO = /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml);base64,[A-Za-z0-9+/=]+$/

export const userPhoto = (d: WrappedData): string | null =>
  d.user.photoDataUrl !== null && PHOTO.test(d.user.photoDataUrl) ? d.user.photoDataUrl : null

// 画像が無い、または CLI が埋めた data: の画像でないときは、頭文字の丸にする。
const pictureIcon = (name: string, image: string | null, size: "s" | "m" | "l"): string =>
  image === null || !PHOTO.test(image)
    ? icon(name, size)
    : `<span class="icon icon-${size} icon-photo" aria-hidden="true" data-initial="${initialOf(name)}"><img src="${image}" alt="" decoding="async"></span>`

const userIcon = (d: WrappedData, size: "s" | "m" | "l"): string => pictureIcon(d.user.name, userPhoto(d), size)

// 名前は 1 行に収める。2 行に折り返すと、大きさで多さを見せている話題の並びが崩れるため。
const TOPIC_CHARS = 22

const topicChip = (topic: Topic, scale: number, extra: boolean, index: number): string => {
  const chars = [...topic.name]
  const name = esc(chars.length > TOPIC_CHARS ? `${chars.slice(0, TOPIC_CHARS - 1).join("")}…` : topic.name)
  return `<span class="chip chip-${topic.kind}${extra ? " extra" : ""}" data-a="pop" style="--s:${scale.toFixed(2)};--i:${index}" title="${esc(topic.name)}">${
    topic.kind === "hashtag" ? `#${name}` : `<span class="chip-br">[</span>${name}<span class="chip-br">]</span>`
  }<small>${num(topic.count)}</small></span>`
}

// 狭い画面で隠す分があるのは、画面を縦に流さないので、入りきらない分を出せないため。
const chips = (topics: readonly Topic[], limit: number, shownOnPhone: number): string => {
  const shown = topics.slice(0, limit)
  const most = shown[0]?.count ?? 1
  return shown.map((topic, index) => topicChip(topic, 0.85 + (topic.count / most) * 1.15, index >= shownOnPhone, index)).join("")
}

const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
const dayIndex = (year: number, month: number, day: number): number =>
  Math.round((Date.UTC(year, month, day) - Date.UTC(year, 0, 1)) / 86_400_000)

// 濃さを固定の文字数で区切らないのは、人によって 1 日に書く量が 10 倍以上違い、どちらかでは全部同じ色になるため。
const levels = (byDay: readonly number[]): ((chars: number) => number) => {
  const written = byDay.filter((chars) => chars > 0).toSorted((a, b) => a - b)
  const at = (q: number): number => written[Math.min(written.length - 1, Math.floor(q * written.length))] ?? 0
  const [q1, q2, q3] = [at(0.25), at(0.5), at(0.75)]
  return (chars) => (chars <= 0 ? 0 : chars <= q1 ? 1 : chars <= q2 ? 2 : chars <= q3 ? 3 : 4)
}

// 位置を乱数にしないのは、真ん中の年の数字にタイルが重ならないようにするため。
const TILE_SPOTS: readonly (readonly [number, number, number])[] = [
  [3, 5, -6],
  [24, 2, 4],
  [68, 3, -3],
  [85, 11, 6],
  [1, 33, 3],
  [87, 37, -5],
  [5, 63, -4],
  [83, 65, 4],
  [14, 84, 5],
  [37, 89, -2],
  [59, 87, 3],
  [77, 85, -6],
  [45, 1, 2],
  [-4, 88, -8],
  [93, 88, 7],
  [97, 58, -3],
]

const intro = (d: WrappedData): Slide => {
  const titles = [...d.topPages.map((entry) => entry.item), ...d.newPages].map((ref) => ref.title)
  const tiles = [...new Set(titles)]
    .slice(0, TILE_SPOTS.length)
    .map((title, index) => {
      const [x, y, r] = TILE_SPOTS[index]!
      return `<span class="float-tile" style="--x:${x}%;--y:${y}%;--r:${r}deg;--i:${index}"><b>${esc(title)}</b><i></i><i></i></span>`
    })
    .join("")
  return {
    id: "intro",
    theme: "ground",
    html: `
      <div class="float-field" aria-hidden="true">${tiles}</div>
      <div class="intro">
        <p class="intro-who">${userIcon(d, "l")}<span>${esc(d.user.displayName)}</span></p>
        <h1 class="intro-year" aria-label="${d.year}"><span class="intro-br" aria-hidden="true">[</span><span class="intro-text" aria-hidden="true"><span class="intro-sel"></span>${d.year}</span><span class="intro-br" aria-hidden="true">]</span><span class="intro-caret" aria-hidden="true"></span></h1>
        <p class="intro-lede">あなたの 1年間の Cosense を振り返る。</p>
        <p class="scroll-hint">スクロールかタップで次へ <span aria-hidden="true">↓</span></p>
      </div>`,
  }
}

// 1 列に並べる行の数。列ごとに選ぶ行をずらすのは、上下の列に同じ行が並ばないようにするため。
const FLOW_ROWS = 8
const FLOW_PER_ROW = 6

// 背景に、今年書いた行の断片を流す。同じ並びを 2 回続けて置くのは、半分の長さだけ動かして始めに戻すと、継ぎ目が見えないため。
const flow = (snippets: readonly string[]): string => {
  if (snippets.length === 0) return ""
  const rowsHtml = Array.from({ length: FLOW_ROWS }, (_, row) => {
    const picked = Array.from({ length: FLOW_PER_ROW }, (_, k) => snippets[(row * 5 + k * 7) % snippets.length]!)
    const run = `<span>${picked.map((text) => `<span>${esc(text)}</span>`).join("")}</span>`
    return `<p class="flow-row" style="--row:${row}">${run}${run}</p>`
  }).join("")
  return `<div class="flow" aria-hidden="true">${rowsHtml}</div>`
}

const characters = (d: WrappedData): Slide => ({
  id: "chars",
  theme: "blue",
  html: `
    ${flow(d.lineSnippets)}
    <p class="eyebrow" data-a="rise">${d.year}年にあなたが書いた文字数</p>
    <p class="mega">${bracket(reel(d.totals.chars))}</p>
    <p class="lede" data-a="rise">${esc(charsLikened(d.totals.chars))}</p>
    <ul class="stat-row">
      <li data-a="rise"><b>${counter(d.totals.lines)}</b>行</li>
      <li data-a="rise"><b>${counter(d.totals.pages)}</b>ページ</li>
      <li data-a="rise"><b>${counter(d.totals.projects)}</b>プロジェクト<small>（参加している ${num(d.totals.projectsJoined)} のうち）</small></li>
    </ul>`,
})

const pages = (d: WrappedData): Slide => ({
  id: "pages",
  theme: "ground",
  html: `
    <h2 class="headline" data-a="rise">${bracket(`${counter(d.totals.pages)}ページ`)}に新しく書き込み、${
      d.totals.pagesCreated > 0 ? `${bracket(`${counter(d.totals.pagesCreated)}ページ`)}を新しく作った` : "ページを育てた"
    }</h2>
    <p class="note" data-a="rise">たくさん書いたページ</p>
    <ol class="tiles">${d.topPages
      .slice(0, 8)
      .map(
        (entry, index) => `
        <li class="tile${index >= 4 ? " extra" : ""}" data-a="tile">
          ${external(
            entry.item,
            `<span class="tile-title">${esc(entry.item.title)}</span>
             <span class="tile-meta">${projectLabel(entry.item.project)}</span>
             <span class="tile-count">${num(entry.count)}<small>文字</small></span>`,
            "tile-link",
          )}
        </li>`,
      )
      .join("")}</ol>`,
})

// マウスで見る人と指で見る人とで、操作の言い方を分ける。隠した方は読み上げられないので、二重には読まれない。
const byPointer = (hover: string, touch: string): string =>
  `<span class="say-hover">${hover}</span><span class="say-touch">${touch}</span>`

// 画面の操作の説明。数え方の説明は画面には書かず、計算方法のページ (about.csnx) にまとめる。
const remark = (html: string): string => `<p class="remark" data-a="rise">※${html}</p>`

// Cosense の記法の文を、リンクの色と太字だけ付けて HTML にする。文字はすべて esc を通す。
const notated = (text: string): string =>
  piecesOf(text)
    .map((piece) =>
      piece.kind === "text" ? esc(piece.text) : piece.kind === "link" ? `<span class="n-link">${esc(piece.text)}</span>` : `<b>${esc(piece.text)}</b>`,
    )
    .join("")

const calendar = (d: WrappedData): Slide => {
  const level = levels(d.charsByDayOfYear)
  const topIndex = argmax(d.charsByDayOfYear)
  const rows = Array.from({ length: 12 }, (_, month) => {
    const cells = Array.from({ length: daysInMonth(d.year, month) }, (_, day) => {
      const index = dayIndex(d.year, month, day + 1)
      const chars = d.charsByDayOfYear[index] ?? 0
      const top = index === topIndex ? " cell-top" : ""
      const weekday = new Date(Date.UTC(d.year, month, day + 1)).getUTCDay()
      return `<i class="cell l${level(chars)}${top}" data-day="${index}" data-month="${month}" data-weekday="${weekday}"></i>`
    }).join("")
    return `<div class="cal-row"><span class="cal-month">${month + 1}</span><div class="cal-cells" data-a="cells">${cells}</div></div>`
  }).join("")
  return {
    id: "calendar",
    theme: "code",
    html: `
      <h2 class="headline" data-a="rise">書いた日は ${bracket(`${counter(d.totals.activeDays)}日`)}</h2>
      <div class="calendar" role="img" aria-label="日ごとに書いた文字の量">${rows}</div>
      ${remark(
        byPointer(
          "マスにマウスを置くと、その日に書いたページが出ます。クリックすると出たままになり、ページを開けます。",
          "マスを長く押すかタップすると、その日に書いたページが出て、ページを開けます。",
        ),
      )}
      <ul class="stat-row">
        ${d.topDay ? `<li data-a="rise"><small>一番多く書いた日</small><b>${esc(dayLabel(d.topDay.date))}</b> ${num(d.topDay.chars)}文字</li>` : ""}
        ${
          d.longestStreak && d.longestStreak.days > 1
            ? `<li data-a="rise"><small>連続で書き続けた日数</small><b>${num(d.longestStreak.days)}日</b> ${esc(dayLabel(d.longestStreak.start))}〜${esc(dayLabel(d.longestStreak.end))}</li>`
            : ""
        }
      </ul>`,
  }
}

// data-period は「月の何番目」「曜日の何番目」。棒に指やマウスを置くと、その月や曜日に書いた量を出す (live.ts)。
const bars = (values: readonly number[], labels: readonly string[], highlight: number, period: "month" | "weekday"): string => {
  const most = Math.max(1, ...values)
  return values
    .map(
      (value, index) =>
        `<li class="${index === highlight ? "bar bar-top" : "bar"}" data-period="${period}" data-index="${index}"><span class="bar-fill" data-a="grow-y" style="--h:${((value / most) * 100).toFixed(1)}%"></span><span class="bar-label">${esc(labels[index] ?? "")}</span></li>`,
    )
    .join("")
}

const rhythm = (d: WrappedData): Slide => {
  const month = argmax(d.charsByMonth)
  const weekday = argmax(d.charsByWeekday)
  return {
    id: "rhythm",
    theme: "badge",
    html: `
      <h2 class="headline" data-a="rise">一番書いたのは${bracket(`${month + 1}月`)}、<br>曜日では${bracket(`${weekdayName(weekday)}曜`)}</h2>
      <div class="charts">
        <figure><ol class="bars bars-12">${bars(d.charsByMonth, Array.from({ length: 12 }, (_, i) => String(i + 1)), month, "month")}</ol><figcaption>月ごと</figcaption></figure>
        <figure><ol class="bars bars-7">${bars(d.charsByWeekday, ["日", "月", "火", "水", "木", "金", "土"], weekday, "weekday")}</ol><figcaption>曜日ごと</figcaption></figure>
      </div>
      ${remark(`${byPointer("棒にマウスを置くと", "棒を長く押すと")}、その月や曜日に書いた量が出ます。`)}`,
  }
}

const clock = (byHour: readonly number[], top: number): string => {
  const most = Math.max(1, ...byHour)
  const spokes = byHour
    .map((value, hour) => {
      const angle = ((hour + 0.5) / 24) * Math.PI * 2 - Math.PI / 2
      const inner = 70
      const outer = inner + 4 + (value / most) * 96
      const [x1, y1, x2, y2] = [Math.cos(angle) * inner, Math.sin(angle) * inner, Math.cos(angle) * outer, Math.sin(angle) * outer]
      return `<line class="${hour === top ? "spoke spoke-top" : "spoke"}" data-a="sprout" data-hour="${hour}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`
    })
    .join("")
  // 棒は細くて指やマウスで狙いにくいので、時間帯ごとの扇形を、見えない当たりの場所として重ねる。
  const hits = byHour
    .map((_, hour) => {
      const [from, to] = [(hour / 24) * Math.PI * 2 - Math.PI / 2, ((hour + 1) / 24) * Math.PI * 2 - Math.PI / 2]
      const point = (radius: number, angle: number): string => `${(Math.cos(angle) * radius).toFixed(1)} ${(Math.sin(angle) * radius).toFixed(1)}`
      return `<path class="hour-hit" data-hour="${hour}" d="M${point(40, from)} L${point(176, from)} A176 176 0 0 1 ${point(176, to)} L${point(40, to)} A40 40 0 0 0 ${point(40, from)}Z"/>`
    })
    .join("")
  const marks = [0, 6, 12, 18]
    .map((hour) => {
      const angle = (hour / 24) * Math.PI * 2 - Math.PI / 2
      return `<text x="${(Math.cos(angle) * 52).toFixed(1)}" y="${(Math.sin(angle) * 52 + 5).toFixed(1)}">${hour}</text>`
    })
    .join("")
  return `<svg class="clock" viewBox="-180 -180 360 360" role="img" aria-label="時刻ごとに書いた文字の量"><circle r="66"/>${marks}${spokes}${hits}</svg>`
}

const hours = (d: WrappedData): Slide => {
  const hour = argmax(d.charsByHour)
  return {
    id: "hours",
    theme: "ink",
    html: `
      <div class="split">
        <div>
          <p class="eyebrow" data-a="rise">一番多く書き込んだ時間帯</p>
          <h2 class="headline headline-hour" data-a="rise">${bracket(`${hour}時台`)}</h2>
          <p class="lede" data-a="rise">${partOfDay(hour)}に筆が進むタイプ。</p>
          ${remark(`${byPointer("時計の棒にマウスを置くと", "時計の棒を長く押すと")}、その時間に書いた量とページが出ます。`)}
        </div>
        ${clock(d.charsByHour, hour)}
      </div>`,
  }
}

// 長いページ名をほかの見出しと同じ大きさで出すと、3 行以上に折り返して画面に入らない。
const linkHeadline = (text: string, inner: string): string =>
  `<h2 class="headline headline-link${[...text].length > 20 ? " headline-long" : ""}" data-a="rise">${inner}</h2>`

// 背景に浮かべる話題の名前の位置 (横の %) と、上っていく速さの違い。札の並びとは別に、ゆっくり下から上へ流す。
const DRIFT_SPOTS: readonly (readonly [number, number])[] = [
  [4, 0],
  [17, 5],
  [31, 2],
  [46, 7],
  [60, 1],
  [74, 6],
  [88, 3],
  [10, 9],
  [38, 4],
  [67, 8],
  [94, 10],
  [24, 11],
  [53, 12],
  [81, 13],
]

const drift = (topics: readonly Topic[]): string => {
  const names = topics.slice(0, DRIFT_SPOTS.length)
  if (names.length === 0) return ""
  const items = names
    .map((topic, index) => {
      const [x, lane] = DRIFT_SPOTS[index]!
      const name = esc(topic.kind === "hashtag" ? `#${topic.name}` : `[${topic.name}]`)
      return `<span style="--x:${x}%;--lane:${lane}">${name}</span>`
    })
    .join("")
  return `<div class="drift" aria-hidden="true">${items}</div>`
}

const topics = (d: WrappedData): Slide | null => {
  const top = d.topics[0]
  if (top === undefined) return null
  return {
    id: "topics",
    theme: "paper",
    html: `
      ${drift(d.topics.slice(1).toReversed())}
      <p class="eyebrow" data-a="rise">${d.year}年一番考えた話題</p>
      ${linkHeadline(top.name, bracket(esc(top.kind === "hashtag" ? `#${top.name}` : top.name)))}
      <p class="lede" data-a="rise">今年は全部で ${num(top.count)} のリンクを作っています。</p>
      <div class="chips">${chips(d.topics.slice(1), 24, 12)}</div>`,
  }
}

const linked = (d: WrappedData): Slide | null => {
  const top = d.mostLinked[0]
  if (top === undefined) return null
  const thisYear = top.count > 0
  const shown = Math.min(thisYear ? top.count : top.linkedFromCount, 14)
  // 位置は図の幅と高さに対する % で決める。図は画面の形に合わせて横長にも縦長にもなるので、まわりのページもそれに沿って広がる。
  const spots = Array.from({ length: shown }, (_, index) => {
    const angle = (index / shown) * Math.PI * 2 - Math.PI / 2
    const radius = index % 2 === 0 ? 1 : 0.78
    return { x: (50 + Math.cos(angle) * radius * 45).toFixed(1), y: (50 + Math.sin(angle) * radius * 42).toFixed(1) }
  })
  const edges = spots.map((spot) => `<line class="edge" data-a="draw" x1="50" y1="50" x2="${spot.x}" y2="${spot.y}"/>`).join("")
  // 名前の分かるリンク元は、枝のカードに名前を出す。data-linking は top.linkedFrom の何番目か (live.ts が冒頭の行を出す)。
  const nodes = spots
    .map((spot, index) => {
      const source = thisYear ? top.linkedFrom[index] : undefined
      const place = `left:${spot.x}%;top:${spot.y}%`
      return source === undefined
        ? `<span class="node" data-a="pop" style="${place};--n:${index}"></span>`
        : `<a class="node node-named" data-a="pop" data-linking="${index}" style="${place};--n:${index}" href="${esc(source.url)}" target="_blank" rel="noopener noreferrer"><span class="node-title">${esc(source.title)}</span></a>`
    })
    .join("")
  return {
    id: "linked",
    theme: "blue",
    html: `
      <p class="eyebrow" data-a="rise">一番リンクされたページ</p>
      <div class="graph">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${edges}</svg>
        <div class="graph-nodes">${nodes}</div>
        ${external(top.item, `<span class="graph-title">${esc(top.item.title)}</span>${projectLabel(top.item.project)}`, "graph-center")}
      </div>
      <p class="lede" data-a="rise">${
        thisYear
          ? `${bracket(`${counter(top.count)}ページ`)}からリンクされた`
          : `${bracket(`${counter(top.linkedFromCount)}ページ`)}からリンクされている`
      }</p>
      ${
        thisYear && top.linkedFrom.length > 0
          ? remark(`${byPointer("まわりのページにマウスを置くと", "まわりのページを長く押すと")}、そのページの始めの行が出ます。`)
          : ""
      }`,
  }
}

const viewed = (d: WrappedData): Slide | null => {
  const top = d.mostViewed[0]
  if (top === undefined) return null
  // data-preview は d.mostViewed の何番目か。指やマウスを置くと、そのページの冒頭を出す (live.ts)。
  return {
    id: "viewed",
    theme: "lemon",
    html: `
      <div class="split split-wide">
        <div data-preview="0">
          <p class="eyebrow" data-a="rise">一番読まれたページは</p>
          ${linkHeadline(top.item.title, external(top.item, bracket(esc(top.item.title))))}
          <p class="lede viewed-count" data-a="rise">${counter(top.count)}回読まれた</p>
        </div>
        <div>
          <ol class="list viewed-list" data-a="rise">${d.mostViewed
            .slice(0, 5)
            .map(
              (entry, index) =>
                `<li data-preview="${index}"><b class="rank">${index + 1}</b>${external(entry.item, esc(entry.item.title))}<span>${num(entry.count)}回</span></li>`,
            )
            .join("")}</ol>
          ${remark(`${byPointer("ページ名にマウスを置くと", "ページ名を長く押すと")}、ページの始めの行が出ます。`)}
        </div>
      </div>`,
  }
}

// やり取りの 1 行。Cosense の議論でよくするように、書いた人のアイコンを行の終わりに付ける。
// 出していない行のあいだには、省いたことが分かる印を置く。
const exchangeLine = (said: ExchangeLine): string =>
  `${said.gap ? `<li class="said-gap" aria-hidden="true" data-a="said">…</li>` : ""}<li class="said${said.mine ? " said-mine" : ""}" style="--indent:${Math.min(said.indent, 4)}" data-a="said"><span class="said-text">${notated(said.text)}</span>${pictureIcon(said.author, said.icon, "s")}<span class="sr-only">（${esc(said.author)}）</span></li>`

const discussions = (d: WrappedData): Slide | null => {
  const top = d.discussions.pages[0]
  if (top === undefined) return null
  return {
    id: "discussions",
    theme: "ground",
    html: `
      <h2 class="headline" data-a="rise">${bracket(`${counter(d.discussions.count)}ページ`)}の議論に加わった</h2>
      <div class="discuss">
        <article class="card" data-a="rise">
          ${external(top.item, `<h3 class="card-title">${esc(top.item.title)}</h3>`)}
          <p class="card-sub">${num(top.people)}人が議論に参加している</p>
          ${d.discussions.exchange.length > 0 ? `<ul class="exchange">${d.discussions.exchange.map(exchangeLine).join("")}</ul>` : ""}
        </article>
        <div>
          <ol class="list">${d.discussions.pages
            .slice(1, 6)
            .map(
              (entry, index) =>
                `<li class="${index >= 2 ? "extra" : ""}" data-a="rise">${external(entry.item, esc(entry.item.title))}<span>${num(entry.people)}人</span></li>`,
            )
            .join("")}</ol>
          ${d.discussions.topics.length > 0 ? `<p class="eyebrow" data-a="rise">多かった話題</p><div class="chips chips-small">${chips(d.discussions.topics, 10, 6)}</div>` : ""}
        </div>
      </div>`,
  }
}

const scripts = (d: WrappedData): Slide => {
  const { made, used } = d.userScripts
  const madeLines =
    made.length === 0
      ? `<li class="code-comment">// なし</li>`
      : made
          .map(
            (entry, index) =>
              `<li class="${index >= 4 ? "extra" : ""}" data-a="type">${external(entry, `<span class="code-kw">${entry.kind === "css" ? "@import" : "export"}</span> <span class="code-str">"${esc(entry.project)}/${esc(entry.title)}/${esc(entry.fileName)}"</span>`)} <span class="code-comment">// ${num(entry.linesWritten)}行</span></li>`,
          )
          .join("")
  const usedLines =
    used.length === 0
      ? `<li class="code-comment">// ユーザーページから読み込んでいるスクリプトは無かった</li>`
      : used
          .map(
            (entry, index) =>
              `<li class="${index >= 4 ? "extra" : ""}" data-a="type"><span class="code-kw">import</span> ${external(entry, `<span class="code-str">"/api/code/${esc(entry.project)}/${esc(entry.title)}/…"</span>`)}</li>`,
          )
          .join("")
  return {
    id: "scripts",
    theme: "ink",
    html: `
      <h2 class="headline" data-a="rise">${made.length > 0 ? `${bracket(`${counter(made.length)}個`)}のスクリプトを書いた` : "今年はスクリプトを書かなかった"}</h2>
      <div class="codes">
        <figure class="codeblock" data-a="rise"><figcaption>code:made.js</figcaption><ol>${madeLines}</ol></figure>
        <figure class="codeblock" data-a="rise"><figcaption>code:script.js <small>あなたのユーザーページ</small></figcaption><ol>${usedLines}</ol></figure>
      </div>
      ${remark(`${byPointer("コードの行にマウスを置くと", "コードの行を長く押すと")}、エディタのようにカーソルが付いてきます。`)}`,
  }
}

const projects = (d: WrappedData): Slide | null => {
  if (d.projects.length === 0) return null
  const most = Math.max(1, ...d.projects.map((entry) => entry.count))
  return {
    id: "projects",
    theme: "paper",
    html: `
      <h2 class="headline" data-a="rise">一番多く書き込んだプロジェクトは ${bracket(`/${esc(d.projects[0]!.item)}`)}</h2>
      ${remark(`${byPointer("プロジェクトの名前にマウスを置くと", "プロジェクトの名前を長く押すと")}、そのプロジェクトの大きさと、あなたが書いた量が出ます。`)}
      <ol class="hbars">${d.projects
        .slice(0, 8)
        .map(
          (entry, index) =>
            `<li class="${index >= 5 ? "extra" : ""}" data-a="rise" data-project="${index}"><span class="hbar-name">/${esc(entry.item)}</span><span class="hbar"><span class="hbar-fill" data-a="grow-x" style="--w:${((entry.count / most) * 100).toFixed(1)}%"></span></span><span class="hbar-count">${num(entry.count)}文字 · ${num(entry.pages)}ページ</span></li>`,
        )
        .join("")}</ol>`,
  }
}

const notation = (d: WrappedData): Slide => {
  const n = d.notation
  const rows: [string, number, string][] = [
    [`<span class="n-link">[リンク]</span>`, n.links, "ページへのリンク"],
    [`<span class="n-link">#タグ</span>`, n.hashtags, "タグ"],
    [`<span class="n-link">[/project/page]</span>`, n.projectLinks, "ほかのプロジェクトへ"],
    [`<span class="n-ext">[https://…]</span>`, n.externalLinks, "外部リンク"],
    [`${userIcon(d, "s")}`, n.icons, "アイコン"],
    [`<span class="n-img"></span>`, n.images, "画像"],
    [`<strong>[* 太字]</strong>`, n.bold, "太字"],
    [`<code class="n-code">\`code\`</code>`, n.inlineCode, "コード"],
    [`<span class="n-block">code:</span>`, n.codeLines, "コードブロックの行"],
    [`<span class="n-block">table:</span>`, n.tableLines, "表の行"],
    [`<span class="n-quote">&gt; 引用</span>`, n.quotes, "引用"],
    [`<span class="n-math">[$ 数式]</span>`, n.formulas, "数式"],
  ]
  // 多い順に並べて順位を付ける。並びの順で、どの記法をよく使ったかが分かるようにするため。
  const shown = rows.filter(([, count]) => count > 0).toSorted(([, a], [, b]) => b - a)
  const indentMost = Math.max(1, ...n.linesByIndent)
  const deepest = n.linesByIndent.findLastIndex((count) => count > 0)
  const indents = n.linesByIndent
    .slice(0, Math.max(1, deepest + 1))
    .map(
      (count, depth) =>
        `<li style="--indent:${depth}" data-a="rise" aria-label="字下げ ${depth}段 ${num(count)}行">${depth > 0 ? `<span class="indent-steps" aria-hidden="true">${depth}</span>` : ""}<span class="dot"></span><span class="hbar"><span class="hbar-fill" data-a="grow-x" style="--w:${((count / indentMost) * 100).toFixed(1)}%"></span></span><span class="hbar-count">${num(count)}</span></li>`,
    )
    .join("")
  return {
    id: "notation",
    theme: "badge",
    html: `
      <h2 class="headline" data-a="rise">記法の内訳</h2>
      <div class="notation">
        <article class="card">
          <h3 class="card-title">よく使った記法</h3>
          <ul class="n-rows">${shown
            .map(
              ([sample, count, label], index) =>
                `<li class="${index >= 6 ? "extra" : ""}" data-a="rise"><span class="n-rank">#${index + 1}</span><span class="n-sample">${sample}</span><span class="n-label">${label}</span><b>${num(count)}</b></li>`,
            )
            .join("")}</ul>
        </article>
        <article class="card">
          <h3 class="card-title">字下げの深さ</h3>
          <ul class="indents">${indents}</ul>
        </article>
      </div>`,
  }
}

const lines = (d: WrappedData): Slide | null => {
  const entries = [
    ["今年最初の一行", d.firstLine],
    ["一番長い一行", d.longestLine],
    ["今年最後の一行", d.lastLine],
  ] as const
  const cards = entries
    .filter(([, line]) => line !== null)
    .map(
      ([label, line], lane) => `
      <article class="card line-card" data-a="rise">
        <p class="card-sub">${label} · ${esc(momentLabel(line!.at, d.timeZone))} · ${num(line!.chars)}文字</p>
        <div class="rendered" data-a="typecard" data-lane="${lane}">${line!.html}</div>
        <p class="card-sub card-foot">${external(line!.page, esc(line!.page.title))} ${projectLabel(line!.page.project)}</p>
      </article>`,
    )
  if (cards.length === 0) return null
  // 打つカーソルに付ける名前の札。どの行も自分の行なので、自分のユーザー名にする (Cosense の札と同じく表示名ではない)。
  return {
    id: "lines",
    theme: "ground",
    html: `<h2 class="headline" data-a="rise">今年の一行</h2><div class="line-cards peer-caret" style="--peer-name:${esc(cssString(d.user.name))}">${cards.join("")}</div>`,
  }
}

// Cosense のページ一覧のカード。タイトルの下に、ページの始めの行を小さく並べる。
const pageCard = (page: PageRef & { readonly preview: readonly PreviewLine[] }): string =>
  external(
    page,
    `<span class="page-card-title">${esc(page.title)}</span><span class="page-card-lines">${page.preview
      .map((line) => `<span class="page-card-line" style="--indent:${Math.min(line.indent, 3)}">${notated(line.text)}</span>`)
      .join("")}</span>`,
    "page-card",
  )

const people = (d: WrappedData): Slide | null => {
  const partner = d.partner
  if (partner === null) return null
  const others = d.coauthors.slice(1)
  return {
    id: "people",
    theme: "lemon",
    html: `
      <h2 class="headline headline-center" data-a="rise">一緒に議論し、ナレッジを育てている人</h2>
      <div class="partner">
        <div class="partner-who">
          <p class="partner-face" data-a="pop">${pictureIcon(partner.name, partner.icon, "l")}<b>${esc(partner.name)}</b></p>
          <p class="lede partner-stats" data-a="rise">2 人で ${bracket(`${counter(partner.pages)}ページ`)}に、${bracket(`${counter(partner.lines)}行`)}を書き込んだ</p>
        </div>
        ${
          partner.page === null
            ? ""
            : `<figure class="partner-page" data-a="rise">${pageCard(partner.page)}<figcaption>2 人で一番多く書き込んだページ · ${num(partner.page.lines)}行</figcaption></figure>`
        }
      </div>
      ${
        others.length === 0
          ? ""
          : `<div class="people-more"><p class="eyebrow" data-a="rise">ほかにも一緒に書いた人</p><ol class="people">${others
              .map(
                (entry, index) =>
                  `<li data-a="pop" style="--i:${index + 1}">${pictureIcon(entry.item, entry.icon, "m")}<b>${esc(entry.item)}</b><small>${num(entry.count)}ページ</small></li>`,
              )
              .join("")}</ol></div>`
      }`,
  }
}

const summary = (d: WrappedData): Slide => {
  const month = argmax(d.charsByMonth)
  const hour = argmax(d.charsByHour)
  const topic = d.topics[0]
  const line = (indent: number, html: string): string => `<li style="--indent:${indent}" data-a="typeseq">${html}</li>`
  const link = (text: string): string => `<span class="n-link">${esc(text)}</span>`
  return {
    id: "summary",
    theme: "blue",
    html: `
      <article class="card summary peer-caret" data-a="rise" style="--peer-name:${esc(cssString(d.user.name))}">
        <h3 class="card-title" data-a="typeseq">${esc(d.user.displayName)} の ${d.year}年</h3>
        <ul class="summary-lines">
          ${line(0, `${userIcon(d, "s")} ${link(`${num(d.totals.chars)}文字`)}を書いた`)}
          ${line(1, `${num(d.totals.pages)}ページ、${num(d.totals.projects)}プロジェクト`)}
          ${line(1, `書いた日は ${num(d.totals.activeDays)}日${d.longestStreak && d.longestStreak.days > 1 ? `、<span class="nobr">最長 ${num(d.longestStreak.days)}日連続</span>` : ""}`)}
          ${month >= 0 ? line(0, `一番書いたのは ${link(`${month + 1}月`)}、<span class="nobr">時間なら ${link(`${hour}時台`)}</span>`) : ""}
          ${topic ? line(0, `よく書いたのは ${link(topic.kind === "hashtag" ? `#${topic.name}` : topic.name)}`) : ""}
          ${d.mostLinked[0] ? line(0, `つながりの中心は ${link(d.mostLinked[0].item.title)}`) : ""}
          ${d.discussions.count > 0 ? line(0, `${num(d.discussions.count)}ページの議論に加わった`) : ""}
          ${d.userScripts.made.length > 0 ? line(0, `${num(d.userScripts.made.length)}個のスクリプトを書いた`) : ""}
        </ul>
      </article>`,
  }
}

// 保存する画像と同じ中身 (cardContent の既定、数字だけ) を、画面いっぱいの青の上に HTML で並べる。
// 画像そのもの (canvas) は、右下の選ぶところを開いたときに見本として出す。描くのは share.ts。
// 選ぶところは、まとめの画面と同じ Cosense のページの形 (題と点の付いた行) にする。
// details にするのは、たたむと後ろの画面を隠さずに全部見られるため。
const share = (d: WrappedData): Slide => {
  const content = cardContent(d, DEFAULT_CARD_OPTIONS)
  // 名前と、話題・ページ・プロジェクトの名前は、選ぶところで入れたときだけ見せる (share.ts が hidden を外す)。
  const full = cardContent(d, { ...DEFAULT_CARD_OPTIONS, includeName: true, includeTitles: true })
  const person = full.person === null ? "" : `<p class="share-person" data-shows="name" hidden>${userIcon(d, "m")}<b>${esc(full.person.displayName)}</b></p>`
  const titles =
    full.titles.length === 0
      ? ""
      : `<dl class="share-titles" data-shows="titles" hidden>${full.titles
          .map((title) => `<div><dt>${esc(title.label)}</dt><dd>[${esc(title.value)}]</dd></div>`)
          .join("")}</dl>`
  const stats = content.stats
    .map(
      (stat, index) =>
        `<li class="share-stat" data-a="pop" style="--i:${index}"><small>${esc(stat.label)}</small><b>${esc(stat.value)}<span>${esc(stat.unit)}</span></b></li>`,
    )
    .join("")
  return {
    id: "share",
    theme: "blue",
    html: `
    <div class="share-shapes" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
    <div class="share">
      <div class="share-board">
        <p class="share-brand" data-a="rise">cosense-wrapped</p>
        <p class="share-tag" data-a="rise">${esc(content.hashtag)}</p>
        <div class="share-left">
          <div class="share-hero">
            <h2 class="share-year" aria-label="${d.year}"><span class="share-br" aria-hidden="true">[</span><span class="share-text" aria-hidden="true"><span class="share-sel"></span>${d.year}</span><span class="share-br" aria-hidden="true">]</span><span class="share-caret" aria-hidden="true"></span></h2>
            <p class="share-caption" data-a="rise">${esc(CARD_CAPTION)}</p>
            ${person}
          </div>
          ${titles}
        </div>
        <ul class="share-stats">${stats}</ul>
      </div>
      <details class="card share-panel" data-share data-a="rise">
        <summary class="card-title">${d.year}年を、1枚に</summary>
        <figure class="share-preview">
          <canvas data-card width="1200" height="675" role="img" aria-label="保存する画像の見本"></canvas>
        </figure>
        <ul class="share-lines">
          <li id="share-size">大きさ <small>この画面の形に合わせて選んでいます</small></li>
          <li class="share-group" role="radiogroup" aria-labelledby="share-size">
            <label class="choice"><input type="radio" name="card-format" value="landscape" checked> 横 1200×675 <small>X 向け</small></label>
            <label class="choice"><input type="radio" name="card-format" value="portrait"> 縦 1080×1920 <small>ストーリー向け</small></label>
          </li>
          <li id="share-include">画像に入れるもの</li>
          <li class="share-group" role="group" aria-labelledby="share-include">
            <label class="choice"><input type="checkbox" data-include="name"> 名前とアイコン</label>
            <label class="choice"><input type="checkbox" data-include="titles"> 話題・ページ・プロジェクトの名前</label>
            <p class="share-hint">※最初は数字だけを入れています。非公開のプロジェクトの名前が写らないようにするためです。</p>
          </li>
        </ul>
        <div class="share-actions">
          <a class="button button-primary" data-save download>画像で保存</a>
          <a class="button" data-post target="_blank" rel="noopener noreferrer">X に投稿</a>
          <button class="button" type="button" data-native-share hidden>画像つきで共有</button>
        </div>
        <p class="share-hint">※X の投稿画面には画像を自動で添付できません。保存した画像を添えて投稿してください。</p>
        <p class="outro"><a href="./about/">計算方法</a><a href="#intro" data-restart>もう一度見る</a></p>
      </details>
    </div>`,
  }
}

export const buildSlides = (d: WrappedData): Slide[] =>
  [
    intro(d),
    characters(d),
    pages(d),
    calendar(d),
    rhythm(d),
    hours(d),
    topics(d),
    linked(d),
    viewed(d),
    discussions(d),
    scripts(d),
    projects(d),
    notation(d),
    lines(d),
    people(d),
    summary(d),
    share(d),
  ].filter((slide): slide is Slide => slide !== null)

export const emptySlides = (d: WrappedData): Slide[] => [
  intro(d),
  {
    id: "empty",
    theme: "paper",
    html: `<h2 class="headline">${d.year}年に書いた行は見つからなかった</h2>
      <p class="lede">別の年を渡すか、<code>--projects</code> を外してもう一度動かしてみてください。</p>`,
  },
]
