import { spawn } from "node:child_process"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it } from "vitest"

const script = join(process.cwd(), "scripts/prepare.mjs")

// 端末から切り離して動かす (detached)。止まるときの案内を /dev/tty にも書くので、テストを動かす端末に出さないため。
const runIn = (root: string, env: Record<string, string>) => {
  const base = { ...process.env }
  delete base._PACOTE_NO_PREPARE_
  delete base.npm_package_resolved
  const child = spawn(process.execPath, [script], { cwd: root, env: { ...base, ...env }, detached: true })
  let stderr = ""
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk
  })
  return new Promise<{ status: number | null; stderr: string }>((resolve) => {
    child.on("close", (status) => resolve({ status, stderr }))
  })
}

describe("prepare", () => {
  it("npm が GitHub から入れようとしてビルドしたものが無ければ、npm から入れる形を出して止める", async () => {
    const root = mkdtempSync(join(tmpdir(), "prepare-"))
    const gitInstallSteps: Record<string, string>[] = [
      { _PACOTE_NO_PREPARE_: "" },
      { npm_package_resolved: "git+ssh://git@github.com/sample/wrapped.git" },
    ]
    for (const env of gitInstallSteps) {
      const result = await runIn(root, env)
      expect(result.status).toBe(1)
      expect(result.stderr).toContain("npx cosense-wrapped\n")
      expect(result.stderr).not.toContain("#dist")
    }
  })

  it("ビルドしたものがあれば (npm pack の prepack のあと)、止めない", async () => {
    const root = mkdtempSync(join(tmpdir(), "prepare-"))
    mkdirSync(join(root, "dist"))
    writeFileSync(join(root, "dist/cli.mjs"), "")
    expect((await runIn(root, { npm_package_resolved: root })).status).toBe(0)
  })

  it("作業コピーで pnpm install したときは止めない", async () => {
    expect((await runIn(mkdtempSync(join(tmpdir(), "prepare-")), {})).status).toBe(0)
  })
})
