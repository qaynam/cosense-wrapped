import type { WrappedData } from "../../../src/model/wrapped"

// 計算方法のページ (about/) から見た、書き出したフォルダの data.json。
const DATA_URL = "../data.json"

const showListCapped = async (note: HTMLElement): Promise<void> => {
  const data = await fetch(DATA_URL, { cache: "no-store", credentials: "same-origin" })
    .then((response) => (response.ok ? (response.json() as Promise<WrappedData>) : null))
    .catch(() => null)
  const capped = data?.listCapped ?? null
  if (capped === null || capped.projects.length === 0) return
  note.textContent = `${capped.projects.join("、")} は大きいので、ページ一覧を更新が新しい ${capped.pages.toLocaleString("ja-JP")}ページまでで止めました（それより前に更新されたページは数えていません）。`
  note.hidden = false
}

const note = document.querySelector<HTMLElement>("[data-list-capped]")
if (note !== null) void showListCapped(note)
