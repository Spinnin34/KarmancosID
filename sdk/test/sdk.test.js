import assert from "node:assert/strict";
import test from "node:test";
import { completePopup, createKarmancosID } from "../index.js";

const originalWindow = globalThis.window;
const originalSessionStorage = globalThis.sessionStorage;

test.afterEach(() => {
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
  if (originalSessionStorage === undefined) delete globalThis.sessionStorage;
  else globalThis.sessionStorage = originalSessionStorage;
});

test("SDK only creates callbacks on the current application origin", () => {
  globalThis.window = { location: { origin: "https://app.example.test" } };
  assert.throws(() => createKarmancosID({
    issuer: "https://id.example.test",
    clientId: "client-1",
    redirectUri: "https://attacker.example/callback",
  }), /pertenecer al origen/);
});

test("redirect callback rejects a state without a stored PKCE transaction", async () => {
  const storage = { getItem: () => null, removeItem() {} };
  globalThis.sessionStorage = storage;
  globalThis.window = {
    location: { origin: "https://app.example.test", href: "https://app.example.test/callback?state=missing&code=authorization-code" },
    sessionStorage: storage,
    history: { replaceState() {} },
  };
  const identity = createKarmancosID({
    issuer: "https://id.example.test",
    clientId: "client-1",
    redirectUri: "https://app.example.test/callback",
  });
  await assert.rejects(identity.completeRedirect(), /caducado o no coincide/);
});

test("popup callback does nothing outside a popup window", () => {
  globalThis.window = { location: { href: "https://app.example.test/callback?code=x&state=y" }, opener: null };
  assert.equal(completePopup(), false);
});

const issuer = "https://id.example.test";
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A provider reduced to what renewing needs, with a real signature so the SDK checks it for real. */
async function provider(t) {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...await crypto.subtle.exportKey("jwk", publicKey), kid: "k1", use: "sig" };
  const state = { renewals: 0, answer: "ok", revoked: [], userInfoTokens: [] };
  const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (input, init) => {
    const path = new URL(input).pathname;
    if (path === "/.well-known/openid-configuration") return answer({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`, revocation_endpoint: `${issuer}/revoke`, end_session_endpoint: `${issuer}/logout` });
    if (path === "/jwks") return answer({ keys: [jwk] });
    if (path === "/revoke") { state.revoked.push(init.body.get("token")); return new Response(null); }
    if (path === "/userinfo") {
      const token = init.headers.Authorization.slice(7);
      state.userInfoTokens.push(token);
      return token.startsWith("access-") ? answer({ sub: "person" }) : answer({ error: "invalid_token" }, 401);
    }
    if (state.answer === "offline") throw new TypeError("Failed to fetch");
    if (state.answer === "down") return new Response("Bad gateway", { status: 502 });
    if (state.answer === "invalid") return answer({ error: "invalid_grant" }, 400);
    const count = ++state.renewals;
    const now = Math.floor(Date.now() / 1000);
    const body = `${encode({ alg: "RS256", kid: "k1" })}.${encode({ iss: issuer, aud: "client-1", sub: "person", iat: now, exp: now + 3600 })}`;
    const signature = Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(body))).toString("base64url");
    return answer({ access_token: `access-${count}`, refresh_token: `refresh-${count}`, id_token: `${body}.${signature}`, token_type: "Bearer", expires_in: 3600, scope: "openid" });
  };
  return state;
}

function page({ expiresAt, accessToken = "old" } = {}) {
  const values = new Map();
  const localStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  const key = `karmancos-id:session:${issuer}:client-1`;
  if (expiresAt) values.set(key, JSON.stringify({ user: { sub: "person" }, tokens: { access_token: accessToken, refresh_token: "refresh-0", id_token: "id", token_type: "Bearer", expires_in: 3600, expires_at: expiresAt, scope: "openid" } }));
  globalThis.window = { location: { origin: "https://app.example.test" }, localStorage, addEventListener() {}, removeEventListener() {} };
  const open = (storage = "local") => createKarmancosID({ issuer, clientId: "client-1", redirectUri: "https://app.example.test/callback", storage });
  return { open, saved: () => JSON.parse(values.get(key) ?? "null") };
}

test("a saved session is restored after a reload, and renewed once however many ask", async (t) => {
  const state = await provider(t);
  const { open, saved } = page({ expiresAt: Date.now() - 1000 });
  const identity = open();
  const session = await identity.restore();
  assert.equal(session.accessToken, "access-1");
  assert.equal(saved().tokens.refresh_token, "refresh-1");
  assert.equal(JSON.stringify(session).includes("refresh-1"), false, "the refresh token is not handed to the app");
  assert.equal(await identity.getAccessToken(session), "access-1");

  const again = page({ expiresAt: Date.now() - 1000 }).open();
  const old = await (async () => { state.answer = "down"; const kept = await again.restore(); state.answer = "ok"; return kept; })();
  assert.equal(old.accessToken, "old", "a server restarting is not a sign-out");
  const before = state.renewals;
  const tokens = await Promise.all([1, 2, 3].map(() => again.getAccessToken(old)));
  assert.equal(new Set(tokens).size, 1);
  assert.equal(state.renewals, before + 1);
  assert.equal(await again.getAccessToken(old), tokens[0], "the session the app kept leads to the new tokens");
});

test("only the provider's refusal ends the session", async (t) => {
  const state = await provider(t);
  for (const failure of ["offline", "down"]) {
    state.answer = failure;
    const { open, saved } = page({ expiresAt: Date.now() - 1000 });
    assert.equal((await open().restore()).user.sub, "person", failure);
    assert.ok(saved(), failure);
  }
  state.answer = "invalid";
  const { open, saved } = page({ expiresAt: Date.now() - 1000 });
  const identity = open();
  const seen = [];
  identity.onSessionChange((session) => seen.push(session));
  assert.equal(await identity.restore(), null);
  assert.equal(saved(), null);
  assert.deepEqual(seen, [null]);
  assert.equal(await page().open().restore(), null);
});

test("a token refused before its time is renewed and the request repeated", async (t) => {
  const state = await provider(t);
  const identity = page({ expiresAt: Date.now() + 3_000_000, accessToken: "revoked" }).open();
  const session = await identity.restore();
  assert.equal(session.accessToken, "revoked");
  assert.equal((await identity.userInfo(session)).sub, "person");
  assert.deepEqual(state.userInfoTokens, ["revoked", "access-1"]);
});

test("signing out revokes the refresh token and forgets the session", async (t) => {
  const state = await provider(t);
  const { open, saved } = page({ expiresAt: Date.now() + 3_000_000 });
  const identity = open();
  await identity.signOut(await identity.restore());
  assert.deepEqual(state.revoked, ["refresh-0"]);
  assert.equal(saved(), null);
  assert.equal(await identity.restore(), null);
});

test("the copy served by Karmancos ID matches the package", async () => {
  const { readFile } = await import("node:fs/promises");
  const [source, served] = await Promise.all([
    readFile(new URL("../index.js", import.meta.url), "utf8"), readFile(new URL("../../web/public/sdk/v1.js", import.meta.url), "utf8"),
  ]);
  assert.equal(served.replaceAll("\r\n", "\n"), source.replaceAll("\r\n", "\n"));
});
