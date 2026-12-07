import { defineConfig } from "tsdown"

export default defineConfig({
  entry: { cli: "src/cli.ts" },
  format: "esm",
  platform: "node",
  target: "node22",
  outDir: "dist",
  // dist/site は Astro が書くので消さない
  clean: false,
  dts: false,
})
