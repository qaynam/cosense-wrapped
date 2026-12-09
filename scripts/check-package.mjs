// npm に出す中身を、出す前に調べる。prepack (npm pack と npm publish) から、ビルドのあとに走る。
// 調べるのは、package.json の files (dist/) と、npm がいつも入れる package.json・README.md・LICENSE。
// 一覧を npm pack --dry-run から取らないのは、prepack の中から npm をもう一度動かすことになるため。
// dist/ の下をすべて見れば、npm が入れるもの (.DS_Store などを除いたもの) より広く見ることになる。
//   - dist/ には、ビルドが書く形のファイルだけがあること。tsdown は dist/ を消さずに書くので、
//     前に書き出したページや集めたもの (data.json)、ソースマップが残っていれば、そのまま出てしまう。
//   - 手元のパス (/Users/… など) と、ソースマップへの参照が無いこと
//   - 禁止語とトークンの形 (scripts/check-forbidden.mjs)。npm publish のときは、禁止語の一覧が空なら止める
// 使い方: node scripts/check-package.mjs  (パッケージのフォルダで動かす)
import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"

const ALWAYS_PACKED = ["package.json", "README.md", "LICENSE"]
const PACKED_DIR = "dist"
const ALLOWED = [/^dist\/cli\.mjs$/, /^dist\/site\/(?:[\w.-]+\/)*[\w.-]+\.(?:html|js|css|woff2|txt)$/]
// 拡張子では見分けられない、集めたものの名前 (src/cli/site.ts の DATA_FILE と OUT_MARKER、前の data.js)。
const REFUSED = [/(?:^|\/)data\.json$/, /(?:^|\/)data\.js$/, /(?:^|\/)\.cosense-wrapped$/]
// Windows のパスは、JSON や JS の文字列の中では \ が 2 つになる。
const LOCAL_PATH = /(?:\/Users\/|\/home\/|[A-Za-z]:\\{1,2}Users\\{1,2})[\w.-]+/
// 埋め込みのソースマップは base64 なので、手元のパスの確かめをすり抜ける。参照ごと断る。
const SOURCE_MAP = /sourceMappingURL=/

const toPosix = (path) => path.split(sep).join("/")

const packedDir = readdirSync(PACKED_DIR, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => toPosix(relative(".", join(entry.parentPath, entry.name))))
  .sort()
const files = [...ALWAYS_PACKED, ...packedDir]

const problems = []
for (const file of packedDir) {
  if (REFUSED.some((pattern) => pattern.test(file)) || !ALLOWED.some((pattern) => pattern.test(file))) {
    problems.push(`${file}: ビルドが書くファイルではない。消してから、もう一度動かす`)
  }
}

const textFiles = files.filter((file) => !file.endsWith(".woff2"))
for (const file of textFiles) {
  const lines = readFileSync(file, "utf8").split("\n")
  for (const [index, line] of lines.entries()) {
    if (LOCAL_PATH.test(line)) problems.push(`${file}:${index + 1}: 手元のパスがある`)
    if (SOURCE_MAP.test(line)) problems.push(`${file}:${index + 1}: ソースマップへの参照がある`)
  }
}

const checkForbidden = fileURLToPath(new URL("./check-forbidden.mjs", import.meta.url))
const publishing = process.env.npm_command === "publish"
try {
  execFileSync(
    process.execPath,
    [checkForbidden, ...(publishing ? ["--require-words"] : []), "--text", ...textFiles],
    { stdio: ["ignore", "inherit", "inherit"] },
  )
} catch {
  problems.push("禁止語かトークンの形に当たった (上の行を見る)")
}

if (problems.length > 0) {
  for (const problem of problems) process.stderr.write(`${problem}\n`)
  process.stderr.write(`npm に出す中身に、出してはいけないものがある (${problems.length} か所)。\n`)
  process.exit(1)
}
process.stdout.write(`npm に出す ${files.length} 個のファイルを確かめた。\n`)
