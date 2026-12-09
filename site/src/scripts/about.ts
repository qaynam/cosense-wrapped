import type { WrappedData } from "../../../src/model/wrapped"

// 計算方法のページ (about/) から見た、書き出したフォルダの data.json。
const DATA_URL = "../data.json"

const pages = (value: number): string => `${value.toLocaleString("ja-JP")}ページ`

const showListSkipped = async (note: HTMLElement): Promise<void> => {
  const data = await fetch(DATA_URL, { cache: "no-store", credentials: "same-origin" })
    .then((response) => (response.ok ? (response.json() as Promise<WrappedData>) : null))
    .catch(() => null)
  const skipped = data?.listSkipped ?? null
  if (skipped === null || skipped.projects.length === 0) return
  const names = skipped.projects.map(({ name, yearPages }) => `${name}（${pages(yearPages)}）`).join("、")
  note.textContent = `${names}は、振り返る年から今日までに更新されたページが ${pages(skipped.limit)}より多かったので、読んでいません（--list-pages で増やせます）。`
  note.hidden = false
}

const note = document.querySelector<HTMLElement>("[data-list-skipped]")
if (note !== null) void showListSkipped(note)
