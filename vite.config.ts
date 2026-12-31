import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import fs from "node:fs";
import type { Plugin } from "vite";
import type { Plugin as PostcssPlugin } from "postcss";

const host = process.env.TAURI_DEV_HOST;

/** What pdf.js reads by name while it opens a document: the print profile and
    colour engine, the picture decoders, and the fonts and character maps a
    PDF may leave out. Served from the app at /pdfjs, so a PDF opens offline. */
function pdfjsFiles(): Plugin {
  const root = path.resolve(__dirname, "node_modules/pdfjs-dist");
  const names = ["iccs", "wasm", "cmaps", "standard_fonts"].flatMap((dir) =>
    fs.readdirSync(path.join(root, dir))
      // The script engine: the reader runs no scripts from a document.
      .filter((name) => !name.startsWith("quickjs"))
      .map((name) => `${dir}/${name}`));
  const known = new Set(names);
  return {
    name: "pdfjs-files",
    configureServer(server) {
      server.middlewares.use("/pdfjs/", (req, res, next) => {
        const name = (req.url ?? "").replace(/^\//, "").split("?")[0];
        if (!known.has(name)) { next(); return; }
        if (name.endsWith(".wasm")) res.setHeader("Content-Type", "application/wasm");
        fs.createReadStream(path.join(root, name)).pipe(res);
      });
    },
    generateBundle() {
      for (const name of names) {
        this.emitFile({ type: "asset", fileName: `pdfjs/${name}`, source: fs.readFileSync(path.join(root, name)) });
      }
    },
  };
}

/** WebKit, which is the webview on Linux and macOS, knows `user-select` only
    by its prefixed name. Without it a drag over the tabs selects their text. */
const webkitUserSelect: PostcssPlugin = {
  postcssPlugin: "webkit-user-select",
  Declaration: {
    "user-select": (d) => {
      if (d.prev()?.type === "decl" && (d.prev() as typeof d).prop === "-webkit-user-select") return;
      d.cloneBefore({ prop: "-webkit-user-select" });
    },
  },
};

export default defineConfig({
  plugins: [react(), pdfjsFiles()],
  css: { postcss: { plugins: [webkitUserSelect] } },
  resolve: {
    alias: {
      "@":           path.resolve(__dirname, "./src"),
      "@ui":         path.resolve(__dirname, "./src/ui"),
      "@shell":      path.resolve(__dirname, "./src/shell"),
      "@studio":     path.resolve(__dirname, "./src/studio"),
      "@editor":     path.resolve(__dirname, "./src/editor"),
      "@store":      path.resolve(__dirname, "./src/store"),
      "@bridge":     path.resolve(__dirname, "./src/bridge"),
      "@theme":      path.resolve(__dirname, "./src/theme"),
      "@motion":     path.resolve(__dirname, "./src/motion"),
      "@ir":         path.resolve(__dirname, "./src/ir"),
      "@lib":        path.resolve(__dirname, "./src/lib"),
      "@commands":   path.resolve(__dirname, "./src/commands"),
      "@version":    path.resolve(__dirname, "./src/version"),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? { protocol: "ws", host, port: 1421 }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  // They load what a file needs, in parts.
  worker: { format: "es" },
  build: {
    target: "es2022",
    minify: !process.env.TAURI_DEBUG ? "esbuild" : false,
    sourcemap: !!process.env.TAURI_DEBUG,
  },
  // Vitest — inlined so `vite` and `vitest` share one config
  // https://vitest.dev/config/
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    exclude: ["node_modules", "dist", "src-tauri/target"],
    passWithNoTests: true,
    // On a busy computer a slow test takes more than the 5 s it gets by itself.
    testTimeout: 20_000,
    hookTimeout: 40_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "html"],
      exclude: ["node_modules", "dist", "src-tauri"],
    },
  } as any,
});
