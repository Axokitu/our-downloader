import { resolve } from "node:path";
import { defineConfig } from "vite";
const root = resolve(process.cwd(), "apps/extension/src");
export default defineConfig({
  root,
  publicDir: resolve(process.cwd(), "apps/extension/public"),
  build: {
    outDir: resolve(process.cwd(), "dist"),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: resolve(root, "popup/index.html"),
        manager: resolve(root, "manager/index.html"),
        offscreen: resolve(root, "offscreen/index.html"),
        "service-worker": resolve(root, "background/service-worker.ts"),
        "page-scanner": resolve(root, "content/page-scanner.ts")
      },
      output: {
        entryFileNames: "assets/[name].js",
        chunkFileNames: "assets/[name].js",
        assetFileNames: "assets/[name][extname]"
      }
    }
  }
});