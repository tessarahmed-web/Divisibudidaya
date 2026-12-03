import { defineConfig } from "vite";
import { handleApi } from "./server/api.js";
import { localBucket, localDatabase } from "./scripts/local-storage.mjs";

function localRegistry() {
  return {
    name: "local-sirtanio-registry",
    configureServer(server) {
      const DB = localDatabase();
      const BUCKET = localBucket();
      server.httpServer?.once("close", () => DB.close());
      server.middlewares.use(async (incoming, outgoing, next) => {
        if (!incoming.url?.startsWith("/api/")) return next();
        try {
          const method = incoming.method ?? "GET";
          const chunks = [];
          if (!["GET", "HEAD"].includes(method)) {
            for await (const chunk of incoming) chunks.push(chunk);
          }
          const request = new Request(new URL(incoming.url, "http://localhost"), {
            method,
            headers: incoming.headers,
            body: chunks.length ? Buffer.concat(chunks) : undefined,
          });
          const response = await handleApi(request, { DB, BUCKET }, { development: true });
          outgoing.writeHead(response.status, Object.fromEntries(response.headers));
          outgoing.end(Buffer.from(await response.arrayBuffer()));
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [localRegistry()],
  build: { outDir: "dist/client", emptyOutDir: true },
});
