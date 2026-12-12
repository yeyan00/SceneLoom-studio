import { defineConfig } from "vite";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readBranding } from './scripts/branding.mjs';
const branding = await readBranding();
const { version } = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
const startupPage = await readFile(new URL('./public/startup.html', import.meta.url), 'utf8');

// These local datasets and generated trees can contain millions of files.
// Chokidar does not use .gitignore; scanning them can starve API requests.
const workspaceRoot = fileURLToPath(new URL(".", import.meta.url));
const ignoredWatchRoots = [
  ".cache",
  ".playwright-cli",
  "build",
  "engine",
  "data",
  "dist",
  "refs",
  "release",
  "src-tauri/target",
  "src-tauri/gen",
  "test-results",
  "playwright-report",
  "tools/PotreeConverter_2.1.5_x64_windows",
].map((directory) => path.resolve(workspaceRoot, directory).replaceAll("\\", "/"));

export default defineConfig({
  define: { __APP_BRANDING__: JSON.stringify(branding), __APP_VERSION__: JSON.stringify(version) },
  server: {
    watch: {
      ignored: (file) => {
        const normalized = file.replaceAll("\\", "/");
        return ignoredWatchRoots.some(
          (directory) =>
            normalized === directory || normalized.startsWith(directory + "/"),
        );
      },
    },
  },
  plugins: [
    {
      name: 'application-branding',
      transformIndexHtml: (html) => {
        const title = branding.title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        const style = startupPage.match(/<style data-startup-style>[\s\S]*?<\/style>/)[0];
        const body = startupPage.match(/<body>([\s\S]*?)<\/body>/)[1].replaceAll('SceneLoom Studio', title);
        return html.replace(/<title>.*?<\/title>/, `<title>${title}</title>`)
          .replace('</head>', `${style}</head>`).replace('<div id="root"></div>', `${body}<div id="root"></div>`);
      },
    },
    {
      name: "supersplat-svg-data",
      enforce: "pre",
      async load(id) {
        if (
          id.replaceAll("\\", "/").includes("/vendor/supersplat/") &&
          id.endsWith(".svg")
        )
          return `export default ${JSON.stringify("data:image/svg+xml," + encodeURIComponent(await readFile(id, "utf8")))};`;
      },
    },
  ],
  css: {
    preprocessorOptions: {
      scss: { loadPaths: [path.resolve("node_modules/@playcanvas/pcui/dist")] },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: { three: ["three"], react: ["react", "react-dom"] },
      },
    },
  },
});
