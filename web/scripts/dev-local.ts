/**
 * Runs the real app against a throwaway in-memory database: `bun run dev:local`.
 * With `--built` it serves the last `bun run build` through the production server instead.
 * Nothing is shared with other environments and everything disappears on exit.
 */
import { spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";

const port = process.env.PORT ?? "4321";
const demoPort = process.env.DEMO_PORT ?? "4399";
const issuer = `http://localhost:${port}`;
const demoOrigin = `http://localhost:${demoPort}`;
const mongo = await MongoMemoryServer.create({ instance: { dbName: "karmancosid" } });
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const base64 = (value: string | Buffer) => Buffer.from(value).toString("base64");

Object.assign(process.env, {
  MONGODB_URI: mongo.getUri(), MONGODB_DATABASE: "karmancosid",
  PUBLIC_IDENTITY_ISSUER: issuer, KARMANCOS_ISSUER: issuer, KARMANCOS_SECURE_COOKIES: "false",
  KARMANCOS_SUBJECT_HMAC_SECRET: randomBytes(32).toString("hex"),
  KARMANCOS_PRIVATE_KEY_PEM_B64: base64(keys.privateKey.export({ type: "pkcs8", format: "pem" })),
  KARMANCOS_PUBLIC_KEY_PEM_B64: base64(keys.publicKey.export({ type: "spki", format: "pem" })),
  KARMANCOS_MFA_ENCRYPTION_KEY_B64: randomBytes(32).toString("base64"),
  // Fixed only so the local console can be opened; the database lives in memory.
  KARMANCOS_BOOTSTRAP_ADMIN_EMAIL: "admin@example.test",
  KARMANCOS_BOOTSTRAP_ADMIN_PASSWORD: "consola-local-de-pruebas",
});

const { getStore, closeStore } = await import("../src/server/identity/storage");
const { createClient } = await import("../src/server/identity/client-repository");
const { SUPPORTED_SCOPES } = await import("../src/server/identity/scopes");
const { client } = await createClient({
  name: "Cuaderno", clientType: "public", redirectUris: [`${demoOrigin}/callback`], allowedOrigins: [demoOrigin],
  postLogoutRedirectUris: [], scopes: [...SUPPORTED_SCOPES], description: "App de ejemplo para probar el inicio de sesión.",
});
await (await getStore()).collections.clients.updateOne({ _id: client._id }, { $set: { clientId: "kmc_demo_local" } });
await closeStore();

const sdk = new URL("../../sdk/index.js", import.meta.url);
const demo = `<!doctype html><html lang="es"><meta charset="utf-8"><title>Cuaderno</title>
<style>body{font:16px system-ui;margin:12vh auto;max-width:34rem;padding:0 1rem}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<h1>Cuaderno</h1><div id="button"></div><pre id="result" role="status"></pre>
<script type="module">
import { createKarmancosID, completePopup } from "/sdk.js";
if (!completePopup()) {
  const id = createKarmancosID({ issuer: "${issuer}", clientId: "kmc_demo_local", redirectUri: location.origin + "/callback", storage: "local", scopes: ["profile", "email", "data", "data.shared"] });
  const result = document.getElementById("result");
  const prompt = new URLSearchParams(location.search).get("prompt") ?? undefined;
  const saved = await id.restore();
  if (saved) result.textContent = "Sesión recuperada: " + saved.user.name;
  id.renderButton(document.getElementById("button"), { prompt,
    onSuccess: async (session) => {
      if (session.scopes.includes("data")) await id.data.set(session, "visits", { last: Date.now() }, { label: "Última visita", shared: true });
      const profile = await id.userInfo(session);
      result.textContent = "Hola, " + profile.name + "\\n" + JSON.stringify(session.scopes);
    },
    onError: (error) => { result.textContent = error.code + ": " + error.message; } });
}
</script></html>`;
const demoServer = createServer(async (request, response) => {
  if (request.url === "/sdk.js") {
    response.setHeader("Content-Type", "text/javascript; charset=utf-8");
    response.end(await readFile(sdk));
    return;
  }
  // `/isolated` reproduces apps that need SharedArrayBuffer and therefore lose the link with their windows.
  if (request.url?.startsWith("/isolated")) {
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
  }
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.end(demo);
}).listen(Number(demoPort));

const built = process.argv.includes("--built");
const astro = join(dirname(createRequire(import.meta.url).resolve("astro/package.json")), "bin/astro.mjs");
const server = built
  ? spawn("bun", ["scripts/serve.mjs"], { stdio: "inherit", env: { ...process.env, SERVER_PORT: port, HOST: "127.0.0.1" } })
  : spawn(process.execPath, [astro, "dev", "--ignore-lock", "--port", port], { stdio: "inherit", env: process.env });
process.stdout.write(`Karmancos ID ${issuer}\nApp de ejemplo ${demoOrigin}\n`);

async function stop() {
  server.kill();
  demoServer.close();
  await mongo.stop();
  process.exit();
}
server.once("exit", () => void stop());
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
