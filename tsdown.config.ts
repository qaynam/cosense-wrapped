import { defineConfig } from "tsdown"

export default defineConfig({
  entry: { cli: "src/cli/main.ts" },
  format: "esm",
  platform: "node",
  target: "node22",
  outDir: "dist",
  // clean: true にしないのは、dist/site を Astro が書くため。
  clean: false,
  dts: false,
})
