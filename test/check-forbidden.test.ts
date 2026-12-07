import { spawnSync } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

const dir = mkdtempSync(join(tmpdir(), "check-forbidden-"))

const check = (text: string, forbidden: string) => {
  const file = join(dir, "target.txt")
  writeFileSync(file, text)
  return spawnSync(process.execPath, ["scripts/check-forbidden.mjs", "--text", file], {
    encoding: "utf8",
    env: {
      ...process.env,
      COSENSE_WRAPPED_FORBIDDEN: forbidden,
      COSENSE_WRAPPED_FORBIDDEN_FILE: join(dir, "none.txt"),
      GITHUB_ACTIONS: "",
    },
  })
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
})
