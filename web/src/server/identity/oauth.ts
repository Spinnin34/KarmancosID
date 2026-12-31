import { createHash } from "node:crypto";
import { decodeJwt } from "jose";
import { TOKEN_LIFETIME_SECONDS, randomToken, sha256, getIssuer, signAccessToken, signIdToken, signingJwks, verifyAccessToken, verifyIdTokenHint, normalizeEmail, secureEqual } from "./security";
import { authenticateAccessToken, corsHeaders } from "./access-token";
import { isAuthorizationRequestCurrent } from "./auth-flow";
import { detailClaims, identityClaims } from "./claims";
import { getStore } from "./storage";
import { addSessionCookies, clearAuthCookies, lastAuthentication, loadSession, needsSecondFactor, requireAuthenticated, requireCsrf, saveSession } from "./session";
import { compareClientSecret, consentId, getClientByClientId } from "./client-repository";
import { logAudit } from "./operations";
import { logoutIdentitySession } from "./logout";
import { empty, json, readForm } from "./http";
import { HttpError, type AuthorizationRequest, type IdentityUser, type OAuthClient } from "./types";

const AUTH_CODE_SECONDS = 5 * 60;
/** Browser apps keep the token within reach of the page, so an unused one runs out; each renewal starts the count again. */
const PUBLIC_REFRESH_TOKEN_MS = 90 * 24 * 60 * 60_000;
const CONSUMED_REFRESH_TOKEN_MS = 30 * 24 * 60 * 60_000;
const REFRESH_RETRY_GRACE_MS = 60_000;

export async function oauthEndpoint(request: Request, path: string): Promise<Response | null> {
  const method = request.method.toUpperCase();

  if (path === "/oauth2/authorize" && method === "GET") return authorize(request);
  if (path === "/oauth2/authorize" && method === "POST") return acceptConsent(request);
  if (path === "/oauth2/jwks" && method === "GET") {
    const jwk = await signingJwks();
    return json({ keys: [jwk] }, 200, {
      "Cache-Control": "public, max-age=300, s-maxage=300",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET",
    });
  }
  if (method === "OPTIONS" && (["/oauth2/token", "/oauth2/revoke", "/oauth2/introspect", "/userinfo"].includes(path) || path.startsWith("/api/v1/"))) return preflight(request);
  if (path === "/oauth2/token" && method === "POST") return token(request);
  if (path === "/oauth2/revoke" && method === "POST") return revoke(request);
  if (path === "/oauth2/introspect" && method === "POST") return introspect(request);
  if (path === "/userinfo" && (method === "GET" || method === "POST")) return userinfo(request);
  if (path === "/connect/logout" && (method === "GET" || method === "POST")) return logout(request);
  return null;
}

async function authorize(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const params = url.searchParams;
  const clientId = params.get("client_id") || "";
  const redirectUri = params.get("redirect_uri") || "";
  const responseType = params.get("response_type") || "";
  const state = params.get("state") || "";
  // Libraries ask for `offline_access` to get a refresh token. Every app gets one here, so it is accepted and grants nothing.
  const scopes = [...new Set((params.get("scope") || "").split(/\s+/).filter((scope) => scope && scope !== "offline_access"))];
  const nonce = params.get("nonce") || undefined;
  const codeChallenge = params.get("code_challenge") || "";
  const challengeMethod = params.get("code_challenge_method") || "";
  const prompt = (params.get("prompt") || "").split(/\s+/).filter(Boolean);
  const maxAge = params.has("max_age") ? Number(params.get("max_age")) : undefined;
  const loginHint = params.get("login_hint")?.trim().slice(0, 320);

  const client = await getClientByClientId(clientId);
  if (!client) return localError("invalid_request", "No se reconoce el servicio que solicita acceso.");
  if (!client.redirectUris.includes(redirectUri)) return localError("invalid_request", "La URL de retorno no está registrada para este servicio.");
  if (state.length > 2048 || (nonce?.length ?? 0) > 1024) return localError("invalid_request", "La solicitud de acceso es demasiado larga.");
  if (responseType !== "code") return oauthRedirectError(redirectUri, "unsupported_response_type", state);
  if (!state || (prompt.includes("none") && prompt.length > 1) || (maxAge !== undefined && (!Number.isInteger(maxAge) || maxAge < 0))) {
    return oauthRedirectError(redirectUri, "invalid_request", state);
  }
  if (!scopes.includes("openid") || scopes.some((scope) => !client.scopes.includes(scope))) {
    return oauthRedirectError(redirectUri, "invalid_scope", state);
  }
  if (challengeMethod !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
    return oauthRedirectError(redirectUri, "invalid_request", state);
  }

  const pending: AuthorizationRequest = {
    clientId, redirectUri, responseType: "code", scopes, state, codeChallenge,
    codeChallengeMethod: "S256", createdAt: Date.now(), ...(nonce ? { nonce } : {}),
    ...(params.get("display") === "popup" ? { display: "popup" as const } : {}),
    ...(maxAge !== undefined ? { maxAge } : {}),
    ...(loginHint ? { loginHint } : {}),
    ...(prompt.includes("login") ? { forceLogin: true } : {}),
    ...(prompt.includes("consent") ? { forceConsent: true } : {}),
  };
  const session = await loadSession(request, true);
  if (!session) throw new Error("Could not create identity session.");
  session.session.requestedAuthorization = pending;

  const signedIn = session.user && (!needsSecondFactor(session.user) || session.session.mfaVerifiedAt);
  const tooOld = maxAge !== undefined && Date.now() - lastAuthentication(session.session).getTime() > maxAge * 1000;
  if (!signedIn || tooOld || prompt.includes("login") || prompt.includes("select_account")) {
    if (prompt.includes("none")) return oauthRedirectError(redirectUri, "login_required", state);
    if (tooOld) pending.forceLogin = true;
    await saveSession(session);
    const headers = new Headers();
    addSessionCookies(headers, session);
    return new Response(null, { status: 302, headers: addLocation(headers, "/login") });
  }
  if (!session.user) throw new HttpError(401, "Inicia sesión para continuar.");

  const consent = await existingConsent(client._id, session.user.email);
  // Permissions the person turned down count as answered: asking on every sign-in would only wear them out.
  const answered = scopes.every((scope) => consent.granted.includes(scope) || consent.declined.includes(scope));
  if ((client.requireAuthorizationConsent && !answered) || prompt.includes("consent")) {
    if (prompt.includes("none")) return oauthRedirectError(redirectUri, "consent_required", state);
    await saveSession(session);
    const query = new URLSearchParams({ client_id: clientId, state, scope: scopes.join(" "), ...(pending.display ? { display: pending.display } : {}) });
    const headers = new Headers();
    addSessionCookies(headers, session);
    return new Response(null, { status: 302, headers: addLocation(headers, `/consent?${query.toString()}`) });
  }

  return issueCode(session, client, pending, client.requireAuthorizationConsent
    ? scopes.filter((scope) => consent.granted.includes(scope)) : scopes);
}

async function acceptConsent(request: Request): Promise<Response> {
  const session = await loadSession(request);
  if (!session?.user) return localError("login_required", "Inicia sesión para autorizar el servicio.", 401);
  requireAuthenticated(session);
  const form = await readForm(request);
  requireCsrf(request, session, form.get("_csrf") || "");
  const pending = session.session.requestedAuthorization;
  if (!isAuthorizationRequestCurrent(pending)) throw new HttpError(400, "La solicitud de acceso ha caducado. Vuelve al servicio e inténtalo otra vez.");
  if (form.get("client_id") !== pending.clientId || form.get("state") !== pending.state) throw new HttpError(400, "La solicitud de acceso no coincide.");
  if (form.get("decision") === "deny") {
    delete session.session.requestedAuthorization;
    await saveSession(session);
    return oauthRedirectError(pending.redirectUri, "access_denied", pending.state);
  }
  const selectedScopes = [...new Set(form.getAll("scope").flatMap((value) => value.split(/\s+/)).filter(Boolean))];
  if (!selectedScopes.includes("openid") || selectedScopes.some((scope) => !pending.scopes.includes(scope))) throw new HttpError(400, "Los permisos seleccionados no coinciden con la solicitud.");
  const client = await getClientByClientId(pending.clientId);
  if (!client) throw new HttpError(400, "No se reconoce el servicio que solicita acceso.");
  const { collections } = await getStore();
  // Keep earlier answers about permissions this request did not mention.
  const previous = await existingConsent(client._id, session.user.email);
  const unasked = (scope: string) => !pending.scopes.includes(scope);
  const granted = [...previous.granted.filter(unasked), ...selectedScopes];
  const declined = [...previous.declined.filter(unasked), ...pending.scopes.filter((scope) => !selectedScopes.includes(scope))];
  await collections.consents.updateOne(
    { _id: consentId(client._id, session.user.email) },
    { $set: {
      registeredClientId: client._id,
      principalName: normalizeEmail(session.user.email),
      authorities: granted.map((scope) => `SCOPE_${scope}`),
      declined, updatedAt: new Date(),
    }, $setOnInsert: { createdAt: new Date() } },
    { upsert: true },
  );
  await logAudit(session.user.email, "consent.granted", client.clientName, request);
  return issueCode(session, client, pending, selectedScopes);
}

async function issueCode(session: NonNullable<Awaited<ReturnType<typeof loadSession>>>, client: OAuthClient, pending: AuthorizationRequest, scopes: string[]) {
  if (!session.user) throw new HttpError(401, "Inicia sesión para continuar.");
  const code = randomToken(32);
  const now = new Date();
  const { collections } = await getStore();
  await collections.authorizations.insertOne({
    _id: sha256(code), kind: "authorization_code", clientId: client.clientId, registeredClientId: client._id,
    principalName: normalizeEmail(session.user.email), userId: session.user._id, redirectUri: pending.redirectUri,
    scopes, codeChallenge: pending.codeChallenge, nonce: pending.nonce, createdAt: now, grantId: randomToken(16),
    ...(session.session.publicId ? { sessionPublicId: session.session.publicId } : {}),
    authTime: lastAuthentication(session.session), amr: session.session.authenticationMethods ?? [],
    expiresAt: new Date(now.getTime() + AUTH_CODE_SECONDS * 1000),
  });
  delete session.session.requestedAuthorization;
  session.session.connectedClients = [...new Set([...session.session.connectedClients ?? [], client._id])];
  await saveSession(session);
  await collections.consents.updateOne({ _id: consentId(client._id, session.user.email) }, { $set: { lastUsedAt: now } });
  await logAudit(session.user.email, "oauth.authorization_code_issued", client.clientName);
  const target = new URL(pending.redirectUri);
  target.searchParams.set("code", code);
  target.searchParams.set("state", pending.state);
  target.searchParams.set("iss", getIssuer());
  const headers = new Headers();
  addSessionCookies(headers, session);
  return new Response(null, { status: 302, headers: addLocation(headers, target.toString()) });
}

async function existingConsent(registeredClientId: string, email: string): Promise<{ granted: string[]; declined: string[] }> {
  const { collections } = await getStore();
  const doc = await collections.consents.findOne({ _id: consentId(registeredClientId, email) });
  return {
    granted: (doc?.authorities ?? []).map((authority) => authority.replace(/^SCOPE_/, "")),
    declined: doc?.declined ?? [],
  };
}

async function token(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  const form = await readForm(request);
  const auth = await authenticateClient(request, form);
  const cors = corsHeaders(origin, auth.client);
  const grantType = form.get("grant_type") || "";
  if (grantType === "authorization_code") return exchangeCode(form, auth.client, cors);
  if (grantType === "refresh_token") return refreshAccessToken(form, auth.client, cors);
  return oauthJson({ error: "unsupported_grant_type", error_description: "El grant solicitado no está habilitado." }, 400, cors);
}

async function authenticateClient(request: Request, form: URLSearchParams) {
  let clientId = form.get("client_id") || "";
  let secret: string | null = form.get("client_secret");
  let authMethod = secret ? "client_secret_post" : "none";
  const header = request.headers.get("authorization");
  if (header?.toLowerCase().startsWith("basic ")) {
    try {
      const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
      const separator = decoded.indexOf(":");
      if (separator < 0) throw new Error("invalid basic credentials");
      const basicClientId = decodeURIComponent(decoded.slice(0, separator));
      if (form.has("client_secret") || (form.has("client_id") && form.get("client_id") !== basicClientId)) throw new Error("conflicting client credentials");
      clientId = basicClientId;
      secret = decodeURIComponent(decoded.slice(separator + 1));
      authMethod = "client_secret_basic";
    } catch { throw new HttpError(401, "invalid_client"); }
  }
  const client = await getClientByClientId(clientId);
  if (!client) throw new HttpError(401, "invalid_client");
  // Libraries differ in how they send the secret. Both ways prove the same thing, so a client with a secret can use either.
  const isPublic = (client.clientAuthenticationMethods ?? []).includes("none");
  if (isPublic !== (authMethod === "none")) throw new HttpError(401, "invalid_client");
  if (authMethod === "none") {
    if (secret) throw new HttpError(401, "invalid_client");
  } else if (!secret || !await compareClientSecret(request, client, secret)) {
    throw new HttpError(401, "invalid_client");
  }
  return { client, clientId };
}

async function exchangeCode(form: URLSearchParams, client: OAuthClient, cors: HeadersInit) {
  const code = form.get("code") || "";
  const redirectUri = form.get("redirect_uri") || "";
  const verifier = form.get("code_verifier") || "";
  if (!code || !redirectUri || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return oauthJson({ error: "invalid_grant" }, 400, cors);
  const { collections } = await getStore();
  const hash = sha256(code);
  const saved = await collections.authorizations.findOne({
    _id: hash, kind: "authorization_code", clientId: client.clientId, redirectUri,
    expiresAt: { $gt: new Date() },
  });
  const verifierChallenge = createHash("sha256").update(verifier).digest("base64url");
  if (!saved || !secureEqual(String(saved.codeChallenge || ""), verifierChallenge)) return oauthJson({ error: "invalid_grant" }, 400, cors);
  const consumed = await collections.authorizations.updateOne(
    { _id: hash, kind: "authorization_code", consumedAt: { $exists: false }, expiresAt: { $gt: new Date() } },
    { $set: { consumedAt: new Date() } },
  );
  if (consumed.modifiedCount !== 1) {
    // Someone is replaying a code that already worked. The tokens it produced may be in the wrong hands.
    await revokeGrant(saved.grantId);
    return oauthJson({ error: "invalid_grant" }, 400, cors);
  }
  const user = await collections.users.findOne({ _id: saved.userId, active: true });
  if (!user) return oauthJson({ error: "invalid_grant" }, 400, cors);
  const scopes = Array.isArray(saved.scopes) ? saved.scopes as string[] : [];
  return createTokenResponse(user, client, scopes, saved, cors);
}

async function refreshAccessToken(form: URLSearchParams, client: OAuthClient, cors: HeadersInit) {
  const raw = form.get("refresh_token") || "";
  if (!raw) return oauthJson({ error: "invalid_grant" }, 400, cors);
  const { collections } = await getStore();
  const hash = sha256(raw);
  const now = new Date();
  // Keep a marker of the rotated token so a second use can be recognised as theft.
  let refresh = await collections.authorizations.findOneAndUpdate(
    {
      _id: hash, kind: "refresh_token", clientId: client.clientId, consumedAt: { $exists: false },
      $or: [{ expiresAt: { $gt: now } }, { expiresAt: { $exists: false } }],
    },
    { $set: { consumedAt: now, expiresAt: new Date(now.getTime() + CONSUMED_REFRESH_TOKEN_MS) } },
    { returnDocument: "before" },
  );
  if (!refresh) {
    const reused = await collections.authorizations.findOne({ _id: hash, kind: "refresh_token", clientId: client.clientId });
    if (!reused?.consumedAt) return oauthJson({ error: "invalid_grant" }, 400, cors);
    if (now.getTime() - reused.consumedAt.getTime() > REFRESH_RETRY_GRACE_MS) {
      await revokeGrant(reused.grantId);
      if (reused.principalName) await logAudit(reused.principalName, "oauth.refresh_token_reuse_blocked", client.clientName);
      return oauthJson({ error: "invalid_grant" }, 400, cors);
    }
    // Two tabs renewing at once, or an answer lost on the way: refusing here signed people out for no reason.
    refresh = reused;
  }
  const user = await collections.users.findOne({ _id: refresh.userId, active: true });
  if (!user) return oauthJson({ error: "invalid_grant" }, 400, cors);
  const scopes = Array.isArray(refresh.scopes) ? refresh.scopes as string[] : [];
  return createTokenResponse(user, client, scopes, { ...refresh, nonce: undefined }, cors);
}

async function revokeGrant(grantId: string | undefined) {
  if (!grantId) return;
  const { collections } = await getStore();
  await collections.authorizations.deleteMany({ grantId });
}

interface TokenGrant { grantId?: string; sessionPublicId?: string; authTime?: Date; amr?: string[]; nonce?: string }

async function createTokenResponse(user: IdentityUser, client: OAuthClient, scopes: string[], grant: TokenGrant, cors: HeadersInit) {
  const family = {
    grantId: grant.grantId ?? randomToken(16), authTime: grant.authTime, amr: grant.amr,
    ...(grant.sessionPublicId ? { sessionPublicId: grant.sessionPublicId } : {}),
  };
  const accessToken = await signAccessToken(user, client, scopes);
  const now = new Date();
  const accessClaims = await verifyAccessToken(accessToken);
  const { collections } = await getStore();
  await collections.authorizations.insertOne({
    _id: sha256(accessToken), kind: "access_token", clientId: client.clientId, registeredClientId: client._id,
    principalName: normalizeEmail(user.email), userId: user._id, scopes, expiresAt: new Date(Number(accessClaims.payload.exp) * 1000), createdAt: now, ...family,
  });
  const payload: Record<string, unknown> = {
    access_token: accessToken, token_type: "Bearer", expires_in: TOKEN_LIFETIME_SECONDS, scope: scopes.join(" "),
  };
  if (scopes.includes("openid")) payload.id_token = await signIdToken(
    user, client, scopes, grant.nonce, { time: grant.authTime, methods: grant.amr, sessionPublicId: grant.sessionPublicId }, now,
  );
  const refreshToken = randomToken(48);
  await collections.authorizations.insertOne({
    _id: sha256(refreshToken), kind: "refresh_token", clientId: client.clientId, registeredClientId: client._id,
    principalName: normalizeEmail(user.email), userId: user._id, scopes, createdAt: now, ...family,
    ...((client.clientAuthenticationMethods ?? []).includes("none") ? { expiresAt: new Date(now.getTime() + PUBLIC_REFRESH_TOKEN_MS) } : {}),
  });
  payload.refresh_token = refreshToken;
  return oauthJson(payload, 200, cors);
}

async function userinfo(request: Request) {
  try {
    const { user, client, scopes, subject } = await authenticateAccessToken(request);
    return json(
      { sub: subject, ...identityClaims(user, client, scopes, getIssuer()), ...detailClaims(user, scopes) },
      200, corsHeaders(request.headers.get("origin"), client),
    );
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return oauthJson({ error: "invalid_token" }, 401, { "WWW-Authenticate": 'Bearer error="invalid_token"', "Access-Control-Allow-Origin": "*" });
  }
}

async function revoke(request: Request) {
  const form = await readForm(request);
  const { client } = await authenticateClient(request, form);
  const cors = corsHeaders(request.headers.get("origin"), client);
  const token = form.get("token") || "";
  if (token) {
    const { collections } = await getStore();
    const hash = sha256(token);
    const record = await collections.authorizations.findOne({ _id: hash, clientId: client.clientId });
    if (record?.kind === "refresh_token") {
      await collections.authorizations.deleteOne({ _id: hash });
      await revokeGrant(record.grantId);
    }
    if (record?.kind === "access_token") {
      await collections.authorizations.deleteOne({ _id: hash });
      await collections.revocations.updateOne({ _id: hash }, { $set: { expiresAt: record.expiresAt, clientId: client.clientId } }, { upsert: true });
    }
  }
  return empty(200, cors);
}

async function introspect(request: Request) {
  const form = await readForm(request);
  const { client } = await authenticateClient(request, form);
  const cors = corsHeaders(request.headers.get("origin"), client);
  const token = form.get("token") || "";
  if (!token) return oauthJson({ active: false }, 200, cors);
  const { collections } = await getStore();
  const record = await collections.authorizations.findOne({
    _id: sha256(token), clientId: client.clientId, kind: { $in: ["access_token", "refresh_token"] }, consumedAt: { $exists: false },
    $or: [
      { expiresAt: { $gt: new Date() } },
      { kind: "refresh_token", expiresAt: { $exists: false } },
    ],
  });
  if (!record) return oauthJson({ active: false }, 200, cors);
  if (record.kind === "refresh_token") return oauthJson({ active: true, client_id: client.clientId, scope: (record.scopes ?? []).join(" ") }, 200, cors);
  try {
    const { payload } = await verifyAccessToken(token);
    const user = await collections.users.findOne({ _id: record.userId, active: true });
    if (!user) return oauthJson({ active: false }, 200, cors);
    return oauthJson({ active: true, client_id: client.clientId, ...(record.scopes?.includes("email") ? { username: user.email } : {}), sub: payload.sub, scope: (record.scopes ?? []).join(" "), exp: payload.exp, iat: payload.iat }, 200, cors);
  } catch { return oauthJson({ active: false }, 200, cors); }
}

async function logout(request: Request) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const form = method === "POST" ? await readForm(request) : null;
  const params = form ?? url.searchParams;
  const redirectUri = params.get("post_logout_redirect_uri");
  let clientId = params.get("client_id") || "";
  const state = params.get("state") || "";
  if (state.length > 2048) throw new HttpError(400, "El estado de cierre de sesión es demasiado largo.");

  const session = await loadSession(request);
  const idTokenHint = params.get("id_token_hint");
  if (idTokenHint) {
    if (idTokenHint.length > 8192) throw new HttpError(400, "El token de sesión no es válido.");
    try {
      const unverified = decodeJwt(idTokenHint);
      const audiences = typeof unverified.aud === "string" ? [unverified.aud]
        : Array.isArray(unverified.aud) ? unverified.aud.filter((value): value is string => typeof value === "string")
          : [];
      if (!clientId && audiences.length === 1) clientId = audiences[0];
      if (!clientId || !audiences.includes(clientId)) throw new Error("Invalid audience.");
      const client = await getClientByClientId(clientId);
      if (!client) throw new Error("Unknown client.");
      const claims = await verifyIdTokenHint(idTokenHint, clientId);
      if ((audiences.length > 1 && claims.azp !== clientId)
        || (typeof claims.azp === "string" && claims.azp !== clientId)) throw new Error("Invalid authorized party.");
    } catch {
      throw new HttpError(400, "El token de sesión no es válido.");
    }
  }

  let target = "/";
  if (redirectUri) {
    if (!clientId) throw new HttpError(400, "La solicitud de cierre de sesión no identifica el cliente.");
    const client = await getClientByClientId(clientId);
    if (!client || !(client.postLogoutRedirectUris ?? []).includes(redirectUri)) throw new HttpError(400, "La URL de cierre de sesión no está registrada.");
    const destination = new URL(redirectUri);
    if (state) destination.searchParams.set("state", state);
    target = destination.toString();
  }

  if (method === "GET") {
    if (!session?.user) return logoutRedirect(target);
    const hidden = [
      ["client_id", clientId],
      ["post_logout_redirect_uri", redirectUri || ""],
      ["state", state],
    ].filter(([, value]) => value).map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`).join("");
    return messagePage("Cerrar sesión", `<h1>¿Quieres cerrar sesión?</h1><p>Se cerrará tu sesión de Karmancos ID y se avisará a las aplicaciones conectadas.</p><form method="post" action="/connect/logout"><input type="hidden" name="_csrf" value="${escapeHtml(session.session.csrfToken)}">${hidden}<button type="submit">Cerrar sesión</button></form><a href="/cuenta">Cancelar</a>`, 200, target);
  }

  if (!form) throw new HttpError(405, "Método no permitido.");
  requireCsrf(request, session, form.get("_csrf") || "");
  if (!session?.user) return logoutRedirect(target);
  await logoutIdentitySession(session);
  return logoutRedirect(target);
}

function logoutRedirect(target: string) {
  const headers = new Headers();
  clearAuthCookies(headers);
  headers.set("Location", target);
  headers.set("Cache-Control", "no-store");
  return new Response(null, { status: 302, headers });
}

async function preflight(request: Request) {
  const origin = request.headers.get("origin");
  const commonHeaders = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "600",
  };
  if (!origin) return empty(204, commonHeaders);
  const { collections } = await getStore();
  const client = await collections.clients.findOne({ allowedOrigins: origin, disabled: { $ne: true } });
  if (!client) return empty(403);
  return empty(204, { ...commonHeaders, "Access-Control-Allow-Origin": origin, "Vary": "Origin" });
}

function oauthJson(body: unknown, status = 200, headers: HeadersInit = {}) {
  const result = new Headers(headers);
  result.set("Content-Type", "application/json;charset=UTF-8");
  result.set("Cache-Control", "no-store");
  result.set("Pragma", "no-cache");
  result.set("X-Content-Type-Options", "nosniff");
  return new Response(JSON.stringify(body), { status, headers: result });
}

function oauthRedirectError(uri: string, error: string, state: string) {
  const target = new URL(uri);
  target.searchParams.set("error", error);
  if (state) target.searchParams.set("state", state);
  target.searchParams.set("iss", getIssuer());
  return new Response(null, { status: 302, headers: { Location: target.toString(), "Cache-Control": "no-store" } });
}

function localError(_error: string, description: string, status = 400) {
  return messagePage("No se pudo continuar", `<h1>No se pudo continuar</h1><p>${escapeHtml(description)}</p><a href="/">Ir a Karmancos ID</a>`, status);
}

/** Small self-contained page for the few protocol screens served outside Astro. `body` must already be escaped. */
function messagePage(title: string, body: string, status = 200, formTarget = "/") {
  const style = ":root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--ink:#15181d;--soft:#5b6470;--line:#dfe3e8;--brand:#c73650}"
    + "@media(prefers-color-scheme:dark){:root{--bg:#0e1013;--card:#16191d;--ink:#f1f3f5;--soft:#a3acb7;--line:#2a2f36;--brand:#e8637a}}"
    + "*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--ink);font:16px/1.55 'Segoe UI',system-ui,sans-serif}"
    + "main{width:100%;max-width:420px;padding:36px 32px;background:var(--card);border:1px solid var(--line);border-radius:20px}img{display:block;width:40px;height:40px;margin-bottom:24px}"
    + "h1{margin:0 0 10px;font-size:24px;line-height:1.25;letter-spacing:-.02em}p{margin:0 0 24px;color:var(--soft)}"
    + "button{width:100%;min-height:46px;margin-bottom:16px;border:0;border-radius:12px;background:var(--brand);color:#fff;font:600 15px 'Segoe UI',system-ui,sans-serif;cursor:pointer}a{color:var(--brand);font-weight:600;text-underline-offset:4px}:focus-visible{outline:2px solid var(--brand);outline-offset:3px}";
  // The browser applies `form-action` to the redirect that follows the form too, so the app waiting for the person has to be in it.
  const returnsTo = formTarget.startsWith("/") ? "" : ` ${new URL(formTarget).origin}`;
  return new Response(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · Karmancos ID</title><style>${style}</style></head><body><main><img src="/images/karmancos-id-mark.png" alt="">${body}</main></body></html>`, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'${returnsTo}; frame-ancestors 'none'; base-uri 'none'`,
      // `no-referrer` would make the form send `Origin: null`, which the CSRF check refuses.
      "Referrer-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    },
  });
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

function addLocation(headers: Headers, location: string) {
  headers.set("Location", location);
  headers.set("Cache-Control", "no-store");
  return headers;
}
