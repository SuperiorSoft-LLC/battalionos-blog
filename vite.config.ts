// SPDX-License-Identifier: Apache-2.0
// `pnpm build`: the app folder `dist-app/` = app.json + ui/ (the page), the layout a .bosapp holds (as battalionos-files).
import react from "@vitejs/plugin-react";
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const crud = (p: string) => fileURLToPath(new URL(`./vendor/crud/src/${p}`, import.meta.url));

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    {
      name: "bos-app-json",
      apply: "build",
      closeBundle() {
        mkdirSync("dist-app", { recursive: true });
        copyFileSync("app.json", "dist-app/app.json");
        copyFileSync("icon.png", "dist-app/icon.png");
      },
    },
  ],
  // @battalion/crud: the SDK source vendored as it is (vendor/crud, BattalionOS a29fe7c), compiled with this app's React.
  resolve: {
    alias: [
      { find: /^@battalion\/crud\/styles\.css$/, replacement: crud("styles.css") },
      { find: /^@battalion\/crud$/, replacement: crud("index.ts") },
    ],
    dedupe: ["react", "react-dom"],
  },
  server: { host: "127.0.0.1", port: 5182, strictPort: false },
  build: { outDir: "dist-app/ui", emptyOutDir: true },
});
