import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { describe, expect, it } from "vitest"

const script = join(process.cwd(), "scripts/check-package.mjs")

const packageWith = (extra: Record<string, string> = {}) => {
  const root = mkdtempSync(join(tmpdir(), "check-package-"))
  const files: Record<string, string> = {
    "package.json": '{ "name": "wrapped-sample" }\n',
    "README.md": "# wrapped-sample\n",
    LICENSE: "MIT\n",
    "dist/cli.mjs": "#!/usr/bin/env node\nconsole.log(1)\n",
    "dist/site/index.html": "<!doctype html><title>sample</title>\n",
    "dist/site/_astro/index.Ab12Cd34.js": "export {}\n",
    "dist/site/_astro/font.Ab12Cd34.woff2": "wOF2",
    ...extra,
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

const run = (root: string, options: { forbidden?: string; command?: string } = {}) =>
  spawnSync(process.execPath, [script], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      COSENSE_WRAPPED_FORBIDDEN: options.forbidden ?? "",
      COSENSE_WRAPPED_FORBIDDEN_FILE: join(root, "none.txt"),
      COSENSE_WRAPPED_REPO_OWNER: "",
      GITHUB_REPOSITORY_OWNER: "",
      GITHUB_ACTIONS: "",
      npm_command: options.command ?? "pack",
    },
  })

describe("check-package", () => {
  it("ビルドが書く形のファイルだけなら通す", () => {
    expect(run(packageWith()).status).toBe(0)
  })

  it("集めたもの・書き出した印・ソースマップ・ビルドが書かないファイルが dist にあれば止める", () => {
    expect(run(packageWith({ "dist/site/data.json": "{}" })).status).toBe(1)
    expect(run(packageWith({ "dist/site/data.js": "window.x = {}" })).status).toBe(1)
    expect(run(packageWith({ "dist/site/.cosense-wrapped": "" })).status).toBe(1)
    expect(run(packageWith({ "dist/cli.mjs.map": "{}" })).status).toBe(1)
    expect(run(packageWith({ "dist/notes.md": "memo" })).status).toBe(1)
  })

  it("手元のパスと、ソースマップへの参照があれば止める", () => {
    expect(run(packageWith({ "dist/cli.mjs": 'const root = "/Users/sample/work"\n' })).status).toBe(1)
    expect(run(packageWith({ "dist/cli.mjs": 'const root = "/home/sample/work"\n' })).status).toBe(1)
    expect(run(packageWith({ "dist/cli.mjs": 'const root = "C:\\\\Users\\\\sample"\n' })).status).toBe(1)
    expect(run(packageWith({ "dist/cli.mjs": "export {}\n//# sourceMappingURL=data:application/json;base64,e30=\n" })).status).toBe(1)
  })

  it("README と dist の中の禁止語に当たれば止め、禁止語そのものは出さない", () => {
    const result = run(packageWith({ "README.md": "# Moonlit-Orchard の振り返り\n" }), { forbidden: "moonlit-orchard" })
    expect(result.status).toBe(1)
    expect(result.stderr.toLowerCase()).not.toContain("moonlit-orchard")
    expect(run(packageWith({ "dist/site/index.html": "<p>moonlit-orchard</p>\n" }), { forbidden: "moonlit-orchard" }).status).toBe(1)
  })

  it("npm publish のときは、禁止語の一覧が空なら止める", () => {
    expect(run(packageWith(), { command: "publish" }).status).toBe(1)
    expect(run(packageWith(), { command: "publish", forbidden: "moonlit-orchard" }).status).toBe(0)
  })
})
