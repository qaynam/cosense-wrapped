import type { PageDetail } from "@cosense-toolbox/api/effect"

import type { SourcePage } from "../model/source.js"
import { type ListedPage, PAGE_LIST_LIMIT, type PageListChunk } from "./page-list.js"

export const isCandidate =
  (meId: string, cutoff: number) =>
  (page: ListedPage): boolean =>
    page.updated >= cutoff && (page.creatorId === meId || page.editorIds.includes(meId))

export const mergeById = (known: readonly ListedPage[], found: readonly ListedPage[]): ListedPage[] => [
  ...new Map([...known, ...found].map((page) => [page.id, page])).values(),
]

// ピン留めしたページは、更新の古さと関係なく一覧の先頭に来る。終わりを決めるのに使うと、
// 古いピン留めのページを見ただけで読むのをやめてしまう。
export const isScanComplete = (chunk: PageListChunk, nextSkip: number, cutoff: number): boolean => {
  const oldestUnpinned = chunk.pages.filter((page) => page.pin === 0).at(-1)
  return (
    chunk.pages.length < PAGE_LIST_LIMIT ||
    nextSkip >= chunk.count ||
    (oldestUnpinned !== undefined && oldestUnpinned.updated < cutoff)
  )
}

export const toSourcePage = (project: string, detail: PageDetail, listed: ListedPage): SourcePage => ({
  project,
  id: detail.id,
  title: detail.title,
  created: detail.created,
  updated: detail.updated,
  views: detail.views,
  linkedFromCount: detail.linked,
  creatorId: detail.user?.id ?? listed.creatorId,
  lines: detail.lines.map((line) => ({ id: line.id, text: line.text, updated: line.updated, userId: line.userId })),
})
