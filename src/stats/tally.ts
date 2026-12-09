// reduce でコピーを作り直さずに Map や配列へ足し込むのは、数万行で O(n²) になるため。
// 足し込む先は関数の中で作るだけなので、呼ぶ側の値は変わらない。

export const sum = (values: Iterable<number>): number => {
  let total = 0
  for (const value of values) total += value
  return total
}

export const histogram = <T>(
  items: readonly T[],
  size: number,
  bucketOf: (item: T) => number,
  weightOf: (item: T) => number = () => 1,
): number[] => {
  const counts = Array<number>(size).fill(0)
  for (const item of items) {
    const bucket = bucketOf(item)
    if (bucket >= 0 && bucket < size) counts[bucket]! += weightOf(item)
  }
  return counts
}

export const tally = <T, K>(
  items: Iterable<T>,
  keyOf: (item: T) => K,
  weightOf: (item: T) => number = () => 1,
): ReadonlyMap<K, number> => {
  const counts = new Map<K, number>()
  for (const item of items) {
    const key = keyOf(item)
    counts.set(key, (counts.get(key) ?? 0) + weightOf(item))
  }
  return counts
}

export const topEntries = <K>(counts: ReadonlyMap<K, number>, n: number): (readonly [K, number])[] =>
  [...counts].toSorted((a, b) => b[1] - a[1]).slice(0, n)

export const maxBy = <T>(items: readonly T[], score: (item: T) => number): T | null =>
  items.reduce<T | null>((best, item) => (best === null || score(item) > score(best) ? item : best), null)

export const minBy = <T>(items: readonly T[], score: (item: T) => number): T | null =>
  maxBy(items, (item) => -score(item))

export const argmax = (values: readonly number[]): number =>
  values.reduce((best, value, index) => (value > (best < 0 ? 0 : values[best]!) ? index : best), -1)

export const uniqueBy = <T, K>(items: readonly T[], keyOf: (item: T) => K): T[] => {
  const seen = new Set<K>()
  return items.filter((item) => {
    const key = keyOf(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export const longestRun = (values: readonly number[]): { readonly start: number; readonly length: number } | null => {
  let best: { start: number; length: number } | null = null
  let runStart = -1
  for (const [index, value] of values.entries()) {
    if (value <= 0) {
      runStart = -1
      continue
    }
    if (runStart < 0) runStart = index
    const length = index - runStart + 1
    if (best === null || length > best.length) best = { start: runStart, length }
  }
  return best
}
