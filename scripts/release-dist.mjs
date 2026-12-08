// 配布用のブランチ dist に、ビルドしたものを 1 コミットとして積む。
// `npx github:qaynam/cosense-wrapped#dist` で入れる人のマシンでは、開発用の依存 (Astro など 400 余り) を入れて
// ビルドせずに済み、実行に要る依存だけを npm-shrinkwrap.json で固めた版で入れる。
//
// 使い方: node scripts/release-dist.mjs [--push] [--replace]
//   作業コピーに commit していない変更があれば止める。dist の中身が、どのコミットから作ったものか分からなくなるため。
//   --push を付けると、origin の dist へ送る。付けなければ、手元の dist ブランチを進めるだけ。
//   --replace を付けると、前の dist を親にせず、このコミットだけの dist に置き換える (送るときは force push)。
//   前の dist に、出してはいけないものが入っていたときに使う。
import { execFileSync } from "node:child_process"
import { cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join, relative } from "node:path"

const BRANCH = "dist"
// 依存を引く先。作る人の npm の設定 (社内の proxy など) が npm-shrinkwrap.json の resolved に残らないように、
// 公開の registry に決めておく。
const REGISTRY = "https://registry.npmjs.org/"
const replace = process.argv.includes("--replace")
// dist のブランチに写すもの。package.json は下で作り直す。
const COPIED = ["dist", "README.md", "LICENSE"]

// stdio を inherit にした呼び出しは出力を返さない (null) ので、空の文字列として扱う。
const run = (command, args, options = {}) =>
  (execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...options }) ?? "").trim()
const git = (args, options) => run("git", args, options)
const hasRef = (ref) => {
  try {
    git(["rev-parse", "--verify", "--quiet", ref])
    return true
  } catch {
    return false
  }
}

if (git(["status", "--porcelain", "--untracked-files=no"]) !== "") {
  console.error("commit していない変更があります。commit してから作ってください。")
  process.exit(1)
}
const source = git(["rev-parse", "HEAD"])

run("pnpm", ["run", "build"], { stdio: "inherit" })

const stage = mkdtempSync(join(tmpdir(), "cosense-wrapped-dist-"))
for (const path of COPIED) cpSync(path, join(stage, path), { recursive: true })

// scripts と devDependencies を落とす。npm は git から入れるとき、prepare・prepack・build などの
// script があると、開発用の依存を入れてから script を走らせる。
const manifest = JSON.parse(readFileSync("package.json", "utf8"))
const released = {
  name: manifest.name,
  version: manifest.version,
  description: manifest.description,
  license: manifest.license,
  type: manifest.type,
  private: manifest.private,
  bin: manifest.bin,
  files: manifest.files,
  engines: manifest.engines,
  dependencies: manifest.dependencies,
}
writeFileSync(join(stage, "package.json"), `${JSON.stringify(released, null, 2)}\n`)

// npm-shrinkwrap.json は、入れる側の npm も読む (package-lock.json は読まない)。依存の依存まで版を固めるために置く。
// 空の userconfig を渡すのは、~/.npmrc のスコープごとの registry や token を使わないため。
const emptyConfig = join(tmpdir(), `${basename(stage)}.npmrc`)
writeFileSync(emptyConfig, "")
run(
  "npm",
  [
    "install",
    "--package-lock-only",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    `--registry=${REGISTRY}`,
    `--userconfig=${emptyConfig}`,
  ],
  { cwd: stage, stdio: "inherit" },
)
rmSync(emptyConfig, { force: true })
renameSync(join(stage, "package-lock.json"), join(stage, "npm-shrinkwrap.json"))
const shrinkwrap = JSON.parse(readFileSync(join(stage, "npm-shrinkwrap.json"), "utf8"))
const elsewhere = Object.entries(shrinkwrap.packages ?? {}).filter(
  ([, entry]) => entry.resolved !== undefined && !entry.resolved.startsWith(REGISTRY),
)
if (elsewhere.length > 0) {
  console.error(`npm-shrinkwrap.json に ${REGISTRY} でない取得先が ${elsewhere.length} 個ある。npm の設定を見直してください。`)
  process.exit(1)
}

// commit 前の確認 (.githooks) はこの commit では走らないので、ここで同じ確認をする。
const textFiles = readdirSync(stage, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && !entry.name.endsWith(".woff2"))
  .map((entry) => join(entry.parentPath, entry.name))
for (const file of textFiles) {
  try {
    run(process.execPath, ["scripts/check-forbidden.mjs", "--text", file], { stdio: "inherit" })
  } catch {
    console.error(`確認に通らなかった: ${relative(stage, file)}`)
    process.exit(1)
  }
}

// 作業コピーと index に触れずに commit を作るため、別の index と work tree で git を動かす。
const gitDir = git(["rev-parse", "--absolute-git-dir"])
const index = join(tmpdir(), `${basename(stage)}.index`)
const env = { ...process.env, GIT_INDEX_FILE: index }
git(["--git-dir", gitDir, "--work-tree", stage, "add", "--all", "--force", "."], { cwd: stage, env })
const tree = git(["--git-dir", gitDir, "write-tree"], { cwd: stage, env })
rmSync(index, { force: true })

const pushed = hasRef(`refs/remotes/origin/${BRANCH}`) ? git(["rev-parse", `refs/remotes/origin/${BRANCH}`]) : null
const parent = replace ? undefined : [`refs/heads/${BRANCH}`, `refs/remotes/origin/${BRANCH}`].find(hasRef)
if (parent !== undefined && git(["rev-parse", `${parent}^{tree}`]) === tree) {
  console.log(`${BRANCH} は ${source.slice(0, 7)} と同じ中身なので、コミットを作らなかった。`)
} else {
  const message = `Build ${source.slice(0, 7)} so npx installs it without building\n\nSource: ${source}`
  const commit = git(["commit-tree", tree, ...(parent === undefined ? [] : ["-p", parent]), "-m", message])
  git(["update-ref", `refs/heads/${BRANCH}`, commit])
  console.log(`${BRANCH} を ${commit.slice(0, 7)} に進めた (${source.slice(0, 7)} から作った)。`)
}
rmSync(stage, { recursive: true, force: true })

if (process.argv.includes("--push")) {
  // 置き換えるときも、最後に見た origin の dist からほかの人が進めていたら、上書きせずに止める。
  const force = replace && pushed !== null ? [`--force-with-lease=refs/heads/${BRANCH}:${pushed}`] : []
  git(["push", ...force, "origin", `refs/heads/${BRANCH}:refs/heads/${BRANCH}`], { stdio: "inherit" })
} else {
  console.log(`送るには: git push ${replace ? "--force-with-lease " : ""}origin ${BRANCH}`)
}
