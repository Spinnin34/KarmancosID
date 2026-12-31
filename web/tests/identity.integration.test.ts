import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID, createHash, createHmac } from "node:crypto";
import { after, test } from "node:test";
import bcrypt from "bcryptjs";
import { MongoMemoryServer } from "mongodb-memory-server";

const testDatabaseName = `karmancosid_ci_${randomUUID().replaceAll("-", "")}`;
let memoryMongo: MongoMemoryServer | undefined;

if (!process.env.MONGODB_URI) {
  memoryMongo = await MongoMemoryServer.create({ instance: { dbName: testDatabaseName } });
  process.env.MONGODB_URI = memoryMongo.getUri();
}
const databaseAvailable = true;

if (databaseAvailable) {
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privatePem = keys.privateKey.export({ type: "pkcs8", format: "pem" });
  const publicPem = keys.publicKey.export({ type: "spki", format: "pem" });
  process.env.MONGODB_DATABASE = testDatabaseName;
  process.env.KARMANCOS_ISSUER = "https://id.example.test";
  process.env.PUBLIC_IDENTITY_ISSUER = "https://id.example.test";
  process.env.KARMANCOS_SUBJECT_HMAC_SECRET = "ci-only-subject-secret-with-at-least-32-characters";
  process.env.KARMANCOS_PRIVATE_KEY_PEM_B64 = Buffer.from(privatePem).toString("base64");
  process.env.KARMANCOS_PUBLIC_KEY_PEM_B64 = Buffer.from(publicPem).toString("base64");
  process.env.KARMANCOS_MFA_ENCRYPTION_KEY_B64 = Buffer.alloc(32, 11).toString("base64");
  process.env.KARMANCOS_SECURE_COOKIES = "false";
  process.env.KARMANCOS_BOOTSTRAP_ADMIN_EMAIL = "admin@example.test";
  process.env.KARMANCOS_BOOTSTRAP_ADMIN_PASSWORD = "test-only-admin-password-2026";
}

const issuerOrigin = "https://id.example.test";
const { passwordProblem } = await import("../src/server/identity/password-policy");
const { handleIdentityRequest } = await import("../src/server/identity/handler");
const { getStore, closeStore } = await import("../src/server/identity/storage");
const { totpForStep } = await import("../src/server/identity/totp");
const { sessionKey } = await import("../src/server/identity/session");
const { pairwiseSubject } = await import("../src/server/identity/security");

type CookieJar = Map<string, string>;
type RequestOptions = {
  method?: string;
  body?: Record<string, unknown> | URLSearchParams;
  origin?: string;
  userAgent?: string;
  ip?: string;
};

async function call(jar: CookieJar, path: string, options: RequestOptions = {}) {
  const method = options.method ?? "GET";
  const headers = new Headers();
  if (jar.size) headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
  if (options.userAgent) headers.set("user-agent", options.userAgent);
  if (options.ip) headers.set("x-real-ip", options.ip);
  if (options.origin) headers.set("origin", options.origin);
  else if (!new Set(["GET", "HEAD"]).has(method)) headers.set("origin", issuerOrigin);
  if (options.body instanceof URLSearchParams) {
    headers.set("content-type", "application/x-www-form-urlencoded");
  } else if (options.body) {
    headers.set("content-type", "application/json");
  }
  if (!new Set(["GET", "HEAD", "OPTIONS"]).has(method) && jar.has("XSRF-TOKEN")) {
    headers.set("x-xsrf-token", jar.get("XSRF-TOKEN")!);
  }
  const body = options.body instanceof URLSearchParams ? options.body.toString()
    : options.body ? JSON.stringify(options.body) : undefined;
  const response = await handleIdentityRequest(new Request(new URL(path, issuerOrigin), { method, headers, body }));
  for (const value of response.headers.getSetCookie()) {
    const pair = value.split(";", 1)[0];
    const separator = pair.indexOf("=");
    if (separator > 0) jar.set(pair.slice(0, separator), pair.slice(separator + 1));
  }
  return response;
}

async function json(response: Response) {
  return await response.json() as Record<string, unknown>;
}

async function initializeCsrf(jar: CookieJar) {
  const response = await call(jar, "/api/auth/csrf");
  assert.equal(response.status, 200);
  assert.ok(jar.get("XSRF-TOKEN"));
}

test("registration, CSRF, admin MFA, recovery, OIDC and PKCE work together", { skip: !databaseAvailable }, async () => {
  const userJar: CookieJar = new Map();
  await initializeCsrf(userJar);
  const legacyPassword = "legacy-account-password-2026";
  await (await getStore()).collections.users.insertOne({
    _id: "legacy-user-1",
    email: "legacy@example.test",
    username: "legacy-user",
    firstName: "Legacy",
    lastName: "Account",
    secondLastName: "",
    displayName: "Legacy Account",
    passwordHash: await bcrypt.hash(legacyPassword, 12),
    role: "USER",
    active: true,
    emailVerified: true,
    createdAt: new Date(),
  });
  const legacyUserJar: CookieJar = new Map();
  await initializeCsrf(legacyUserJar);
  const legacyLogin = await call(legacyUserJar, "/api/auth/login", {
    method: "POST", body: { identifier: "legacy-user", password: legacyPassword },
  });
  assert.equal(legacyLogin.status, 200);
  assert.equal((await json(await call(legacyUserJar, "/api/auth/me"))).emailVerified, true);

  const email = `user-${randomUUID().replaceAll("-", "").slice(0, 12)}@example.test`;
  const registration = await call(userJar, "/api/auth/register", {
    method: "POST",
    body: { username: email.split("@")[0], firstName: "Test", lastName: "User", email, password: "Test-user-password-2026" },
  });
  assert.equal(registration.status, 201, await registration.clone().text());
  const user = await (await getStore()).collections.users.findOne({ email });
  assert.ok(user);
  assert.equal(user.emailVerified, false);

  assert.equal((await call(userJar, "/api/auth/verify-email")).status, 404);
  assert.equal((await call(userJar, "/api/auth/password/reset")).status, 404);

  const userLogin = await call(userJar, "/api/auth/login", {
    method: "POST", body: { identifier: email, password: "Test-user-password-2026" },
  });
  assert.equal(userLogin.status, 200);
  assert.equal((await json(userLogin)).next, "/cuenta");
  assert.equal((await call(userJar, "/api/auth/me")).status, 200);

  const adminJar: CookieJar = new Map();
  await initializeCsrf(adminJar);
  const adminLogin = await call(adminJar, "/api/auth/login", {
    method: "POST", body: { identifier: "admin@example.test", password: "test-only-admin-password-2026" },
  });
  assert.equal(adminLogin.status, 200);
  assert.equal((await json(adminLogin)).requiresMfaSetup, true);
  assert.equal((await call(adminJar, "/api/admin/overview")).status, 403);

  const setup = await call(adminJar, "/api/auth/mfa/setup");
  assert.equal(setup.status, 200);
  const setupDetails = await json(setup);
  const setupCode = totpForStep(String(setupDetails.secret), Math.floor(Date.now() / 30_000));
  const enableMfa = await call(adminJar, "/api/auth/mfa/setup/verify", { method: "POST", body: { code: setupCode } });
  assert.equal(enableMfa.status, 200);
  const recoveryCodes = (await json(enableMfa)).recoveryCodes as string[];
  assert.equal(recoveryCodes.length, 10);
  assert.equal((await call(adminJar, "/api/admin/overview")).status, 200);

  const admin = await (await getStore()).collections.users.findOne({ email: "admin@example.test" });
  assert.ok(admin);
  const adminSession = await (await getStore()).collections.sessions.findOne({ _id: sessionKey(adminJar.get("KARMANCOSID")!) });
  assert.equal(adminJar.get("XSRF-TOKEN"), adminSession?.csrfToken);
  const selfRecovery = await call(adminJar, `/api/admin/users/${admin._id}/recovery-code`, { method: "POST" });
  assert.equal(selfRecovery.status, 409, await selfRecovery.clone().text());

  const signout = await call(adminJar, "/api/auth/logout", { method: "POST" });
  assert.equal(signout.status, 204);
  await initializeCsrf(adminJar);
  const secondLogin = await call(adminJar, "/api/auth/login", {
    method: "POST", body: { identifier: "admin@example.test", password: "test-only-admin-password-2026" },
  });
  assert.equal((await json(secondLogin)).requiresMfa, true);
  const verifyRecovery = await call(adminJar, "/api/auth/mfa/verify", { method: "POST", body: { code: recoveryCodes[0] } });
  assert.equal(verifyRecovery.status, 200);
  const reuseRecovery = await call(adminJar, "/api/auth/mfa/verify", { method: "POST", body: { code: recoveryCodes[0] } });
  assert.equal(reuseRecovery.status, 401);
  assert.equal((await call(adminJar, "/api/admin/overview")).status, 200);

  const createClient = await call(adminJar, "/api/admin/clients", {
    method: "POST",
    body: {
      name: "Test client",
      clientType: "public",
      redirectUris: ["https://client.example.test/callback"],
      postLogoutRedirectUris: [],
      allowedOrigins: ["https://client.example.test"],
    },
  });
  assert.equal(createClient.status, 201);
  assert.equal(typeof (await json(createClient)).clientId, "string");

  await (await getStore()).collections.clients.insertOne({
    _id: "legacy-client-record",
    clientId: "kmc_legacy_001",
    clientName: "Legacy client",
    clientAuthenticationMethods: ["none"],
    authorizationGrantTypes: ["authorization_code"],
    redirectUris: ["https://client.example.test/callback"],
    postLogoutRedirectUris: [],
    allowedOrigins: ["https://client.example.test"],
    scopes: ["openid", "profile", "email"],
    requireProofKey: true,
    requireAuthorizationConsent: true,
    accessTokenTimeToLive: "PT5M",
    refreshTokenTimeToLive: "P30D",
    reuseRefreshTokens: false,
    accessTokenFormat: "self-contained",
    clientIdIssuedAt: new Date(),
  });
  const legacyClient = await (await getStore()).collections.clients.findOne({ clientId: "kmc_legacy_001" });
  assert.ok(legacyClient);
  const legacyUser = await (await getStore()).collections.users.findOne({ _id: "legacy-user-1" });
  assert.ok(legacyUser);
  const expectedLegacySubject = createHmac("sha256", process.env.KARMANCOS_SUBJECT_HMAC_SECRET!)
    .update(`https://client.example.test\0legacy-user-1`)
    .digest("base64url");
  assert.equal(await pairwiseSubject(legacyUser, legacyClient), expectedLegacySubject);
  const clientId = legacyClient.clientId;
  const redirectUri = "https://client.example.test/callback";
  const verifier = "v".repeat(64);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomUUID();
  const nonce = randomUUID();
  const authorizeQuery = new URLSearchParams({
    response_type: "code", client_id: clientId, redirect_uri: redirectUri, scope: "openid profile email",
    state, nonce, code_challenge: challenge, code_challenge_method: "S256",
  });
  const authorize = await call(adminJar, `/oauth2/authorize?${authorizeQuery}`);
  assert.equal(authorize.status, 302);
  assert.ok(authorize.headers.get("location")?.startsWith("/consent?"));

  const consent = new URLSearchParams();
  consent.set("_csrf", adminJar.get("XSRF-TOKEN")!);
  consent.set("client_id", clientId);
  consent.set("state", state);
  consent.append("scope", "openid");
  consent.append("scope", "profile");
  consent.append("scope", "email");
  const approved = await call(adminJar, "/oauth2/authorize", { method: "POST", body: consent });
  assert.equal(approved.status, 302);
  const callback = new URL(approved.headers.get("location")!);
  assert.equal(callback.searchParams.get("state"), state);
  const authorizationCode = callback.searchParams.get("code");
  assert.ok(authorizationCode);

  const tokenRequest = (codeVerifier: string) => new URLSearchParams({
    grant_type: "authorization_code", client_id: clientId, code: authorizationCode!, redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });
  const invalidPkce = await call(new Map(), "/oauth2/token", {
    method: "POST", body: tokenRequest("x".repeat(64)), origin: "https://client.example.test",
  });
  assert.equal(invalidPkce.status, 400);
  const tokensResponse = await call(new Map(), "/oauth2/token", {
    method: "POST", body: tokenRequest(verifier), origin: "https://client.example.test",
  });
  assert.equal(tokensResponse.status, 200);
  const tokens = await json(tokensResponse);
  assert.equal(typeof tokens.access_token, "string");
  const idTokenClaims = JSON.parse(Buffer.from(String(tokens.id_token).split(".")[1], "base64url").toString("utf8"));
  assert.equal(idTokenClaims.nonce, nonce);
  assert.equal(idTokenClaims.email_verified, false);

  const userinfo = await call(new Map(), "/userinfo", { origin: "https://client.example.test" });
  assert.equal(userinfo.status, 401);
  const authorizedUserinfo = await handleIdentityRequest(new Request(`${issuerOrigin}/userinfo`, {
    headers: { authorization: `Bearer ${tokens.access_token}`, origin: "https://client.example.test" },
  }));
  assert.equal(authorizedUserinfo.status, 200);
  assert.equal((await json(authorizedUserinfo)).email_verified, false);

  const replayedCode = await call(new Map(), "/oauth2/token", {
    method: "POST", body: tokenRequest(verifier), origin: "https://client.example.test",
  });
  assert.equal(replayedCode.status, 400);
  const issuedRecovery = await call(adminJar, `/api/admin/users/${user._id}/recovery-code`, { method: "POST" });
  assert.equal(issuedRecovery.status, 201);
  const recoveryCode = (await json(issuedRecovery)).recoveryCode as string;
  const recoveryJar: CookieJar = new Map();
  await initializeCsrf(recoveryJar);
  const completeRecovery = await call(recoveryJar, "/api/auth/recovery/complete", {
    method: "POST", body: { recoveryCode, newPassword: "New-test-user-password-2026" },
  });
  assert.equal(completeRecovery.status, 200);
  assert.equal((await call(userJar, "/api/auth/me")).status, 401);
  await initializeCsrf(recoveryJar);
  const reusedAccountRecovery = await call(recoveryJar, "/api/auth/recovery/complete", {
    method: "POST", body: { recoveryCode, newPassword: "Another-test-password-2026" },
  });
  assert.equal(reusedAccountRecovery.status, 400);
  await initializeCsrf(userJar);
  const recoveredLogin = await call(userJar, "/api/auth/login", {
    method: "POST", body: { identifier: email, password: "New-test-user-password-2026" },
  });
  assert.equal(recoveredLogin.status, 200);

  // An administrator can set any password, however short, and it closes whatever was open.
  const setPassword = (jar: CookieJar, id: string, password: unknown) => call(jar, `/api/admin/users/${id}/password`, { method: "POST", body: { password } });
  const pendingRecovery = await call(adminJar, `/api/admin/users/${user._id}/recovery-code`, { method: "POST" });
  assert.equal(pendingRecovery.status, 201);
  const pendingCode = (await json(pendingRecovery)).recoveryCode as string;
  assert.equal((await setPassword(userJar, admin._id, "1")).status, 403);
  assert.equal((await setPassword(adminJar, admin._id, "1")).status, 409);
  assert.equal((await setPassword(adminJar, "nobody", "1")).status, 404);
  for (const unusable of ["", "   ", "x".repeat(129), 1234]) assert.equal((await setPassword(adminJar, user._id, unusable)).status, 400);
  assert.equal((await call(userJar, "/api/auth/me")).status, 200);
  assert.equal((await setPassword(adminJar, user._id, "1")).status, 204);
  assert.equal((await call(userJar, "/api/auth/me")).status, 401);
  await initializeCsrf(userJar);
  assert.equal((await call(userJar, "/api/auth/recovery/complete", {
    method: "POST", body: { recoveryCode: pendingCode, newPassword: "Yet-another-password-2026" },
  })).status, 400);
  await initializeCsrf(userJar);
  assert.equal((await call(userJar, "/api/auth/login", { method: "POST", body: { identifier: email, password: "New-test-user-password-2026" } })).status, 401);
  assert.equal((await call(userJar, "/api/auth/login", { method: "POST", body: { identifier: email, password: "1" } })).status, 200);
});


const clientOrigin = "https://client.example.test";
const clientCallback = `${clientOrigin}/callback`;
const codeVerifier = "v".repeat(64);

async function signUp(prefix: string, password = "A-long-sentence-for-tests-1") {
  const jar: CookieJar = new Map();
  await initializeCsrf(jar);
  // Every test signs up from the same address, which would soon reach the limit meant for real visitors.
  await (await getStore()).collections.rateLimits.deleteMany({});
  const username = `${prefix}-${randomUUID().slice(0, 8)}`;
  const response = await call(jar, "/api/auth/register", {
    method: "POST", body: { username, firstName: "Ana", lastName: "Prueba", email: `${username}@example.test`, password },
  });
  assert.equal(response.status, 201, await response.clone().text());
  const user = await (await getStore()).collections.users.findOne({ username });
  assert.ok(user);
  return { jar, user, username, password };
}

async function createTestClient(overrides: Record<string, unknown> = {}) {
  const { createClient } = await import("../src/server/identity/client-repository");
  return createClient({
    name: "App de prueba", clientType: "public", redirectUris: [clientCallback], allowedOrigins: [clientOrigin], postLogoutRedirectUris: [],
    scopes: ["openid", "profile", "email", "phone", "data", "data.shared"], ...overrides,
  });
}

function authorizePath(clientId: string, scope: string, extra: Record<string, string> = {}) {
  return `/oauth2/authorize?${new URLSearchParams({
    response_type: "code", client_id: clientId, redirect_uri: clientCallback, scope, state: "state-1", nonce: "nonce-1",
    code_challenge: createHash("sha256").update(codeVerifier).digest("base64url"), code_challenge_method: "S256", ...extra,
  })}`;
}

async function grantCode(jar: CookieJar, clientId: string, scope: string, accepted = scope) {
  let response = await call(jar, authorizePath(clientId, scope));
  if (response.headers.get("location")?.startsWith("/consent?")) {
    const form = new URLSearchParams({ _csrf: jar.get("XSRF-TOKEN")!, client_id: clientId, state: "state-1" });
    for (const item of accepted.split(" ")) form.append("scope", item);
    response = await call(jar, "/oauth2/authorize", { method: "POST", body: form });
  }
  const location = new URL(response.headers.get("location")!, issuerOrigin);
  assert.ok(location.searchParams.get("code"), location.href);
  return location;
}

async function tokenCall(body: Record<string, string>, secret?: { id: string; value: string }) {
  return handleIdentityRequest(new Request(`${issuerOrigin}/oauth2/token`, {
    method: "POST", body: new URLSearchParams(body).toString(),
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...(secret ? { authorization: `Basic ${Buffer.from(`${secret.id}:${secret.value}`).toString("base64")}` } : {}),
    },
  }));
}

async function tokensFor(jar: CookieJar, client: { clientId: string }, scope: string, accepted = scope) {
  const callback = await grantCode(jar, client.clientId, scope, accepted);
  const code = callback.searchParams.get("code")!;
  const response = await tokenCall({ grant_type: "authorization_code", client_id: client.clientId, code, redirect_uri: clientCallback, code_verifier: codeVerifier });
  assert.equal(response.status, 200, await response.clone().text());
  return { ...(await json(response)) as { access_token: string; id_token: string; scope: string; refresh_token?: string }, code, callback };
}

function api(token: string, path: string, options: { method?: string; body?: unknown; origin?: string } = {}) {
  return handleIdentityRequest(new Request(`${issuerOrigin}${path}`, {
    method: options.method ?? "GET", body: options.body === undefined ? undefined : JSON.stringify(options.body),
    headers: { authorization: `Bearer ${token}`, ...(options.origin ? { origin: options.origin } : {}) },
  }));
}

test("a stored session id is a hash and cannot be used as a cookie", async () => {
  const { jar } = await signUp("hash");
  const sid = jar.get("KARMANCOSID")!;
  const { collections } = await getStore();
  assert.equal(await collections.sessions.findOne({ _id: sid }), null);
  assert.ok(await collections.sessions.findOne({ _id: sessionKey(sid) }));
  assert.equal((await call(new Map([["KARMANCOSID", sessionKey(sid)]]), "/api/auth/me")).status, 401);
});

test("sessions created before hashing keep working and are upgraded", async () => {
  const { jar } = await signUp("legacy-session");
  const { collections } = await getStore();
  const { _id, version: _version, ...rest } = (await collections.sessions.findOne({ _id: sessionKey(jar.get("KARMANCOSID")!) }))!;
  await collections.sessions.deleteOne({ _id });
  await collections.sessions.insertOne({ _id: "legacy-raw-sid", ...rest });
  assert.equal((await call(new Map([["KARMANCOSID", "legacy-raw-sid"]]), "/api/auth/me")).status, 200);
  assert.equal(await collections.sessions.findOne({ _id: "legacy-raw-sid" }), null);
  assert.ok(await collections.sessions.findOne({ _id: sessionKey("legacy-raw-sid") }));
});

test("registration signs the person in and returns them to the app that asked", async () => {
  const { client } = await createTestClient();
  const jar: CookieJar = new Map();
  const start = await call(jar, authorizePath(client.clientId, "openid", { display: "popup" }));
  assert.equal(start.headers.get("location"), "/login");
  assert.equal((await json(await call(jar, "/api/auth/continue"))).display, "popup");
  const username = `pop-${randomUUID().slice(0, 8)}`;
  const response = await call(jar, "/api/auth/register", { method: "POST", body: {
    username, firstName: "Ana", lastName: "Prueba", email: `${username}@example.test`, password: "A-long-sentence-for-tests-1", continueAuthorization: true,
  } });
  assert.match(String((await json(response)).next), /^\/oauth2\/authorize\?.*display=popup/);
});

test("passwords need eight characters, mixed case and a number, and cannot be obvious", async () => {
  const identity = { username: "marianaperez", email: "m@example.test" };
  for (const password of ["Short1a", "nouppercase47", "NOLOWERCASE47", "NoNumbersHere", "Aaaaaaaa1", "Password123456", "Marianaperez-1"]) {
    assert.ok(passwordProblem(password, identity), password);
  }
  assert.equal(passwordProblem("Girasol7", identity), null);

  const jar: CookieJar = new Map();
  await initializeCsrf(jar);
  const response = await call(jar, "/api/auth/register", { method: "POST", body: {
    username: "marianaperez", firstName: "M", lastName: "P", email: "m@example.test", password: "nouppercase47",
  } });
  assert.equal(response.status, 400);
});

test("turning a permission down is remembered, and cancelling returns access_denied", async () => {
  const { jar } = await signUp("consent");
  const { client } = await createTestClient();
  const first = await tokensFor(jar, client, "openid profile email", "openid profile");
  assert.equal(first.scope, "openid profile");
  assert.equal(first.callback.searchParams.get("iss"), issuerOrigin);
  const second = await call(jar, authorizePath(client.clientId, "openid profile email"));
  assert.ok(new URL(second.headers.get("location")!, issuerOrigin).searchParams.get("code"), "must not ask again");

  const other = await createTestClient();
  await call(jar, authorizePath(other.client.clientId, "openid profile"));
  const denied = await call(jar, "/oauth2/authorize", { method: "POST", body: new URLSearchParams({
    _csrf: jar.get("XSRF-TOKEN")!, client_id: other.client.clientId, state: "state-1", decision: "deny",
  }) });
  assert.equal(new URL(denied.headers.get("location")!).searchParams.get("error"), "access_denied");
});

test("auth_time is the sign-in time and max_age asks for a new one", async () => {
  const { jar } = await signUp("authtime");
  const { client } = await createTestClient();
  const signedInAt = new Date(Date.now() - 60 * 60_000);
  const { collections } = await getStore();
  await collections.sessions.updateOne({ _id: sessionKey(jar.get("KARMANCOSID")!) }, { $set: { authenticatedAt: signedInAt } });
  const tokens = await tokensFor(jar, client, "openid");
  const claims = JSON.parse(Buffer.from(tokens.id_token.split(".")[1], "base64url").toString());
  assert.equal(claims.auth_time, Math.floor(signedInAt.getTime() / 1000));
  assert.equal((await call(jar, authorizePath(client.clientId, "openid", { max_age: "300" }))).headers.get("location"), "/login");
  const silent = await call(jar, authorizePath(client.clientId, "openid", { max_age: "300", prompt: "none" }));
  assert.equal(new URL(silent.headers.get("location")!).searchParams.get("error"), "login_required");
});

test("replaying a code revokes the tokens it produced", async () => {
  const { jar } = await signUp("replay");
  const { client } = await createTestClient();
  const tokens = await tokensFor(jar, client, "openid profile");
  assert.equal((await api(tokens.access_token, "/userinfo")).status, 200);
  const replay = await tokenCall({ grant_type: "authorization_code", client_id: client.clientId, code: tokens.code, redirect_uri: clientCallback, code_verifier: codeVerifier });
  assert.equal(replay.status, 400);
  assert.equal((await api(tokens.access_token, "/userinfo")).status, 401);
});

test("a quick retry renews again, and reusing a rotated refresh token later closes the whole grant", async () => {
  const { jar } = await signUp("refresh");
  const { client, secret } = await createTestClient({ clientType: "confidential" });
  const credentials = { id: client.clientId, value: secret! };
  const { searchParams } = await grantCode(jar, client.clientId, "openid");
  const first = await json(await tokenCall({ grant_type: "authorization_code", code: searchParams.get("code")!, redirect_uri: clientCallback, code_verifier: codeVerifier }, credentials));
  const refresh = (token: unknown) => tokenCall({ grant_type: "refresh_token", refresh_token: String(token) }, credentials);
  const second = await json(await refresh(first.refresh_token));
  assert.ok(second.refresh_token);

  const retry = await refresh(first.refresh_token);
  assert.equal(retry.status, 200, "two tabs renewing at once must not sign the person out");
  const { collections } = await getStore();
  const { sha256 } = await import("../src/server/identity/security");
  assert.ok(await collections.authorizations.findOne({ _id: sha256(String(second.refresh_token)) }), "a quick retry is not theft");
  await collections.authorizations.updateOne({ _id: sha256(String(first.refresh_token)) }, { $set: { consumedAt: new Date(Date.now() - 60_000) } });
  assert.equal((await refresh(first.refresh_token)).status, 400);
  assert.equal((await refresh(second.refresh_token)).status, 400, "the newest token of the family must be revoked");
  assert.equal((await refresh((await json(retry)).refresh_token)).status, 400);
});

const claimsOf = (token: unknown) => JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8")) as Record<string, unknown>;

async function signInAgain(person: { username: string; password: string }) {
  const jar: CookieJar = new Map();
  await initializeCsrf(jar);
  assert.equal((await call(jar, "/api/auth/login", { method: "POST", body: { identifier: person.username, password: person.password } })).status, 200);
  return jar;
}

test("browser apps can renew their session, and tokens last an hour", async () => {
  const { jar } = await signUp("renew");
  const { client } = await createTestClient();
  const first = await tokensFor(jar, client, "openid profile offline_access", "openid profile");
  assert.equal(first.scope, "openid profile", "offline_access is accepted and adds nothing");
  const claims = claimsOf(first.id_token);
  assert.equal(Number(claims.exp) - Number(claims.iat), 3600);
  const response = await tokenCall({ grant_type: "refresh_token", client_id: client.clientId, refresh_token: first.refresh_token! });
  assert.equal(response.status, 200, await response.clone().text());
  const renewed = await json(response);
  assert.equal(claimsOf(renewed.id_token).sub, claims.sub);
  assert.equal(claimsOf(renewed.id_token).sid, claims.sid);
  assert.equal((await api(String(renewed.access_token), "/userinfo")).status, 200);
  const { sha256 } = await import("../src/server/identity/security");
  const stored = await (await getStore()).collections.authorizations.findOne({ _id: sha256(String(renewed.refresh_token)) });
  assert.ok(stored?.expiresAt && stored.expiresAt.getTime() > Date.now() + 80 * 24 * 60 * 60_000);
});

test("apps with a secret can send it in the body, and only they can", async () => {
  const { jar } = await signUp("secret-post");
  const { client, secret } = await createTestClient({ clientType: "confidential" });
  const exchange = async (extra: Record<string, string>) => {
    const code = (await grantCode(jar, client.clientId, "openid")).searchParams.get("code")!;
    return (await tokenCall({ grant_type: "authorization_code", client_id: client.clientId, code, redirect_uri: clientCallback, code_verifier: codeVerifier, ...extra })).status;
  };
  assert.equal(await exchange({ client_secret: secret! }), 200);
  assert.equal(await exchange({ client_secret: "wrong" }), 401);
  assert.equal(await exchange({}), 401);
  const open = await createTestClient();
  assert.equal((await tokenCall({ grant_type: "refresh_token", client_id: open.client.clientId, client_secret: "x", refresh_token: "x" })).status, 401);
});

test("signing out on one device leaves the apps of the others open", async () => {
  const person = await signUp("devices");
  const { client } = await createTestClient();
  const laptop = await tokensFor(person.jar, client, "openid");
  const phoneJar = await signInAgain(person);
  const phone = await tokensFor(phoneJar, client, "openid");
  assert.notEqual(claimsOf(laptop.id_token).sid, claimsOf(phone.id_token).sid);

  assert.equal((await call(phoneJar, "/api/auth/logout", { method: "POST" })).status, 204);
  assert.equal((await api(phone.access_token, "/userinfo")).status, 401);
  assert.equal((await tokenCall({ grant_type: "refresh_token", client_id: client.clientId, refresh_token: phone.refresh_token! })).status, 400);
  assert.equal((await api(laptop.access_token, "/userinfo")).status, 200);
  assert.equal((await call(person.jar, "/api/auth/me")).status, 200);

  // Closing a device from the account takes its apps with it; that is what a lost phone needs.
  const lostJar = await signInAgain(person);
  const lost = await tokensFor(lostJar, client, "openid");
  assert.equal((await call(person.jar, "/api/account/sessions/revoke-others", { method: "POST" })).status, 200);
  assert.equal((await call(lostJar, "/api/auth/me")).status, 401);
  assert.equal((await api(lost.access_token, "/userinfo")).status, 401);
  assert.equal((await api(laptop.access_token, "/userinfo")).status, 200);
});

test("signing in again on the same device keeps its sid, and a session without one still closes everything", async () => {
  const person = await signUp("same-device");
  const { client } = await createTestClient();
  const before = await tokensFor(person.jar, client, "openid");
  assert.equal((await call(person.jar, "/api/auth/login", { method: "POST", body: { identifier: person.username, password: person.password } })).status, 200);
  const later = await tokensFor(person.jar, client, "openid");
  assert.equal(claimsOf(later.id_token).sid, claimsOf(before.id_token).sid);

  const oldJar = await signInAgain(person);
  const { collections } = await getStore();
  await collections.sessions.updateOne({ _id: sessionKey(oldJar.get("KARMANCOSID")!) }, { $unset: { publicId: "", connectedClients: "" } });
  const old = await tokensFor(oldJar, client, "openid");
  assert.equal(claimsOf(old.id_token).sid, undefined);
  assert.equal((await call(oldJar, "/api/auth/logout", { method: "POST" })).status, 204);
  assert.equal((await api(old.access_token, "/userinfo")).status, 401);
  assert.equal((await api(later.access_token, "/userinfo")).status, 401);
});

test("the sign-out page can return to the app that sent the person", async () => {
  const { jar } = await signUp("rp-logout");
  const { client } = await createTestClient({ postLogoutRedirectUris: [`${clientOrigin}/bye`] });
  const { id_token: hint } = await tokensFor(jar, client, "openid");
  const page = await call(jar, `/connect/logout?${new URLSearchParams({ id_token_hint: hint, post_logout_redirect_uri: `${clientOrigin}/bye` })}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy")!, /form-action 'self' https:\/\/client\.example\.test;/);
  assert.notEqual(page.headers.get("referrer-policy"), "no-referrer");
  const done = await call(jar, "/connect/logout", { method: "POST", body: new URLSearchParams({
    _csrf: jar.get("XSRF-TOKEN")!, client_id: client.clientId, post_logout_redirect_uri: `${clientOrigin}/bye`,
  }) });
  assert.equal(done.headers.get("location"), `${clientOrigin}/bye`);
});

test("editing the origins of an app keeps the identifier of its users", async () => {
  const { user } = await signUp("sector");
  const { client } = await createTestClient();
  const before = await pairwiseSubject(user, client);
  assert.equal(await pairwiseSubject(user, { ...client, allowedOrigins: ["https://another.example.test"] }), before);
});

test("account data stays private to each app unless it is shared, and the person can block it", async () => {
  const { jar, user } = await signUp("data");
  const writer = await createTestClient({ name: "Escritora" });
  const reader = await createTestClient({ name: "Lectora" });
  const write = (await tokensFor(jar, writer.client, "openid data")).access_token;
  const read = (await tokensFor(jar, reader.client, "openid data.shared")).access_token;

  const created = await api(write, "/api/v1/data/preferences", { method: "PUT", body: { value: { theme: "dark" }, visibility: "shared", label: "Preferencias" }, origin: clientOrigin });
  assert.equal(created.status, 201, await created.clone().text());
  assert.equal(created.headers.get("access-control-allow-origin"), clientOrigin);
  assert.equal((await api(write, "/api/v1/data/secret", { method: "PUT", body: { value: "only-mine" } })).status, 201);
  assert.deepEqual((await json(await api(write, "/api/v1/data/preferences"))).value, { theme: "dark" });

  const stored = await (await getStore()).collections.accountData.findOne({ userId: user._id, key: "secret" });
  assert.ok(stored && !stored.valueEncrypted.includes("only-mine"));

  const shared = await json(await api(read, "/api/v1/shared")) as { entries: { key: string; source: { name: string } }[] };
  assert.deepEqual(shared.entries.map((entry) => [entry.key, entry.source.name]), [["preferences", "Escritora"]]);
  assert.equal((await api(read, "/api/v1/data")).status, 403, "reading shared data does not open an app's own storage");
  assert.equal((await api(write, "/api/v1/shared")).status, 403);
  assert.equal((await api(write, "/api/v1/data/preferences", { method: "PUT", body: { value: 1, if_version: 9 } })).status, 409);
  assert.equal((await api(write, "/api/v1/data/big", { method: "PUT", body: { value: "x".repeat(70_000) } })).status, 413);
  assert.equal((await api("not-a-token", "/api/v1/data")).status, 401);

  const mine = await (await call(jar, "/api/account/data")).json() as { id: string; key: string; shared: boolean }[];
  const entry = mine.find((item) => item.key === "preferences")!;
  assert.equal((await call(jar, `/api/account/data/${entry.id}`, { method: "PATCH", body: { blocked: true } })).status, 204);
  assert.deepEqual((await json(await api(read, "/api/v1/shared"))).entries, []);

  const { jar: stranger } = await signUp("stranger");
  assert.equal((await call(stranger, `/api/account/data/${entry.id}`, { method: "DELETE" })).status, 404);
});

test("optional details reach an app only with their own permission, and pictures do not expose the account id", async () => {
  const { jar, user } = await signUp("details");
  const { client } = await createTestClient();
  assert.equal((await call(jar, "/api/account/details", { method: "PUT", body: { phone: "600000000" } })).status, 400);
  assert.equal((await call(jar, "/api/account/details", { method: "PUT", body: { phone: "+34 600 000 000", birthdate: "1999-02-30" } })).status, 400);
  assert.equal((await call(jar, "/api/account/details", { method: "PUT", body: { phone: "+34 600 000 000" } })).status, 200);
  await (await getStore()).collections.users.updateOne({ _id: user._id }, { $set: { profilePicture: Buffer.from("img"), profilePictureContentType: "image/png", profilePictureUpdatedAt: new Date() } });
  const basic = await json(await api((await tokensFor(jar, client, "openid profile")).access_token, "/userinfo"));
  assert.equal(basic.phone_number, undefined);
  assert.ok(!String(basic.picture).includes(user._id));
  assert.equal((await handleIdentityRequest(new Request(String(basic.picture)))).status, 200);
  const full = await json(await api((await tokensFor(jar, client, "openid phone")).access_token, "/userinfo"));
  assert.equal(full.phone_number, "+34600000000");
});

test("anyone can turn on a second factor, and sensitive changes need a recent sign-in", async () => {
  const { jar, username, password } = await signUp("mfa");
  const { collections } = await getStore();
  const age = () => collections.sessions.updateOne({ _id: sessionKey(jar.get("KARMANCOSID")!) }, { $set: { authenticatedAt: new Date(0) } });
  await age();
  assert.equal((await json(await call(jar, "/api/auth/mfa/setup"))).code, "reauthentication_required");
  assert.equal((await call(jar, "/api/auth/reauthenticate", { method: "POST", body: { password: "wrong-password" } })).status, 403);
  assert.equal((await call(jar, "/api/auth/reauthenticate", { method: "POST", body: { password } })).status, 204);
  const { secret } = await json(await call(jar, "/api/auth/mfa/setup"));
  const code = totpForStep(String(secret), Math.floor(Date.now() / 30_000));
  assert.equal((await call(jar, "/api/auth/mfa/setup/verify", { method: "POST", body: { code } })).status, 200);

  const other: CookieJar = new Map();
  await initializeCsrf(other);
  assert.equal((await json(await call(other, "/api/auth/login", { method: "POST", body: { identifier: username, password } }))).requiresMfa, true);
  assert.equal((await call(other, "/api/auth/me")).status, 403);
  const next = totpForStep(String(secret), Math.floor(Date.now() / 30_000) + 1);
  assert.equal((await call(other, "/api/auth/mfa/verify", { method: "POST", body: { code: next } })).status, 200);
  assert.equal((await call(other, "/api/auth/me")).status, 200);
  assert.equal((await call(jar, "/api/auth/mfa/disable", { method: "POST", body: {} })).status, 204);
});

test("changing only the name keeps the session; deleting the account removes everything", async () => {
  const { jar, user, username } = await signUp("delete");
  const { client } = await createTestClient();
  const { access_token: token } = await tokensFor(jar, client, "openid data");
  await api(token, "/api/v1/data/note", { method: "PUT", body: { value: "x" } });
  const rename = await call(jar, "/api/account/profile", { method: "PATCH", body: { username, email: user.email, firstName: "Nuevo", lastName: "Nombre" } });
  assert.equal(rename.status, 200);
  assert.equal((await json(await call(jar, "/api/auth/me"))).firstName, "Nuevo");
  const exported = await json(await call(jar, "/api/account/export", { method: "POST", body: {} }));
  assert.equal((exported.storedData as unknown[]).length, 1);
  assert.equal((await call(jar, "/api/account", { method: "DELETE", body: { confirmation: "otro" } })).status, 400);
  assert.equal((await call(jar, "/api/account", { method: "DELETE", body: { confirmation: username } })).status, 204);
  const { collections } = await getStore();
  assert.equal(await collections.users.countDocuments({ _id: user._id }), 0);
  assert.equal(await collections.accountData.countDocuments({ userId: user._id }), 0);
  assert.equal((await api(token, "/userinfo")).status, 401);
  const again = await call(await (async () => { const fresh: CookieJar = new Map(); await initializeCsrf(fresh); return fresh; })(), "/api/auth/register", {
    method: "POST", body: { username, firstName: "Otra", lastName: "Vez", email: user.email, password: "A-long-sentence-for-tests-1" },
  });
  assert.equal(again.status, 201, "the username and email are free again");
});

test("an approved request creates the client for its owner, and pausing it stops access", async () => {
  const developer = await signUp("dev");
  const request = await call(developer.jar, "/api/public/applications", { method: "POST", body: {
    name: "Mi app", contactEmail: "dev@example.test", description: "Una app de prueba", clientType: "confidential", redirectUris: [clientCallback], scopes: ["profile", "data"],
  } });
  assert.equal(request.status, 202);
  const { collections } = await getStore();
  const application = await collections.applications.findOne({ ownerId: developer.user._id });
  assert.ok(application);

  const admin = await signUp("boss");
  await collections.users.updateOne({ _id: admin.user._id }, { $set: { role: "ADMIN" } });
  await collections.sessions.updateOne({ _id: sessionKey(admin.jar.get("KARMANCOSID")!) }, { $set: { mfaVerifiedAt: new Date() } });
  const approved = await call(admin.jar, `/api/admin/applications/${application._id}`, { method: "PATCH", body: { status: "APPROVED" } });
  assert.equal(approved.status, 200, await approved.clone().text());

  const [integration] = await (await call(developer.jar, "/api/account/integrations")).json() as { id: string; clientId: string; status: string; scopes: string[] }[];
  assert.equal(integration.status, "ACTIVE");
  assert.deepEqual(integration.scopes, ["openid", "profile", "data"]);
  assert.equal(typeof (await json(await call(developer.jar, `/api/account/integrations/${integration.id}/secret`, { method: "POST", body: {} }))).secret, "string");
  assert.equal((await call(admin.jar, `/api/account/integrations/${integration.id}/secret`, { method: "POST", body: {} })).status, 404);

  assert.equal((await call(admin.jar, `/api/admin/clients/${integration.id}/status`, { method: "PATCH", body: { disabled: true } })).status, 204);
  assert.equal((await call(developer.jar, authorizePath(integration.clientId, "openid"))).status, 400);
});

test("browser apps can preflight UserInfo and the data API only from their registered origin", async () => {
  const { client } = await createTestClient();
  assert.ok(client);
  for (const path of ["/userinfo", "/oauth2/token", "/api/v1/data/x"]) {
    const ok = await call(new Map(), path, { method: "OPTIONS", origin: clientOrigin });
    assert.equal(ok.headers.get("access-control-allow-origin"), clientOrigin, path);
    assert.equal((await call(new Map(), path, { method: "OPTIONS", origin: "https://attacker.example" })).status, 403);
  }
});

after(async () => {
  if (!databaseAvailable) return;
  try {
    const store = await getStore();
    await store.db.dropDatabase();
  } finally {
    await closeStore();
    await memoryMongo?.stop();
  }
});

test("a migrated identity keeps its subject after the keys change and the app edits its addresses", async () => {
  const { reference, records, seal, subjectSector } = await import("../src/server/identity/continuity");
  const user = { _id: randomUUID() } as Parameters<typeof pairwiseSubject>[0];
  const client = { _id: randomUUID(), clientId: "kmc_migrated", redirectUris: ["https://app.example.test/callback"], allowedOrigins: ["https://app.example.test"] } as Parameters<typeof pairwiseSubject>[1];
  process.env.KARMANCOS_MIGRATION_KEY_B64 = randomBytes(32).toString("base64");
  process.env.KARMANCOS_CONTINUITY = "1";
  try {
    const id = reference("subject", user._id, subjectSector(client));
    await (await records()).insertOne({ _id: id, sealed: seal(id, "original-subject") });
    assert.equal(await pairwiseSubject(user, client), "original-subject");
    const edited = { ...client, sectorIdentifier: subjectSector(client), allowedOrigins: ["https://another.example.test"] };
    assert.equal(await pairwiseSubject(user, edited), "original-subject");
  } finally {
    delete process.env.KARMANCOS_CONTINUITY;
    delete process.env.KARMANCOS_MIGRATION_KEY_B64;
  }
});

test("a sign-in from an unfamiliar device raises one alert until its owner recognises it", async () => {
  const phone = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605 Version/19.0 Mobile/15E148 Safari/604.1";
  const laptop = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537 Chrome/140.0 Safari/537";
  const person = await signUp("aviso");
  const { collections } = await getStore();
  await collections.audit.updateMany({ actorEmail: person.user.email }, { $set: { device: "Chrome en Windows" } });
  const signIn = async (userAgent: string) => {
    const jar: CookieJar = new Map();
    await initializeCsrf(jar);
    assert.equal((await call(jar, "/api/auth/login", { method: "POST", userAgent, body: { identifier: person.username, password: person.password } })).status, 200);
    return jar;
  };
  const alerts = async (jar: CookieJar, userAgent: string) =>
    (await json(await call(jar, "/api/account/security", { userAgent }))).alerts as { id: string; device: string }[];

  const onLaptop = await signIn(laptop);
  assert.equal((await alerts(onLaptop, laptop)).length, 0);
  const onPhone = await signIn(phone);
  await signIn(phone);
  assert.equal((await alerts(onPhone, phone)).length, 0);
  const [alert, ...others] = await alerts(onLaptop, laptop);
  assert.equal(alert?.device, "Safari en iPhone");
  assert.equal(others.length, 0);

  const stranger = await signUp("ajena");
  assert.equal((await call(stranger.jar, `/api/account/alerts/${alert.id}`, { method: "DELETE" })).status, 404);
  assert.equal((await call(onLaptop, `/api/account/alerts/${alert.id}`, { method: "DELETE" })).status, 204);
  assert.equal((await alerts(onLaptop, laptop)).length, 0);
});

test("permissions of a connected app can be changed, and taking one away ends its tokens", async () => {
  const { client } = await createTestClient();
  const person = await signUp("permisos");
  await tokensFor(person.jar, client, "openid profile email", "openid profile");
  const { collections } = await getStore();
  const path = `/api/account/apps/${client._id}`;
  const app = async () => (await (await call(person.jar, "/api/account/apps")).json() as { scopes: string[]; declined: string[]; lastUsedAt: string }[])[0];
  const change = async (scopes: string[]) => (await call(person.jar, path, { method: "PATCH", body: { scopes } })).status;
  const tokens = () => collections.authorizations.countDocuments({ registeredClientId: client._id, userId: person.user._id });

  assert.deepEqual((await app())?.declined, ["email"]);
  assert.ok((await app())?.lastUsedAt);
  assert.equal(await change(["profile", "phone"]), 400, "the app never asked for the phone");
  assert.equal(await change(["profile", "email"]), 204);
  assert.ok(await tokens() > 0);
  assert.equal(await change(["email"]), 204);
  assert.equal(await tokens(), 0);
  assert.deepEqual([...(await app())?.scopes ?? []].sort(), ["email", "openid"]);
});

test("one address cannot lock an account, and correct passwords do not use up a shared connection", async () => {
  const { collections } = await getStore();
  await collections.rateLimits.deleteMany({});
  const person = await signUp("lockout");
  const attempt = async (password: string, ip: string) => {
    const jar: CookieJar = new Map();
    await initializeCsrf(jar);
    return (await call(jar, "/api/auth/login", { method: "POST", ip, body: { identifier: person.username, password } })).status;
  };
  const statuses: number[] = [];
  // Different addresses of one IPv6 network are the same attacker.
  for (let index = 0; index < 65; index++) statuses.push(await attempt("wrong", `2001:db8:1:2::${(index + 1).toString(16)}`));
  assert.equal(statuses.filter((status) => status === 401).length, 6);
  assert.equal(statuses.filter((status) => status === 429).length, 59);
  assert.equal(await attempt(person.password, "198.51.100.7"), 200, "the owner still gets in from elsewhere");

  // Many addresses against one account are still stopped.
  for (let index = 0; index < 54; index++) await attempt("wrong", `203.0.113.${index + 1}`);
  assert.equal(await attempt("wrong", "203.0.113.200"), 429);

  await collections.rateLimits.deleteMany({});
  for (let index = 0; index < 3; index++) assert.equal(await attempt(person.password, "198.51.100.8"), 200);
  const counts = (await collections.rateLimits.find({}).toArray()).map((bucket) => Number(bucket.requestCount)).sort();
  assert.deepEqual(counts, [0, 0, 3]);
  await collections.rateLimits.deleteMany({});
});

test("wrong client secrets are cheap to refuse, and limited for clients that only have a hash", async () => {
  const { collections } = await getStore();
  await collections.rateLimits.deleteMany({});
  const { client, secret } = await createTestClient({ clientType: "confidential" });
  const refresh = (value: string) => tokenCall({ grant_type: "refresh_token", refresh_token: "x" }, { id: client.clientId, value });
  const flood = await Promise.all(Array.from({ length: 100 }, () => refresh("wrong")));
  assert.ok(flood.every((response) => response.status === 401));
  assert.equal(await collections.rateLimits.countDocuments(), 0, "bcrypt was never needed");
  assert.equal((await refresh(secret!)).status, 400, "the secret is accepted and only the grant is wrong");

  await collections.clients.updateOne({ _id: client._id }, { $unset: { clientSecretEncrypted: "" } });
  assert.equal((await refresh(secret!)).status, 400);
  const limited = await Promise.all(Array.from({ length: 32 }, () => refresh("wrong")));
  assert.equal(limited.filter((response) => response.status === 401).length, 30);
  const refused = limited.find((response) => response.status === 429)!;
  assert.equal((await json(refused)).error, "temporarily_unavailable", "never invalid_grant, which would sign people out");
  await collections.rateLimits.deleteMany({});
});

test("password hashing turns a flood away and then recovers", async () => {
  const { bcryptHash } = await import("../src/server/identity/bcrypt-queue");
  const results = await Promise.allSettled(Array.from({ length: 40 }, () => bcryptHash("value", 4)));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 33);
  const failure = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
  assert.equal(failure.reason.status, 503);
  assert.match(await bcryptHash("value", 4), /^\$2/);
});

test("rate limits group IPv6 by network", async () => {
  const { clientNetwork } = await import("../src/server/identity/http");
  const network = (ip: string) => clientNetwork(new Request(issuerOrigin, { headers: { "x-real-ip": ip } }));
  assert.equal(network("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(network("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
  assert.equal(network("203.0.113.4"), "203.0.113.4");
  assert.notEqual(network("::ffff:203.0.113.4"), network("::ffff:203.0.113.5"));
});

test("a console session left open cannot change anything until its owner confirms who they are", async () => {
  const { collections } = await getStore();
  await collections.rateLimits.deleteMany({});
  const admin = await signUp("stale");
  const target = await signUp("victim");
  const { client } = await createTestClient({ clientType: "confidential" });
  await collections.users.updateOne({ _id: admin.user._id }, { $set: { role: "ADMIN" } });
  await collections.sessions.updateOne({ _id: sessionKey(admin.jar.get("KARMANCOSID")!) }, { $set: { mfaVerifiedAt: new Date(0), authenticatedAt: new Date(0) } });
  assert.equal((await call(admin.jar, "/api/admin/overview")).status, 200, "looking does not need it");
  const changes: [string, string, Record<string, unknown>][] = [
    ["POST", `/api/admin/users/${target.user._id}/recovery-code`, {}],
    ["PATCH", `/api/admin/users/${target.user._id}/access`, { role: "ADMIN" }],
    ["POST", `/api/admin/users/${target.user._id}/password`, { password: "1" }],
    ["PATCH", `/api/admin/users/${target.user._id}/profile`, {}],
    ["POST", "/api/admin/clients", {}],
    ["PATCH", `/api/admin/clients/${client._id}`, { redirectUris: ["https://attacker.example/callback"] }],
    ["POST", `/api/admin/clients/${client._id}/secret`, {}],
    ["DELETE", `/api/admin/clients/${client._id}`, {}],
  ];
  for (const [method, path, body] of changes) {
    const response = await call(admin.jar, path, { method, body });
    assert.equal(response.status, 403, path);
    assert.equal((await json(response)).code, "reauthentication_required", path);
  }
  assert.equal((await call(admin.jar, "/api/auth/reauthenticate", { method: "POST", body: { password: admin.password } })).status, 204);
  assert.equal((await call(admin.jar, `/api/admin/clients/${client._id}/secret`, { method: "POST", body: {} })).status, 200);
});

test("introspection gives the email only when it was granted", async () => {
  const { jar, user } = await signUp("introspect");
  const { client } = await createTestClient();
  const introspect = async (token: string) => json(await call(new Map(), "/oauth2/introspect", { method: "POST", body: new URLSearchParams({ client_id: client.clientId, token }) }));
  const without = await introspect((await tokensFor(jar, client, "openid email", "openid")).access_token);
  assert.equal(without.active, true);
  assert.ok(!JSON.stringify(without).includes(user.email));
  await call(jar, authorizePath(client.clientId, "openid email", { prompt: "consent" }));
  const form = new URLSearchParams({ _csrf: jar.get("XSRF-TOKEN")!, client_id: client.clientId, state: "state-1" });
  form.append("scope", "openid");
  form.append("scope", "email");
  assert.equal((await call(jar, "/oauth2/authorize", { method: "POST", body: form })).status, 302);
  const granted = await introspect((await tokensFor(jar, client, "openid email")).access_token);
  assert.equal(granted.username, user.email);
});

test("second factor codes are limited per account from any address, and recovery codes still work", async () => {
  const { collections } = await getStore();
  await collections.rateLimits.deleteMany({});
  const { jar, username, password } = await signUp("guess");
  const { secret } = await json(await call(jar, "/api/auth/mfa/setup"));
  const step = Math.floor(Date.now() / 30_000);
  const enabled = await json(await call(jar, "/api/auth/mfa/setup/verify", { method: "POST", body: { code: totpForStep(String(secret), step) } }));
  const [recoveryCode] = enabled.recoveryCodes as string[];
  const other: CookieJar = new Map();
  await initializeCsrf(other);
  await call(other, "/api/auth/login", { method: "POST", body: { identifier: username, password } });
  const valid = new Set([-1, 0, 1, 2, 3].map((offset) => totpForStep(String(secret), step + offset)));
  const wrong = ["000000", "111111", "222222", "333333", "444444", "555555"].find((code) => !valid.has(code))!;
  const verify = async (code: string, index: number) => (await call(other, "/api/auth/mfa/verify", { method: "POST", ip: `203.0.113.${index}`, body: { code } })).status;
  for (let index = 1; index <= 20; index++) assert.equal(await verify(wrong, index), 401);
  assert.equal(await verify(wrong, 21), 429);
  assert.equal(await verify(recoveryCode, 22), 200);
  await collections.rateLimits.deleteMany({});
});

test("a flood from one address stops before it reaches the database", async () => {
  const { collections } = await getStore();
  const ip = "198.51.100.99";
  const before = await collections.sessions.countDocuments();
  const statuses = await Promise.all(Array.from({ length: 320 }, async () => (await call(new Map(), "/api/auth/csrf", { ip })).status));
  assert.equal(statuses.filter((status) => status === 200).length, 300);
  assert.equal(statuses.filter((status) => status === 429).length, 20);
  assert.equal(await collections.sessions.countDocuments(), before + 300);

  const { withinFloodLimit } = await import("../src/server/identity/flood-gate");
  const request = new Request(issuerOrigin, { headers: { "x-real-ip": "198.51.100.98" } });
  assert.equal(withinFloodLimit(request, "test", 1), true);
  assert.equal(withinFloodLimit(request, "test", 1), false);
  assert.equal(withinFloodLimit(request, "test", 1, Date.now() + 11 * 60_000), true, "the count starts again");
});

test("indexes can be applied on every start, and one failure does not stop the rest", async () => {
  const { ensureIndexes } = await import("../scripts/indexes.mjs");
  const { db, collections } = await getStore();
  assert.deepEqual(await ensureIndexes(db), []);
  assert.deepEqual(await ensureIndexes(db), []);
  assert.ok((await collections.sessions.indexes()).some((index) => index.name === "ttl_identity_sessions" && index.expireAfterSeconds === 0));

  const broken = db.client.db(`${testDatabaseName}_dup`);
  await broken.collection("identity_users").insertMany([{ email: "same@example.test", username: "a" }, { email: "same@example.test", username: "b" }]);
  assert.deepEqual(await ensureIndexes(broken), ["identity_users (DuplicateKey)"]);
  assert.ok((await broken.collection("identity_sessions").indexes()).some((index) => index.name === "ttl_identity_sessions"));
  await broken.dropDatabase();
});
