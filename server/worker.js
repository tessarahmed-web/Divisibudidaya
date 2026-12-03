import assets from "virtual:sirtanio-assets";
import { handleApi } from "./api.js";

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/api/")) return handleApi(request, env);
    const asset = assets[pathname === "/index.html" ? "/" : pathname];
    if (!asset) return new Response("Halaman tidak ditemukan.", { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const [type, data] = asset;
    const bytes = request.method === "HEAD" ? null : Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
    return new Response(bytes, {
      headers: {
        "Content-Type": type,
        "Cache-Control": pathname.startsWith("/assets/") ? "private, max-age=31536000, immutable" : "no-cache",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
        "Permissions-Policy": "geolocation=(self)",
      },
    });
  },
};
