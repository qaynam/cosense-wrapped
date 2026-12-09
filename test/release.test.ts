import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

const script = join(process.cwd(), "scripts/release.mjs")

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=sample", "-c", "user.email=sample@example.com", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim()

// origin (手元の bare リポジトリ) から clone した、版 1.0.0 の main だけがある作業コピー。
const releasable = () => {
  const root = mkdtempSync(join(tmpdir(), "release-"))
  const origin = join(root, "origin.git")
  const seed = join(root, "seed")
  git(root, "init", "--quiet", "--bare", "--initial-branch=main", origin)
  git(root, "init", "--quiet", "--initial-branch=main", seed)
  writeFileSync(join(seed, "package.json"), '{ "name": "cosense-wrapped", "version": "1.0.0" }\n')
  git(seed, "add", "package.json")
  git(seed, "commit", "--quiet", "-m", "Start")
  git(seed, "push", "--quiet", origin, "main")
  const work = join(root, "work")
  git(root, "clone", "--quiet", origin, work)
  return work
}

const release = (cwd: string, ...args: string[]) =>
  spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8" })

// 止まったあとで、版上げのコミットもタグも無いこと
const untouched = (work: string, head: string) => {
  expect(git(work, "rev-parse", "HEAD")).toBe(head)
  expect(git(work, "tag", "--list")).toBe("")
  expect(git(work, "status", "--porcelain", "--untracked-files=no")).toBe("")
}

describe("release", () => {
  it("--help で使い方を出す", () => {
    const result = release(mkdtempSync(join(tmpdir(), "release-")), "--help")
    expect(result.status).toBe(0)
    expect(result.stdout).toContain("pnpm release <patch|minor|major|x.y.z> [--dry-run]")
  })

  it("版の上げ方が無いか、形が違えば、理由を 1 行出して止める", () => {
    const work = releasable()
    const head = git(work, "rev-parse", "HEAD")
    for (const args of [[], ["1.2"], ["next"], ["patch", "minor"], ["patch", "--force"]]) {
      const result = release(work, ...args)
      expect(result.status).toBe(1)
      expect(result.stderr.trim().split("\n")).toHaveLength(1)
    }
    untouched(work, head)
  })

  it("main にいなければ止める", () => {
    const work = releasable()
    git(work, "switch", "--quiet", "-c", "feature")
    const head = git(work, "rev-parse", "HEAD")
    const result = release(work, "patch")
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("main にいない")
    untouched(work, head)
  })

  it("追跡していないファイルがあれば止める", () => {
    const work = releasable()
    writeFileSync(join(work, "notes.txt"), "memo\n")
    const head = git(work, "rev-parse", "HEAD")
    const result = release(work, "patch")
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("追跡していないファイル")
    untouched(work, head)
  })

  it("main に push していないコミットがあれば止める", () => {
    const work = releasable()
    writeFileSync(join(work, "notes.txt"), "memo\n")
    git(work, "add", "notes.txt")
    git(work, "commit", "--quiet", "-m", "Add notes")
    const head = git(work, "rev-parse", "HEAD")
    const result = release(work, "patch")
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("push していないコミット")
    untouched(work, head)
  })

  it("x.y.z が今の版より大きくなければ止める", () => {
    const work = releasable()
    const head = git(work, "rev-parse", "HEAD")
    for (const version of ["1.0.0", "0.9.9"]) {
      const result = release(work, version)
      expect(result.status).toBe(1)
      expect(result.stderr).toContain("より大きくない")
    }
    untouched(work, head)
  })

  it("上げた先の版のタグがもうあれば止める", () => {
    const work = releasable()
    git(work, "tag", "v1.0.1")
    const head = git(work, "rev-parse", "HEAD")
    const result = release(work, "patch")
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("タグ v1.0.1 がもうある")
    expect(git(work, "rev-parse", "HEAD")).toBe(head)
    expect(git(work, "tag", "--list")).toBe("v1.0.1")
  })
})
