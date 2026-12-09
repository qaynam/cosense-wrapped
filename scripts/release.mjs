// npm に新しい版を出すまでを、手元で一度に行う。
//
// 使い方: pnpm release <patch|minor|major|x.y.z> [--dry-run]
//   patch・minor・major は、今の版のその位を 1 つ上げる。x.y.z は、その版にする (今の版より大きいこと)。
//   --dry-run  npm publish を --dry-run で走らせ、push とリリースの作成はしない。最後に版上げを元に戻す。
//              npm にログインしていなくても、npm login は走らせない。
//   --help     この使い方を出す。
//
// 順に次をする。
//   1. 前提を確かめる。main にいて、作業ツリーがきれい (追跡していないファイルも無い)。git pull --ff-only で最新にし、
//      push していないコミットが無い。pnpm install --frozen-lockfile。npm にログインしている (していなければ npm login)。
//      gh にログインしている。だめなら何もせずに止まる。
//   2. 版を上げる前に、prepublishOnly と prepack (型・テスト・ビルド・出す中身の確かめ) を走らせる。
//   3. npm version で版を上げる。コミットとタグ vX.Y.Z を手元に作る。
//   4. npm publish。2 段階認証はブラウザで行う。失敗したら 3 のコミットとタグを消して止まるので、もう一度打てばやり直せる。
//   5. main とタグを push し、npm で新しい版が見えるのを待って (最大 10 分)、GitHub のリリースを作り、
//      空のフォルダで npx cosense-wrapped@X --help が動くかを確かめる。
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath } from "node:url"

const PACKAGE = "cosense-wrapped"
const BRANCH = "main"
const REMOTE = "origin"
// 使う人の npm の設定にある registry は使わない。社内の registry を指していることがあるため。
const REGISTRY = "https://registry.npmjs.org/"
const BUMPS = ["patch", "minor", "major"]
const VERSION = /^(\d+)\.(\d+)\.(\d+)$/
// 出した直後に 1 回見るだけで終わりにしない。npm は数分、中身の無い仮の版 (0.0.0-stage) しか返さないことがある。
const VISIBLE_TIMEOUT_MS = 10 * 60 * 1000
const VISIBLE_INTERVAL_MS = 10 * 1000

class Stop extends Error {}
const stop = (reason) => {
  throw new Stop(reason)
}

// 出力を受け取らずに、端末にそのままつなぐ。受け取ると、npm の 2 段階認証や npm login の問いかけが見えなくなる。
const run = (command, args, options = {}) => spawnSync(command, args, { stdio: "inherit", ...options })
const succeeded = (result) => result.status === 0
const read = (command, args) => {
  const result = spawnSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
  return result.status === 0 ? result.stdout.trim() : null
}
const hasTag = (tag) => read("git", ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`]) !== null
// --prefer-online を付けないと、npm が数分持つ手元の写しを見て、出したばかりの版を見落とす。
const npmVersionOf = (version) =>
  read("npm", ["view", `${PACKAGE}@${version}`, "version", `--registry=${REGISTRY}`, "--prefer-online"])

const parseVersion = (version) => VERSION.exec(version)?.slice(1).map(Number) ?? null
const isGreater = (a, b) => {
  const index = a.findIndex((part, i) => part !== b[i])
  return index !== -1 && a[index] > b[index]
}
const nextVersion = (current, bump) => {
  const parts = parseVersion(current)
  if (parts === null) stop(`今の版 ${current} が x.y.z の形でない。`)
  const [major, minor, patch] = parts
  if (bump === "major") return `${major + 1}.0.0`
  if (bump === "minor") return `${major}.${minor + 1}.0`
  if (bump === "patch") return `${major}.${minor}.${patch + 1}`
  if (!isGreater(parseVersion(bump), parts)) stop(`${bump} が今の版 ${current} より大きくない。`)
  return bump
}

const readManifest = () => {
  if (!existsSync("package.json")) stop(`${PACKAGE} のフォルダで動かす。`)
  return JSON.parse(readFileSync("package.json", "utf8"))
}

const step = (number, title) => console.log(`\n[${number}/5] ${title}`)

// 使い方の文を別に持たない。持つと、頭の注釈と食い違っていく。
const usage = () => {
  const lines = readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n")
  return lines
    .slice(0, lines.findIndex((line) => !line.startsWith("//")))
    .map((line) => line.replace(/^\/\/ ?/, ""))
    .join("\n")
}

const parseArgs = (args) => {
  const dryRun = args.includes("--dry-run")
  const rest = args.filter((arg) => arg !== "--dry-run")
  if (rest.length !== 1 || !(BUMPS.includes(rest[0]) || VERSION.test(rest[0]))) {
    stop("版の上げ方 (patch・minor・major・x.y.z) を 1 つ渡す。使い方は pnpm release --help で出る。")
  }
  return { bump: rest[0], dryRun }
}

const checkPrerequisites = ({ bump, dryRun }) => {
  step(1, "前提を確かめる")
  if (readManifest().name !== PACKAGE) stop(`${PACKAGE} のフォルダで動かす。`)
  const branch = read("git", ["branch", "--show-current"])
  if (branch !== BRANCH) stop(`${BRANCH} にいない (いまは ${branch || "ブランチの外"})。git switch ${BRANCH} してから動かす。`)
  if (read("git", ["status", "--porcelain"]) !== "") {
    stop("作業ツリーに、commit していない変更か、追跡していないファイルがある。片付けてから動かす。")
  }
  if (!succeeded(run("git", ["pull", "--ff-only"]))) stop(`git pull --ff-only に失敗した。${BRANCH} が ${REMOTE} と分かれていないかを見る。`)
  if (!succeeded(run("git", ["fetch", "--tags", REMOTE]))) stop(`${REMOTE} のタグを取れなかった。`)
  const unpushed = read("git", ["rev-list", "--count", "@{upstream}..HEAD"])
  if (unpushed !== "0") stop(`${BRANCH} に push していないコミットがある。CI を通っていないものを出さないよう、push してから動かす。`)

  // 版は pull の前に読まない。ほかの所で上げて origin に送った版を、見落とすため。
  const current = readManifest().version
  const version = nextVersion(current, bump)
  const tag = `v${version}`
  if (hasTag(tag)) stop(`タグ ${tag} がもうある。`)

  if (!succeeded(run("pnpm", ["install", "--frozen-lockfile"]))) stop("pnpm install --frozen-lockfile に失敗した。")
  if (npmVersionOf(version) === version) stop(`npm に ${PACKAGE}@${version} がもう出ている。`)

  let user = read("npm", ["whoami", `--registry=${REGISTRY}`])
  if (user === null && dryRun) {
    console.log("npm にログインしていない。--dry-run なので npm login はしない (本番では、ここで npm login を走らせる)。")
  } else if (user === null) {
    console.log("npm にログインしていないので、npm login を走らせる。")
    if (succeeded(run("npm", ["login", `--registry=${REGISTRY}`]))) user = read("npm", ["whoami", `--registry=${REGISTRY}`])
    if (user === null) stop("npm にログインできなかった。")
  }
  if (user !== null) console.log(`npm には ${user} でログインしている。`)
  if (read("gh", ["auth", "status", "--hostname", "github.com"]) === null) stop("gh にログインしていない。gh auth login してから動かす。")

  console.log(`${current} から ${version} に上げる${dryRun ? " (--dry-run)" : ""}。`)
  return { version, tag }
}

const checkPackage = () => {
  step(2, "型・テスト・ビルド・出す中身を確かめる (prepublishOnly と prepack)")
  for (const script of ["prepublishOnly", "prepack"]) {
    if (!succeeded(run(process.execPath, ["--run", script]))) stop(`${script} が落ちた。版は上げていない。`)
  }
  if (read("git", ["status", "--porcelain"]) !== "") stop("確かめの途中で、作業ツリーが変わった (.gitignore に無いファイルが書かれたなど)。版は上げていない。")
}

const releaseNotes = ({ version, tag }) => {
  const previous = read("git", ["describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", `${tag}^`])
  // 版を上げたコミット (タグの指すもの) は一覧に入れない。版の番号を変えただけで、変更ではないため。
  const range = previous === null ? `${tag}^` : `${previous}..${tag}^`
  const subjects = (read("git", ["log", "--no-merges", "--format=%s", range]) ?? "").split("\n").filter(Boolean)
  return [
    ...(previous === null ? [] : [`${previous} からの変更:`, ""]),
    ...subjects.map((subject) => `- ${subject}`),
    "",
    `https://www.npmjs.com/package/${PACKAGE}/v/${version}`,
  ].join("\n")
}

const waitUntilVisible = async (version) => {
  console.log(`npm で ${version} が見えるのを待つ (最大 ${VISIBLE_TIMEOUT_MS / 60_000} 分)。`)
  const started = Date.now()
  while (Date.now() - started < VISIBLE_TIMEOUT_MS) {
    if (npmVersionOf(version) === version) {
      console.log(`${Math.round((Date.now() - started) / 1000)} 秒で見えた。`)
      return
    }
    await sleep(VISIBLE_INTERVAL_MS)
  }
  console.log(`${VISIBLE_TIMEOUT_MS / 60_000} 分待っても見えなかった。続きをやる (npx の確かめは落ちるかもしれない)。`)
}

const main = async () => {
  const args = process.argv.slice(2)
  if (args.includes("--help")) {
    console.log(usage())
    return
  }
  const options = parseArgs(args)
  const { version, tag } = checkPrerequisites(options)
  checkPackage()

  step(3, `npm version ${version} (コミットとタグ ${tag} を手元に作る)`)
  const base = read("git", ["rev-parse", "HEAD"])
  const undoBump = () => {
    if (hasTag(tag)) run("git", ["tag", "--delete", tag])
    run("git", ["reset", "--hard", "--quiet", base])
  }
  // Ctrl-C で node ごと止まらないようにする。止まると、版上げを元に戻せない。
  // Ctrl-C は子 (npm) にも届くので、子が止まったのを失敗として扱い、戻してから止まる。
  const ignoreInterrupt = () => {}
  process.on("SIGINT", ignoreInterrupt)
  const bumped = run("npm", ["version", version, "--message", "Release %s", "--git-tag-version=true", "--tag-version-prefix=v"])
  const head = read("git", ["rev-parse", "HEAD"])
  if (!succeeded(bumped) || head === base || read("git", ["rev-parse", `${tag}^{commit}`]) !== head) {
    undoBump()
    stop("npm version に失敗したので、元に戻した。")
  }

  step(4, options.dryRun ? "npm publish --dry-run" : "npm publish (2 段階認証はブラウザで)")
  if (!succeeded(run("npm", ["publish", ...(options.dryRun ? ["--dry-run"] : [])]))) {
    undoBump()
    stop(`npm publish に失敗したので、版上げ (コミットとタグ ${tag}) を元に戻した。直してから、もう一度 pnpm release ${options.bump} を打つ。`)
  }

  const notes = releaseNotes({ version, tag })
  if (options.dryRun) {
    step(5, "--dry-run なので、push・リリースの作成・npx の確かめはしない")
    console.log(`本番では次をする:
  git push --atomic ${REMOTE} ${BRANCH} ${tag}
  npm で ${version} が見えるのを待つ (最大 ${VISIBLE_TIMEOUT_MS / 60_000} 分)
  gh release create ${tag} --target ${head} (本文は下)
  空のフォルダで npx --yes ${PACKAGE}@${version} --help

---- リリースの本文 ----
${notes}
------------------------`)
    undoBump()
    console.log(`\n版上げ (コミットとタグ ${tag}) を元に戻した。`)
    return
  }
  // ここから先は npm に出たあとなので、Ctrl-C で止めても戻すものは無い。
  process.off("SIGINT", ignoreInterrupt)

  step(5, "push・リリースの作成・npx の確かめ")
  if (!succeeded(run("git", ["push", "--atomic", REMOTE, `refs/heads/${BRANCH}`, `refs/tags/${tag}`]))) {
    stop(`npm には ${version} を出したが、push に失敗した。直してから git push --atomic ${REMOTE} ${BRANCH} ${tag} を打ち、リリースは gh release create ${tag} で作る。`)
  }
  await waitUntilVisible(version)
  const released = run("gh", ["release", "create", tag, "--verify-tag", "--target", head, "--title", tag, "--notes", notes])
  if (!succeeded(released)) stop(`リリースを作れなかった。gh release create ${tag} --target ${head} で作る。`)

  const sandbox = mkdtempSync(join(tmpdir(), `${PACKAGE}-npx-`))
  const npx = run("npx", ["--yes", "--prefer-online", `--registry=${REGISTRY}`, `${PACKAGE}@${version}`, "--help"], { cwd: sandbox })
  rmSync(sandbox, { recursive: true, force: true })
  if (!succeeded(npx)) stop(`npx ${PACKAGE}@${version} --help が動かなかった (npm には出ている)。`)
  console.log(`\nnpx ${PACKAGE}@${version} --help が動いた。${version} を出し終えた。`)
}

try {
  await main()
} catch (error) {
  if (!(error instanceof Stop)) throw error
  console.error(error.message)
  process.exitCode = 1
}
