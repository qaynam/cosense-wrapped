// ビルドしたページの中の `/_astro/…` を、そのファイルからの相対パスに書き換える Astro の integration。
// CLI のサーバーは、起動ごとに変わるトークンの下 (`/<token>/`) でページを配る。`/` から始まるパスのままだと、
// トークンの無い URL を読みにいって見つからない。
import { readdir, readFile, writeFile } from "node:fs/promises"
import { join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"

const ASSET_REFERENCE = /(["'(=]\s*)\/_astro\//g
// `/` から始まるほかのパス (`//` で始まる外の URL は除く) が残っていないかを見る。
const ROOT_PATH = /(?:href|src)=["']\/(?!\/)/

export const relativizeAssets = (text, depth) => {
  const up = depth === 0 ? "./" : "../".repeat(depth)
  return text.replace(ASSET_REFERENCE, `$1${up}_astro/`)
}

export const hasRootPath = (html) => ROOT_PATH.test(html)

const filesIn = async (dir) => {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true })
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
}

export const relativeAssets = () => ({
  name: "cosense-wrapped:relative-assets",
  hooks: {
    "astro:build:done": async ({ dir }) => {
      const root = fileURLToPath(dir)
      for (const file of await filesIn(root)) {
        if (!file.endsWith(".html") && !file.endsWith(".css")) continue
        const depth = relative(root, file).split(sep).length - 1
        const text = await readFile(file, "utf8")
        const rewritten = relativizeAssets(text, depth)
        // 書き換えられないパスが残ったら、ビルドを止める。残したまま配ると、そのページだけ見た目が崩れる。
        if (file.endsWith(".html") && hasRootPath(rewritten)) {
          throw new Error(`/ から始まるパスが残っている: ${relative(root, file)}`)
        }
        if (rewritten !== text) await writeFile(file, rewritten)
      }
    },
  },
})
