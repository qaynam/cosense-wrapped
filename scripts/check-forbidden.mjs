#!/usr/bin/env node
// リポジトリに入れてはいけない文字列 (オーナーのメール・ユーザー名・プロジェクト名など) と、
// トークンらしい文字列が、ファイルやコミットメッセージに無いかを調べる。
//
// 禁止語の一覧はリポジトリに入れない。次から読む (1 行に 1 語。`#` から後は注釈):
//   - 環境変数 COSENSE_WRAPPED_FORBIDDEN (改行かカンマで区切る)。CI ではリポジトリの secret から渡す
//   - 環境変数 COSENSE_WRAPPED_FORBIDDEN_FILE が指すファイル。
//     無ければ ~/.config/cosense-wrapped/forbidden.txt
// 見つけても、禁止語そのものは表示しない (CI のログに残さないため)。何番目の語かだけを出す。
//
// 次の 2 つだけは当てない。リポジトリが持ち主の GitHub のアカウントの下にあるので、持ち主の名前が出るのは避けられないため。
//   - リポジトリの持ち主の GitHub の場所 (`github.com/<持ち主>/` と `github:<持ち主>/`) の、持ち主の部分
//   - コミットの作者と committer が GitHub の noreply のメールで、名前がそのアカウント名と同じとき
// 持ち主は、環境変数 COSENSE_WRAPPED_REPO_OWNER、GITHUB_REPOSITORY_OWNER (CI)、origin の URL の順に読む。
//
// 使い方:
//   node scripts/check-forbidden.mjs              追跡しているファイルすべて
//   node scripts/check-forbidden.mjs --staged     commit しようとしている内容 (pre-commit)
//   node scripts/check-forbidden.mjs --message <file>   コミットメッセージ (commit-msg)
//   node scripts/check-forbidden.mjs --commits <range>  範囲のコミットのメッセージと作者
//   node scripts/check-forbidden.mjs --text <file>...   任意のテキスト (PR の本文、npm に出す中身など)
// --require-words を先頭に付けると、禁止語の一覧が空のときに止める。npm に出すときのように、
// トークンの形だけを調べて通してはいけないときに使う。
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

// 禁止語の一覧が無い環境 (フォークした人の CI など) でも、トークンだけは見つけられるようにしておく。
const TOKEN_PATTERNS = [
  { name: "Cosense の Personal Access Token", pattern: /pat_[0-9a-f]{64}/ },
  { name: "Cosense の Service Account のキー", pattern: /\bcs_[A-Za-z0-9]{32,}/ },
  { name: "Cosense のログインの cookie", pattern: /connect\.sid=s%3A[A-Za-z0-9._%-]{20,}/ },
]

const readWords = () => {
  const sources = []
  const inline = process.env.COSENSE_WRAPPED_FORBIDDEN
  if (inline) sources.push(inline)
  const file = process.env.COSENSE_WRAPPED_FORBIDDEN_FILE ?? join(homedir(), ".config", "cosense-wrapped", "forbidden.txt")
  if (existsSync(file)) sources.push(readFileSync(file, "utf8"))
  const words = sources
    .flatMap((source) => source.split(/[\n,]/))
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter((word) => word.length >= 3)
  return [...new Set(words.map((word) => word.toLowerCase()))]
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// 英数字の語を語の途中に当てないのは、短い名前が別の単語 (`ink` と `pink`) に当たって、誤って止めるため。
const matcherFor = (word) => {
  const body = escapeRegExp(word)
  const wordLike = /^[a-z0-9]/.test(word) && /[a-z0-9]$/.test(word)
  return new RegExp(wordLike ? `(?<![a-z0-9])${body}(?![a-z0-9])` : body, "i")
}

const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })

const repoOwner = () => {
  const fromEnv = process.env.COSENSE_WRAPPED_REPO_OWNER || process.env.GITHUB_REPOSITORY_OWNER
  if (fromEnv) return fromEnv
  try {
    return /github\.com[:/]([A-Za-z0-9-]+)\//.exec(git(["remote", "get-url", "origin"]))?.[1] ?? null
  } catch {
    return null
  }
}

// 当てない場所を空白に置き換える。置き換えた後も、その行のほかの所に禁止語があれば当たる。
const maskOwnerLocations = (line, owner) =>
  owner === null
    ? line
    : line.replace(new RegExp(`(github\\.com/|github:)${escapeRegExp(owner)}(?=/)`, "gi"), (_, place) => `${place}${" ".repeat(owner.length)}`)

// GitHub がコミットに付ける名乗り (`name <id+name@users.noreply.github.com>`) で、名前がアカウント名と同じもの。
const isGitHubIdentity = (identity) => {
  const match = /^(.+) <(?:\d+\+)?([A-Za-z0-9-]+)@users\.noreply\.github\.com>$/.exec(identity.trim())
  return match !== null && match[1].toLowerCase() === match[2].toLowerCase()
}

const isBinary = (buffer) => buffer.subarray(0, 8000).includes(0)

const collectTargets = (argv) => {
  const [mode, value] = argv
  if (mode === "--message") return [{ label: value, text: readFileSync(value, "utf8") }]
  if (mode === "--text") return argv.slice(1).map((file) => ({ label: file, text: readFileSync(file, "utf8") }))
  if (mode === "--commits") {
    const log = git(["log", "--format=%H%x00%an <%ae>%x00%cn <%ce>%x00%B%x1e", value])
    return log
      .split("\x1e")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => {
        const [hash, author, committer, body] = entry.split("\x00")
        const identities = [author, committer].filter((identity) => !isGitHubIdentity(identity))
        return { label: `commit ${hash.slice(0, 7)}`, text: [...identities, body].join("\n") }
      })
  }
  const staged = mode === "--staged"
  const files = (staged ? git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"]) : git(["ls-files", "-z"]))
    .split("\0")
    .filter(Boolean)
  const targets = []
  for (const file of files) {
    targets.push({ label: `${file} (ファイル名)`, text: file })
    let content
    try {
      content = staged ? execFileSync("git", ["show", `:${file}`], { maxBuffer: 256 * 1024 * 1024 }) : readFileSync(file)
    } catch {
      continue
    }
    if (!isBinary(content)) targets.push({ label: file, text: content.toString("utf8") })
  }
  return targets
}

const requireWords = process.argv[2] === "--require-words"
const targetArgs = process.argv.slice(requireWords ? 3 : 2)

const words = readWords()
if (requireWords && words.length === 0) {
  process.stderr.write(
    "禁止語の一覧が空なので止めた。COSENSE_WRAPPED_FORBIDDEN か ~/.config/cosense-wrapped/forbidden.txt に書いてから、もう一度動かす。\n",
  )
  process.exit(1)
}
if (process.env.GITHUB_ACTIONS === "true") for (const word of words) process.stdout.write(`::add-mask::${word}\n`)

const matchers = [
  ...words.map((word, index) => ({ name: `禁止語の ${index + 1} 番目`, pattern: matcherFor(word) })),
  ...TOKEN_PATTERNS,
]

const owner = repoOwner()

let hits = 0
for (const { label, text } of collectTargets(targetArgs)) {
  const lines = text.split("\n")
  for (const [index, line] of lines.entries()) {
    const masked = maskOwnerLocations(line, owner)
    for (const { name, pattern } of matchers) {
      if (!pattern.test(masked)) continue
      hits += 1
      process.stderr.write(`${label}:${index + 1}: ${name}に当たった\n`)
    }
  }
}

if (words.length === 0) {
  process.stderr.write(
    "禁止語の一覧が空なので、トークンの形だけを調べた。COSENSE_WRAPPED_FORBIDDEN か ~/.config/cosense-wrapped/forbidden.txt に書く。\n",
  )
}
if (hits > 0) {
  process.stderr.write(`${hits} か所が当たった。消してから commit する。\n`)
  process.exit(1)
}
