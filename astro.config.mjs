import cosense from "@cosense-toolbox/astro"
import { defineConfig } from "astro/config"

import { relativeAssets } from "./scripts/relative-assets.mjs"

export default defineConfig({
  srcDir: "./site/src",
  publicDir: "./site/public",
  outDir: "./dist/site",
  // CLI が出力先へ写して配るので、どのページも index.html の形で出す
  build: { format: "directory" },
  integrations: [
    cosense({ assets: false, components: "./site/src/components/cosense.ts", lint: { unresolvedLinks: "warning" } }),
    relativeAssets(),
  ],
  devToolbar: { enabled: false },
  // 小さいスクリプトも、ページの中に書き込まない。ページの CSP (script-src 'self') で止められるため。
  vite: { build: { assetsInlineLimit: 0 } },
})
