import { cp, mkdir, readFile, readdir } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";
import { build } from "vite";

const paths = { client: "dist/client", worker: "dist/server", manifest: ".openai/hosting.json" };
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

async function collectAssets(directory) {
  const assets = {};
  const files = await readdir(directory, { withFileTypes: true });
  for (const file of files) {
    const filename = join(directory, file.name);
    if (file.isDirectory()) {
      Object.assign(assets, await collectAssets(filename));
      continue;
    }
    const route = "/" + relative(paths.client, filename).split(sep).join("/");
    assets[route === "/index.html" ? "/" : route] = [
      contentTypes[extname(filename)] ?? "application/octet-stream",
      (await readFile(filename)).toString("base64"),
    ];
  }
  return assets;
}

const assets = await collectAssets(paths.client);
if (!assets["/"]) throw new Error("Dashboard entry point is missing.");
const assetsId = "\0virtual:sirtanio-assets";
await build({
  configFile: false,
  publicDir: false,
  plugins: [{
    name: "sirtanio-assets",
    resolveId(id) {
      return id === "virtual:sirtanio-assets" ? assetsId : undefined;
    },
    load(id) {
      return id === assetsId ? `export default ${JSON.stringify(assets)};` : undefined;
    },
  }],
  build: {
    outDir: paths.worker,
    emptyOutDir: true,
    target: "es2022",
    lib: { entry: "server/worker.js", formats: ["es"], fileName: () => "index.js" },
  },
});
await mkdir("dist/.openai", { recursive: true });
await cp(paths.manifest, join("dist", paths.manifest));
await cp("drizzle", "dist/drizzle", { recursive: true });
