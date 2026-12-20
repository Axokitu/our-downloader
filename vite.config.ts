import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

const root = resolve(process.cwd(), "apps/extension/src");
const packageRoot = resolve(process.cwd(), "node_modules");
const ffmpegCore = resolve(packageRoot, "@ffmpeg/core/dist/esm");
const ffmpegWrapper = resolve(packageRoot, "@ffmpeg/ffmpeg/dist/esm");

function copyFfmpegRuntime() {
  return {
    name: "copy-ffmpeg-runtime",
    apply: "build" as const,
    closeBundle() {
      const vendor = resolve(process.cwd(), "dist/vendor");
      const wrapper = resolve(vendor, "ffmpeg");
      mkdirSync(vendor, { recursive: true });
      mkdirSync(wrapper, { recursive: true });
      for (const file of readdirSync(ffmpegWrapper)) {
        if (file.endsWith(".js")) {
          copyFileSync(resolve(ffmpegWrapper, file), resolve(wrapper, file));
        }
      }
      for (const file of ["ffmpeg-core.js", "ffmpeg-core.wasm"]) {
        copyFileSync(resolve(ffmpegCore, file), resolve(vendor, file));
      }
    }
  };
}

export default defineConfig({
  root,
  publicDir: resolve(process.cwd(), "apps/extension/public"),
  plugins: [copyFfmpegRuntime()],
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