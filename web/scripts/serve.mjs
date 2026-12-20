import { file, serve } from "bun";
import { resolve } from "node:path";
import { isIP } from "node:net";
import { handleIdentityRequest } from "../src/server/identity/handler.ts";
import { getIssuer, signingJwks } from "../src/server/identity/security.ts";
import { GET as discovery } from "../src/pages/.well-known/openid-configuration.ts";

const origin = getIssuer();
if (origin !== (await discovery().json()).issuer) throw Error("Inconsistent OIDC issuer");
await signingJwks();
if (process.env.KARMANCOS_CONTINUITY === "1") {
  const { records, openRecord } = await import("../src/server/identity/continuity.ts");
  const sample = await (await records()).findOne({});
  if (!sample || !openRecord(sample._id, sample.sealed)) throw Error("Continuity unavailable");
}
const root = resolve("dist/client");
if (!await file(resolve(root, "index.html")).exists()) throw Error("Missing Astro build");

async function route(request, server) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path.startsWith("/api/") || path.startsWith("/oauth2/") || path === "/userinfo" || path === "/connect/logout") {
    const proxied = new Request(origin + path + url.search, request);
    const ip = request.headers.get("cf-connecting-ip");
    proxied.headers.set("x-real-ip", ip && isIP(ip) ? ip : server.requestIP(request)?.address || "unknown");
    return handleIdentityRequest(proxied);
  }
  if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405 });
  if (path === "/.well-known/openid-configuration") return discovery();
  if (!/^\/[A-Za-z0-9_./-]*$/.test(path) || path.split("/").some(part => part.startsWith("."))) {
    return new Response(null, { status: 404 });
  }
  const rel = path.slice(1).replace(/\/$/, "");
  const target = rel.includes(".") ? rel : (rel ? rel + "/" : "") + "index.html";
  const asset = file(root + "/" + target);
  if (!await asset.exists()) return new Response(null, { status: 404 });
  return new Response(request.method === "HEAD" ? null : asset, { headers: {
    "Content-Type": asset.type,
    "Cache-Control": path.startsWith("/_astro/") ? "public, max-age=31536000, immutable"
      : path.startsWith("/sdk/") ? "public, max-age=3600, stale-while-revalidate=86400" : "no-cache",
    // Other sites can load the SDK and the public logo directly.
    ...(path.startsWith("/sdk/") || path === "/logo.svg" ? { "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin" } : {}),
    // Never on sign-in or consent: it would cut the link with the app that opened the window.
    ...(/^\/(cuenta|admin)\/?$/.test(path) ? { "Cross-Origin-Opener-Policy": "same-origin" } : {}),
  } });
}

const app = serve({
  hostname: process.env.HOST || "0.0.0.0",
  port: Number(process.env.SERVER_PORT || process.env.PORT || 4321),
  maxRequestBodySize: 12 * 1024 * 1024,
  async fetch(request, server) {
    const response = await route(request, server);
    response.headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
    response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), publickey-credentials-get=(self), publickey-credentials-create=(self)");
    response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    response.headers.set("Strict-Transport-Security", "max-age=31536000");
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("X-Frame-Options", "DENY");
    return response;
  },
  error() { return new Response("Error interno", { status: 500 }); },
});
console.log("Karmancos ID listening on port", app.port);
