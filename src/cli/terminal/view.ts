import type { WrappedData } from "../../model/wrapped.js"
import type { CollectEvent, ExtraStep } from "../../collect/progress.js"
import { padEnd, truncate, widthOf, wrapToWidth } from "./columns.js"
import { NARROW_COLUMNS, type Paint, type TerminalTraits } from "./style.js"

interface ProjectRow {
  readonly name: string
  readonly phase: "listing" | "counting" | "reading"
  readonly listed: number
  readonly total: number
  readonly read: number
  readonly toRead: number
}

export interface ViewState {
  readonly displayName: string | null
  readonly projectCount: number
  readonly active: ReadonlyMap<number, ProjectRow>
  readonly finishedProjects: number
  readonly skippedProjects: number
  // 一覧を読まずに飛ばしたプロジェクトの数と、そのときの上限のページ数。
  readonly oversizedProjects: number
  readonly listLimit: number
  readonly pages: number
  readonly skippedPages: number
  readonly step: { readonly name: ExtraStep; readonly done: number; readonly total: number } | null
}

export const initialView: ViewState = {
  displayName: null,
  projectCount: 0,
  active: new Map(),
  finishedProjects: 0,
  skippedProjects: 0,
  oversizedProjects: 0,
  listLimit: 0,
  pages: 0,
  skippedPages: 0,
  step: null,
}

const withRow = (state: ViewState, index: number, change: (row: ProjectRow) => ProjectRow): ViewState => {
  const row = state.active.get(index)
  return row === undefined ? state : { ...state, active: new Map(state.active).set(index, change(row)) }
}

const withoutRow = (state: ViewState, index: number): ReadonlyMap<number, ProjectRow> => {
  const rest = new Map(state.active)
  rest.delete(index)
  return rest
}

export const reduce = (state: ViewState, event: CollectEvent): ViewState => {
  switch (event._tag) {
    case "Greeted":
      return { ...state, displayName: event.displayName, projectCount: event.projects }
    case "ProjectStarted":
      return {
        ...state,
        active: new Map(state.active).set(event.index, {
          name: event.name,
          phase: "listing",
          listed: 0,
          total: 0,
          read: 0,
          toRead: 0,
        }),
      }
    case "ListRead":
      return withRow(state, event.index, (row) => ({ ...row, listed: event.listed, total: event.total }))
    case "ListCounting":
      return withRow(state, event.index, (row) => ({ ...row, phase: "counting" }))
    case "ListSkipped":
      return { ...state, oversizedProjects: state.oversizedProjects + 1, listLimit: event.limit }
    case "PagesRead":
      return withRow(state, event.index, (row) => ({ ...row, phase: "reading", read: event.done, toRead: event.total }))
    case "ProjectFinished":
      return {
        ...state,
        active: withoutRow(state, event.index),
        finishedProjects: state.finishedProjects + 1,
        pages: state.pages + event.pages,
      }
    case "ProjectSkipped":
      return {
        ...state,
        active: withoutRow(state, event.index),
        finishedProjects: state.finishedProjects + 1,
        skippedProjects: state.skippedProjects + 1,
      }
    case "PageSkipped":
      return { ...state, skippedPages: state.skippedPages + 1 }
    case "StepStarted":
      return { ...state, step: { name: event.step, done: 0, total: event.total } }
    case "StepAdvanced":
      return state.step?.name === event.step ? { ...state, step: { ...state.step, done: event.done } } : state
    case "StepFinished":
      return { ...state, step: null }
    case "BackedOff":
      return state
  }
}

const count = (value: number): string => value.toLocaleString("ja-JP")

// よくある回転する線にしないのは、Cosense のリンクの括弧で、何のツールの表示か分かるようにするため。
const SPINNER = ["[•  ]", "[ • ]", "[  •]", "[ • ]"]

export const spinnerFrame = (frame: number): string => SPINNER[frame % SPINNER.length]!

const STEP_LABELS: Record<ExtraStep, { readonly doing: string; readonly done: string }> = {
  links: { doing: "今年のリンクを数えています", done: "今年のリンクを数えました" },
  userPages: { doing: "ユーザーページのスクリプトを見ています", done: "ユーザーページのスクリプトを見ました" },
  names: { doing: "一緒に書いた人の名前を調べています", done: "一緒に書いた人の名前を調べました" },
  photo: { doing: "プロフィール画像とアイコンを取得しています", done: "プロフィール画像とアイコンを取得しました" },
}

const bar = (done: number, total: number, width: number, paint: Paint): string => {
  const filled = total === 0 ? 0 : Math.round((done / total) * width)
  return paint.link("▰".repeat(filled)) + paint.dim("▱".repeat(width - filled))
}

const indent = "  "

// プロジェクト名は、描き直す行 (ここ) にだけ出す。残る行やログに出さないのは、非公開のプロジェクトの名前が
// 端末の記録や CI のログに残らないようにするため。
export const liveLines = (state: ViewState, frame: number, paint: Paint, traits: TerminalTraits): string[] => {
  const spinner = paint.link(spinnerFrame(frame))
  const fit = (line: string) => truncate(line, traits.columns - 1)
  if (state.step !== null) {
    const { name, done, total } = state.step
    return [fit(`${indent}${spinner} ${STEP_LABELS[name].doing}  ${paint.dim(`${count(done)}/${count(total)}`)}`)]
  }
  if (state.projectCount === 0 || state.finishedProjects >= state.projectCount) return []
  const head = `${indent}${spinner} 一覧と本文を読んでいます  ${bar(state.finishedProjects, state.projectCount, 10, paint)}  ${paint.dim(`${state.finishedProjects}/${state.projectCount}`)}`
  if (traits.columns < NARROW_COLUMNS) return [fit(head)]
  const nameWidth = Math.min(22, Math.max(...[...state.active.values()].map((row) => widthOf(row.name)), 8))
  const rows = [...state.active.values()].slice(0, 4).map((row) => {
    const name = truncate(row.name, nameWidth + 1)
    const detail =
      row.phase === "listing"
        ? `一覧 ${count(row.listed)} / ${row.total === 0 ? "…" : count(row.total)}`
        : row.phase === "counting"
          ? `一覧 ${count(row.total)}ページのうち、読む分を数えています`
          : `本文 ${count(row.read)} / ${count(row.toRead)}`
    return fit(`${indent}      ${paint.dim(padEnd(name, nameWidth))}  ${detail}`)
  })
  return [fit(head), ...rows]
}

// 続きの行を印の幅だけ下げるのは、印 (✓ や !) の列をそろえて、どこからが続きか分かるようにするため。
const withLead = (lead: string, text: string, traits: TerminalTraits): string[] =>
  traits.canRedraw
    ? wrapToWidth(text, traits.columns - widthOf(lead)).map((line, index) => (index === 0 ? lead : " ".repeat(widthOf(lead))) + line)
    : [lead + text]

export const announce = (before: ViewState, event: CollectEvent, after: ViewState, paint: Paint, traits: TerminalTraits): string[] => {
  const indent = traits.canRedraw ? "  " : ""
  const check = `${indent}${paint.done("✓")} `
  switch (event._tag) {
    case "Greeted":
      return traits.canRedraw
        ? [
            `${indent}${paint.link("│")} こんにちは、${paint.bold(event.displayName)} さん`,
            ...wrapToWidth(`${count(event.projects)}個のプロジェクトから、今年あなたが書いた行を集めます`, traits.columns - 4).map(
              (line) => `${indent}${paint.link("│")} ${line}`,
            ),
            "",
          ]
        : [`プロジェクト ${count(event.projects)}個を読みます`]
    case "ProjectFinished":
    case "ProjectSkipped": {
      const lines =
        event._tag === "ProjectSkipped"
          ? withLead(`${indent}${paint.warn("!")} `, `読めないプロジェクトがあったので飛ばしました（${event.reason}）`, traits)
          : []
      const progress = traits.canRedraw ? [] : [`[${after.finishedProjects}/${after.projectCount}] ${count(after.pages)}ページ`]
      const allDone = after.finishedProjects === after.projectCount && before.finishedProjects < after.projectCount
      const finished = allDone
        ? withLead(
            check,
            `${count(after.projectCount - after.skippedProjects - after.oversizedProjects)}個のプロジェクトから、${count(after.pages)}ページを読みました`,
            traits,
          )
        : []
      // どのプロジェクトかは書かない。残る行には名前を出さない (liveLines の注釈)。名前は計算方法のページにだけ出す。
      const oversized =
        allDone && after.oversizedProjects > 0
          ? withLead(
              `${indent}${paint.warn("!")} `,
              `振り返る年から今日までに ${count(after.listLimit)}ページより多く更新されたプロジェクトが ${count(after.oversizedProjects)}個あったので、読みませんでした（--list-pages で増やせます）`,
              traits,
            )
          : []
      return [...lines, ...progress, ...finished, ...oversized]
    }
    case "StepFinished":
      return withLead(check, STEP_LABELS[event.step].done, traits)
    case "BackedOff": {
      const seconds = Math.ceil(event.waitMs / 1000)
      const reason = event.status === 0 ? "接続できなかった" : event.status === 429 ? "混んでいる" : `HTTP ${event.status}`
      const narrowed = event.narrowedTo === null ? "" : `。同時に読むのを ${event.narrowedTo}本に減らします`
      return withLead(`${indent}${paint.warn("…")} `, `Cosense が${reason}ので、${seconds}秒待ちます${narrowed}`, traits)
    }
    default:
      return []
  }
}

export const introLines = (year: number, demo: boolean, paint: Paint, traits: TerminalTraits): string[] =>
  traits.canRedraw
    ? [
        "",
        `${indent}${paint.bold("cosense-wrapped")}  ${paint.link("[")}${paint.year(String(year))}${paint.link("]")}`,
        ...(demo
          ? wrapToWidth("作り物のデータで動かします。Cosense には接続しません", traits.columns - indent.length).map(
              (line) => `${indent}${paint.dim(line)}`,
            )
          : []),
        "",
      ]
    : [`cosense-wrapped: ${year}年${demo ? "（作り物のデータ）" : ""}`]

const boxed = (title: string, body: readonly string[], paint: Paint): string[] => {
  const inner = Math.max(widthOf(title) + 4, ...body.map(widthOf)) + 2
  const top = `${indent}${paint.link("┌")} ${title} ${paint.link("─".repeat(Math.max(0, inner - widthOf(title) - 2)))}${paint.link("┐")}`
  const rows = body.map((line) => `${indent}${paint.link("│")} ${padEnd(line, inner - 2)} ${paint.link("│")}`)
  return [top, ...rows, `${indent}${paint.link("└")}${paint.link("─".repeat(inner))}${paint.link("┘")}`]
}

export const summaryLines = (data: WrappedData, state: ViewState, paint: Paint, traits: TerminalTraits): string[] => {
  const { totals } = data
  const indent = traits.canRedraw ? "  " : ""
  const streak = data.longestStreak !== null && data.longestStreak.days > 1 ? ` · 最長 ${count(data.longestStreak.days)}日連続` : ""
  const skipped = state.skippedPages > 0 ? [`${indent}${paint.warn("!")} 読めずに飛ばしたページ: ${count(state.skippedPages)}`] : []
  if (!traits.canRedraw) {
    return [
      ...skipped,
      `${data.year}年: ${count(totals.chars)}文字 / ${count(totals.pages)}ページ / ${count(totals.activeDays)}日${streak}`,
    ]
  }
  if (traits.columns < NARROW_COLUMNS) {
    return [
      ...skipped,
      "",
      `${indent}${paint.year(String(data.year))}  ${paint.link("[")}${paint.bold(count(totals.chars))}${paint.link("]")}文字を書いた`,
      `${indent}${count(totals.activeDays)}日 · ${count(totals.pages)}ページ`,
      ...(streak === "" ? [] : [`${indent}最長 ${count(data.longestStreak!.days)}日連続`]),
    ]
  }
  return [
    ...skipped,
    "",
    ...boxed(
      paint.year(String(data.year)),
      [
        `${paint.link("[")}${paint.bold(count(totals.chars))}${paint.link("]")}文字を書いた`,
        `${count(totals.activeDays)}日 · ${count(totals.pages)}ページ${streak}`,
      ],
      paint,
    ),
  ]
}

export const servingLines = (url: string, paint: Paint, traits: TerminalTraits): string[] =>
  traits.canRedraw
    ? ["", `${indent}${paint.link("→")} ${paint.bold(url)}`, `${indent}  ${paint.dim("止めるには Ctrl+C。30分使わなければ止まります")}`, ""]
    : [`${url} で開けます（止めるには Ctrl+C。30分使わなければ止まります）`]

// 入りきらないときに場所を次の行へ送るのは、パスの途中で折り返すと、コピーしにくくなるため。
const pathLines = (label: string, path: string, traits: TerminalTraits, style: (text: string) => string): string[] => {
  if (!traits.canRedraw) return [`${label}: ${path}`]
  const line = `${label}: ${path}`
  return widthOf(line) + indent.length <= traits.columns
    ? [`${indent}${style(line)}`]
    : [`${indent}${style(`${label}:`)}`, `${indent}${style(path)}`]
}

export const writtenLines = (dir: string, paint: Paint, traits: TerminalTraits): string[] =>
  pathLines("出力先", dir, traits, paint.dim)

export const savedLines = (file: string, paint: Paint, traits: TerminalTraits): string[] => [
  ...pathLines("保存", file, traits, paint.bold),
  ...(traits.canRedraw ? [`${indent}${paint.dim("ブラウザで開けば、あとからネット無しで見られます")}`] : []),
]
