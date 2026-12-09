import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

const dir = mkdtempSync(join(tmpdir(), "check-forbidden-"))

const script = join(process.cwd(), "scripts/check-forbidden.mjs")

const run = (args: string[], forbidden: string, options: { cwd?: string; owner?: string } = {}) =>
  spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    cwd: options.cwd,
    env: {
      ...process.env,
      COSENSE_WRAPPED_FORBIDDEN: forbidden,
      COSENSE_WRAPPED_FORBIDDEN_FILE: join(dir, "none.txt"),
      COSENSE_WRAPPED_REPO_OWNER: options.owner ?? "",
      GITHUB_REPOSITORY_OWNER: "",
      GITHUB_ACTIONS: "",
    },
  })

const check = (text: string, forbidden: string, owner?: string) => {
  const file = join(dir, "target.txt")
  writeFileSync(file, text)
  return run(["--text", file], forbidden, { owner })
}

describe("check-forbidden", () => {
  it("禁止語に当たったら失敗し、禁止語そのものは出さない", () => {
    const result = check("きょうは Moonlit-Orchard に書いた", "moonlit-orchard")
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("禁止語の 1 番目")
    expect(result.stderr.toLowerCase()).not.toContain("moonlit-orchard")
  })

  it("英数字の語は、より長い語の一部には当てない", () => {
    expect(check("pink と ink-jar", "ink").status).toBe(1)
    expect(check("pink と inky", "ink").status).toBe(0)
  })

  it("禁止語が無くても、トークンの形は見つける", () => {
    const token = `pat_${"0f".repeat(32)}`
    expect(check(`COSENSE_PAT=${token}`, "").status).toBe(1)
  })

  it("--text に渡したファイルのどれかに当たれば失敗する", () => {
    const clean = join(dir, "clean.txt")
    const dirty = join(dir, "dirty.txt")
    writeFileSync(clean, "ふつうの行")
    writeFileSync(dirty, "Moonlit-Orchard の行")
    expect(run(["--text", clean, clean], "moonlit-orchard").status).toBe(0)
    expect(run(["--text", clean, dirty], "moonlit-orchard").status).toBe(1)
  })

  it("--require-words を付けると、禁止語の一覧が空なら、ほかに当たらなくても止める", () => {
    const clean = join(dir, "clean.txt")
    writeFileSync(clean, "ふつうの行")
    expect(run(["--require-words", "--text", clean], "").status).toBe(1)
    expect(run(["--require-words", "--text", clean], "moonlit-orchard").status).toBe(0)
  })

  it("リポジトリの持ち主の名前は、GitHub の場所の中だけ当てない", () => {
    const owner = "moonlit"
    expect(check("npx github:moonlit/wrapped と https://github.com/moonlit/toolbox", owner, owner).status).toBe(0)
    expect(check("[moonlit.icon]", owner, owner).status).toBe(1)
    expect(check("https://github.com/moonlit", owner, owner).status).toBe(1)
    expect(check("https://github.com/moonlit/toolbox を moonlit が書いた", owner, owner).status).toBe(1)
    expect(check("https://github.com/someone/moonlit", owner, owner).status).toBe(1)
    expect(check("https://github.com/moonlit/toolbox", owner).status).toBe(1)
  })

  it("コミットの名乗りは、GitHub の noreply のメールでアカウント名と同じ名前のときだけ当てない", () => {
    const repo = mkdtempSync(join(tmpdir(), "check-forbidden-repo-"))
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" })
    git("init", "-q")
    const commitAs = (name: string, email: string) =>
      git("-c", `user.name=${name}`, "-c", `user.email=${email}`, "commit", "-q", "--allow-empty", "-m", "Add a page")
    commitAs("moonlit", "123+moonlit@users.noreply.github.com")
    expect(run(["--commits", "HEAD"], "moonlit", { cwd: repo }).status).toBe(0)
    commitAs("moonlit", "moonlit@mail.example")
    expect(run(["--commits", "HEAD~1..HEAD"], "moonlit", { cwd: repo }).status).toBe(1)
    commitAs("Someone Else", "123+moonlit@users.noreply.github.com")
    expect(run(["--commits", "HEAD~1..HEAD"], "moonlit", { cwd: repo }).status).toBe(1)
  })
})
