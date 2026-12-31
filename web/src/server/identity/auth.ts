import { randomUUID } from "node:crypto";
import { clientLogoUrl } from "./client-repository";
import { getStore } from "./storage";
import { addSessionCookies, clearAuthCookies, loadSession, needsSecondFactor, requireAuthenticated, requireCsrf } from "./session";
import { completeSignIn, destinationFor, keepAuthorization } from "./sign-in";
import { withinFloodLimit } from "./flood-gate";
import { consumeRateLimit, logAudit, refundRateLimit } from "./operations";
import { createUser, findUserByEmail, findUserByIdentifier, pictureUrl, userResponse } from "./user-repository";
import { isAuthorizationRequestCurrent } from "./auth-flow";
import { logoutIdentitySession } from "./logout";
import { json, empty, readJson, requireString } from "./http";
import { normalizeEmail, normalizeIdentifier, validateIdentity } from "./security";
import { HttpError } from "./types";
import { hasLegacyPasswordHash, hashPassword, verifyPassword } from "./password";

const DUMMY_PASSWORD_HASH = "$2b$12$jp0cDVEs3hl4Zw0iQJyDGuZqEFYczSWKHGSoL/G/5bY4c9Uoa2N3W";

export async function authEndpoint(request: Request, path: string): Promise<Response | null> {
  const method = request.method.toUpperCase();

  if (path === "/api/auth/csrf" && method === "GET") {
    const context = await loadSession(request, true);
    if (!context) throw new Error("Could not create identity session.");
    const headers = new Headers();
    addSessionCookies(headers, context);
    return json({ token: context.session.csrfToken, headerName: "X-XSRF-TOKEN" }, 200, headers);
  }

  if (path === "/api/auth/continue" && method === "GET") {
    const context = await loadSession(request);
    const headers = new Headers();
    if (context) addSessionCookies(headers, context);
    const requested = context?.session.requestedAuthorization;
    const pending = isAuthorizationRequestCurrent(requested) ? requested : undefined;
    const { collections } = await getStore();
    const client = pending ? await collections.clients.findOne({ clientId: pending.clientId, disabled: { $ne: true } }) : null;
    let domain = "";
    try { if (client) domain = new URL(client.redirectUris[0]).hostname; } catch { /* invalid legacy URI */ }

    const user = context?.user;
    const complete = Boolean(user && (!needsSecondFactor(user) || context?.session.mfaVerifiedAt));
    return json({
      requested: Boolean(client), name: client?.clientName ?? "", domain, logo: client ? clientLogoUrl(client) : null,
      display: pending?.display ?? "page", loginHint: pending?.loginHint ?? "",
      // Offered as "continue as…" unless the app insisted on a fresh sign-in.
      account: user && context && complete && !pending?.forceLogin ? {
        displayName: user.displayName, email: user.email, username: user.username, picture: pictureUrl(user),
        next: destinationFor(context, user),
      } : null,
    }, 200, headers);
  }

  if (path === "/api/auth/register" && method === "POST") {
    const session = await loadSession(request);
    requireCsrf(request, session);
    const input = await readJson(request);
    const validation = validateIdentity(input);
    if (validation) throw new HttpError(400, validation);
    const email = normalizeEmail(String(input.email));
    const username = normalizeIdentifier(String(input.username));
    const ipRate = await consumeRateLimit(request, "register-ip", "all", 20, 60 * 60_000);
    if (!ipRate.allowed) throw new HttpError(429, "Has alcanzado el límite de registros desde esta conexión. Prueba más tarde.");
    const rate = await consumeRateLimit(request, "register", email, 4, 60 * 60_000);
    if (!rate.allowed) throw new HttpError(429, "Has alcanzado el límite de registros. Prueba más tarde.");

    const existing = await findUserByEmail(email);
    const { collections } = await getStore();
    const byUsername = await collections.users.findOne({ username });
    if (existing || byUsername) throw new HttpError(409, "No se pudo crear la cuenta con esos datos.");

    const user = await createUser({
      email, username, firstName: String(input.firstName), lastName: String(input.lastName),
      secondLastName: typeof input.secondLastName === "string" ? input.secondLastName : "",
      passwordHash: await hashPassword(String(input.password)), role: "USER",
    });
    // The password was just chosen here, so asking for it again would add a step and no security.
    keepAuthorization(session, input.continueAuthorization === true);
    return completeSignIn(request, session, user, {
      methods: ["pwd"], status: 201, audit: "account.created", extra: { message: "Cuenta creada." },
    });
  }

  if (path === "/api/auth/login" && method === "POST") {
    const context = await loadSession(request);
    requireCsrf(request, context);
    const input = await readJson(request);
    const identifier = normalizeIdentifier(String(input.identifier ?? input.email ?? ""));
    const password = requireString(input.password, "password", 128);
    keepAuthorization(context, input.continueAuthorization === true);
    // Every new identifier adds a record, so a flood of made-up ones stops before reaching the database.
    if (!withinFloodLimit(request, "login", 300)) throw new HttpError(429, "Demasiados intentos. Espera un poco antes de volver a probar.");
    // In order, from narrow to wide: an attempt turned away by one limit must not count towards the next, or a single
    // address could use up the limit of an account and keep its owner out.
    let rate = await consumeRateLimit(request, "login", identifier, 6, 15 * 60_000);
    // One address trying many accounts, and many addresses trying one account.
    if (rate.allowed) rate = await consumeRateLimit(request, "login-ip", "all", 40, 15 * 60_000);
    if (rate.allowed) rate = await consumeRateLimit(request, "login-account", identifier, 60, 15 * 60_000, { perIp: false });
    if (!rate.allowed) {
      return json({ message: "Demasiados intentos. Espera un poco antes de volver a probar." }, 429, { "Retry-After": String(rate.retryAfterSeconds) });
    }

    const user = await findUserByIdentifier(identifier);
    // Match the password-check cost for unknown accounts to reduce timing-based enumeration.
    const passwordMatches = await verifyPassword(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user || !user.active || !passwordMatches) {
      throw new HttpError(401, "El usuario o la contraseña no son correctos.");
    }
    // The wide limits are for failures: people who share a connection should not run out by signing in correctly.
    await Promise.all([
      refundRateLimit(request, "login-ip", "all"),
      refundRateLimit(request, "login-account", identifier, { perIp: false }),
    ]);
    if (hasLegacyPasswordHash(user.passwordHash)) {
      const upgradedHash = await hashPassword(password);
      const { collections } = await getStore();
      await collections.users.updateOne({ _id: user._id, passwordHash: user.passwordHash }, { $set: { passwordHash: upgradedHash } });
    }

    return completeSignIn(request, context, user, { methods: ["pwd"] });
  }

  if (path === "/api/auth/reauthenticate" && method === "POST") {
    const context = await loadSession(request);
    requireCsrf(request, context);
    requireAuthenticated(context);
    const password = requireString((await readJson(request)).password, "password", 128);
    const rate = await consumeRateLimit(request, "reauthenticate", context.user._id, 10, 15 * 60_000, { perIp: false });
    if (!rate.allowed) throw new HttpError(429, "Demasiados intentos. Espera antes de volver a probar.");
    if (!await verifyPassword(password, context.user.passwordHash)) throw new HttpError(403, "La contraseña no es correcta.", "invalid_password");
    const { collections } = await getStore();
    await collections.sessions.updateOne({ _id: context.session._id }, { $set: { authenticatedAt: new Date() } });
    return empty();
  }

  if (path === "/api/auth/me" && method === "GET") {
    const context = await loadSession(request);
    requireAuthenticated(context);
    const headers = new Headers();
    addSessionCookies(headers, context);
    return json(userResponse(context.user), 200, headers);
  }

  if (path === "/api/auth/logout" && method === "POST") {
    const context = await loadSession(request);
    requireCsrf(request, context);
    if (!context?.user) throw new HttpError(401, "Inicia sesión para continuar.");
    await logoutIdentitySession(context);
    const headers = new Headers();
    clearAuthCookies(headers);
    return empty(204, headers);
  }

  return null;
}

export async function bootstrapAdmin() {
  const email = process.env.KARMANCOS_BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.KARMANCOS_BOOTSTRAP_ADMIN_PASSWORD;
  if (!email || !password) return;
  if (password.length < 16) throw new Error("Bootstrap administrator password must contain at least 16 characters.");
  const { collections } = await getStore();
  if (await collections.users.findOne({ email })) return;
  let username = email.split("@", 1)[0].replace(/[^a-z0-9._-]/g, "_").slice(0, 24);
  if (username.length < 3) username = "admin";
  while (await collections.users.findOne({ username })) username = `${username.slice(0, 24)}_${randomUUID().replaceAll("-", "").slice(0, 6)}`;
  try {
    const user = await createUser({
      email, username, firstName: "Administrador", lastName: "", secondLastName: "",
      passwordHash: await hashPassword(password), role: "ADMIN",
    });
    await logAudit(email, "account.bootstrap_admin_created", user._id);
  } catch (error) {
    // Multiple cold starts may race to create the first administrator.
    if (!(error instanceof HttpError && error.status === 409)) throw error;
  }
}
