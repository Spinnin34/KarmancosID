import sharp, { type Metadata, type Sharp } from "sharp";
import { getStore } from "./storage";
import { parseAccountDetails } from "./account-details";
import { activeSessionFilter, addSessionCookies, clearAuthCookies, loadSession, requireAuthenticated, requireCsrf, requireRecentAuthentication } from "./session";
import { clientLogoUrl, newClientSecret, readClientSecret, removeGrantForClientAndPrincipal } from "./client-repository";
import { entryValue } from "./data-api";
import { endIdentitySession, notifyClientOfUserLogout, revokeIdentityAccess } from "./logout";
import { consumeRateLimit, describeDevice, logAudit } from "./operations";
import { pictureUrl, updateUserIdentity, userResponse } from "./user-repository";
import { empty, json, readFormData, readJson, requireString } from "./http";
import { normalizeEmail, normalizeIdentifier, sessionReference, sha256, validateIdentity } from "./security";
import { HttpError, type IdentityUser, type OAuthClient } from "./types";
import { hashPassword, verifyPassword } from "./password";
import { passwordProblem } from "./password-policy";

const ALERT_WINDOW_MS = 30 * 24 * 60 * 60_000;

export async function accountEndpoint(request: Request, path: string): Promise<Response | null> {
  if (path !== "/api/account" && !path.startsWith("/api/account/")) return null;
  const method = request.method.toUpperCase();
  const context = await loadSession(request);
  if (method !== "GET") requireCsrf(request, context);
  requireAuthenticated(context);
  const { user } = context;
  const { collections } = await getStore();

  if (path === "/api/account/profile" && method === "PATCH") {
    const input = await readJson(request);
    const validation = validateIdentity(input, false);
    if (validation) throw new HttpError(400, validation);
    // Email and username are how the person signs in, and permissions hang from the email.
    const credentialsChange = normalizeEmail(String(input.email)) !== user.email || normalizeIdentifier(String(input.username)) !== user.username;
    if (credentialsChange) requireRecentAuthentication(context);
    const updated = await updateUserIdentity(user, {
      email: String(input.email), username: String(input.username), firstName: String(input.firstName),
      lastName: String(input.lastName), secondLastName: typeof input.secondLastName === "string" ? input.secondLastName : "",
    });
    if (!updated) throw new HttpError(404, "No se encontró esa cuenta.");
    await logAudit(user.email, "account.profile_changed", updated.email, request);
    if (!credentialsChange) return json({ message: "Cambios guardados.", user: userResponse(updated) });
    await revokeIdentityAccess(user);
    const headers = new Headers();
    clearAuthCookies(headers);
    return json({ message: "Cambios guardados. Vuelve a iniciar sesión con tus datos nuevos.", signedOut: true }, 200, headers);
  }

  if (path === "/api/account/details" && method === "PUT") {
    const details = parseAccountDetails(await readJson(request));
    await collections.users.updateOne({ _id: user._id }, { $set: { details } });
    await logAudit(user.email, "account.details_changed", user.email, request);
    return json({ message: "Datos guardados.", details });
  }

  if (path === "/api/account/picture" && (method === "POST" || method === "DELETE")) {
    const rate = await consumeRateLimit(request, "account-picture", context.user._id, 8, 60 * 60_000);
    if (!rate.allowed) throw new HttpError(429, "Has cambiado la foto varias veces. Prueba de nuevo más tarde.");
    if (method === "DELETE") {
      await collections.users.updateOne({ _id: context.user._id }, { $unset: { profilePicture: "", profilePictureContentType: "", profilePictureUpdatedAt: "" } });
      if (context.user.profilePictureContentType) await logAudit(context.user.email, "account.picture_removed", context.user._id);
      return json({ message: "Foto de perfil eliminada.", picture: null });
    }

    const form = await readFormData(request, 2 * 1024 * 1024 + 64 * 1024);
    const file = form.get("file");
    if (!(file instanceof File) || file.size < 1) throw new HttpError(400, "Selecciona una imagen para tu foto de perfil.");
    if (file.size > 2 * 1024 * 1024) throw new HttpError(413, "La imagen no puede superar los 2 MB.");
    const inputBuffer = Buffer.from(await file.arrayBuffer());
    let image: Sharp;
    try { image = sharp(inputBuffer, { failOn: "error", limitInputPixels: 12_000_000 }); }
    catch { throw new HttpError(400, "Usa una imagen JPG o PNG válida."); }
    let metadata: Metadata;
    try { metadata = await image.metadata(); } catch { throw new HttpError(400, "Usa una imagen JPG o PNG válida."); }
    if (!metadata.width || !metadata.height || metadata.width > 4096 || metadata.height > 4096 || metadata.width * metadata.height > 12_000_000) {
      throw new HttpError(400, "La imagen debe medir como máximo 4096 × 4096 píxeles.");
    }
    if (metadata.format !== "jpeg" && metadata.format !== "png") throw new HttpError(400, "Solo se admiten imágenes JPG o PNG.");
    const png = metadata.format === "png";
    let processed: Buffer;
    try {
      image = image.rotate().resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true });
      processed = png ? await image.png({ compressionLevel: 9, palette: true }).toBuffer() : await image.jpeg({ quality: 88, mozjpeg: true }).toBuffer();
    } catch { throw new HttpError(400, "No se pudo procesar la imagen seleccionada."); }
    const contentType = png ? "image/png" : "image/jpeg";
    const updatedAt = new Date();
    await collections.users.updateOne({ _id: context.user._id }, { $set: {
      profilePicture: processed, profilePictureContentType: contentType, profilePictureUpdatedAt: updatedAt,
    } });
    const picture = pictureUrl({
      ...context.user,
      profilePicture: processed,
      profilePictureContentType: contentType,
      profilePictureUpdatedAt: updatedAt,
    });
    await logAudit(context.user.email, "account.picture_changed", context.user._id);
    return json({ message: "Foto de perfil actualizada.", picture });
  }

  if (path === "/api/account/password" && method === "POST") {
    const input = await readJson(request);
    const currentPassword = requireString(input.currentPassword, "currentPassword", 128);
    const newPassword = requireString(input.newPassword, "newPassword", 128);
    const problem = passwordProblem(newPassword, user);
    if (problem) throw new HttpError(400, problem);
    const rate = await consumeRateLimit(request, "account-change", user._id, 5, 15 * 60_000);
    if (!rate.allowed) throw new HttpError(429, "Has alcanzado el límite de cambios. Prueba más tarde.");
    if (!await verifyPassword(currentPassword, user.passwordHash)) throw new HttpError(403, "La contraseña actual no es correcta.");
    if (await verifyPassword(newPassword, user.passwordHash)) throw new HttpError(400, "Elige una contraseña distinta a la actual.");
    await collections.users.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(newPassword), passwordChangedAt: new Date() } });
    await revokeIdentityAccess(user);
    await logAudit(user.email, "account.password_changed", user.email, request);
    const headers = new Headers();
    clearAuthCookies(headers);
    return json({ message: "Contraseña actualizada. Inicia sesión con tu nueva contraseña." }, 200, headers);
  }

  if (path === "/api/account/security" && method === "GET") {
    const device = describeDevice(request.headers.get("user-agent"));
    const [passkeys, sessions, alerts] = await Promise.all([
      collections.passkeys.countDocuments({ userId: user._id }),
      collections.sessions.countDocuments({ email: normalizeEmail(user.email), ...activeSessionFilter() }),
      // The person in front of this device does not need to be warned about it.
      collections.audit.find({
        actorEmail: normalizeEmail(user.email), newDevice: true, device: { $ne: device }, occurredAt: { $gt: new Date(Date.now() - ALERT_WINDOW_MS) },
      }).sort({ occurredAt: -1 }).limit(5).toArray(),
    ]);
    return json({
      alerts: alerts.map((event) => ({ id: event._id, device: event.device ?? "", occurredAt: event.occurredAt })),
      passkeys, sessions, mfaEnabled: Boolean(user.mfaEnabledAt), mfaRequired: user.role === "ADMIN",
      recoveryCodesLeft: user.mfaRecoveryCodeHashes?.length ?? 0, passwordChangedAt: user.passwordChangedAt ?? user.createdAt,
    });
  }

  const alertMatch = path.match(/^\/api\/account\/alerts\/([a-f0-9-]{36})$/);
  if (alertMatch && method === "DELETE") {
    const result = await collections.audit.updateOne({ _id: alertMatch[1], actorEmail: normalizeEmail(user.email) }, { $unset: { newDevice: "" } });
    if (!result.matchedCount) throw new HttpError(404, "Ese aviso ya no existe.");
    return empty();
  }

  if (path === "/api/account/activity" && method === "GET") {
    const events = await collections.audit.find({ actorEmail: normalizeEmail(user.email), action: /^(account|session|sessions|consent)\./ })
      .sort({ occurredAt: -1 }).limit(100).toArray();
    return json(events.map((event) => ({
      id: event._id, action: event.action, subject: event.action?.startsWith("consent.") ? event.subject : "", device: event.device ?? "",
      newDevice: Boolean(event.newDevice), occurredAt: event.occurredAt,
    })));
  }

  if (path === "/api/account/sessions" && method === "GET") {
    const sessions = await collections.sessions.find({ email: normalizeEmail(user.email), ...activeSessionFilter() }).sort({ lastAccessedAt: -1 }).toArray();
    const headers = new Headers();
    addSessionCookies(headers, context);
    return json(sessions.map((session) => ({
      reference: sessionReference(session._id), current: session._id === context.session._id, device: describeDevice(session.userAgent),
      createdAt: session.createdAt, lastAccessedAt: session.lastAccessedAt,
    })), 200, headers);
  }

  if (path === "/api/account/apps" && method === "GET") {
    const docs = await collections.consents.find({ principalName: normalizeEmail(user.email) }).toArray();
    const clients = await collections.clients.find({ _id: { $in: docs.map((doc) => String(doc.registeredClientId)) } }).toArray();
    const byId = new Map(clients.map((client) => [client._id, client]));
    return json(docs.flatMap((doc) => {
      const client = byId.get(String(doc.registeredClientId));
      return client ? [{
        id: client._id, name: client.clientName, homepageUrl: client.homepageUrl ?? "", logo: clientLogoUrl(client), connectedAt: doc.createdAt ?? null,
        domain: hostname(client.redirectUris?.[0]), url: appAddress(client), lastUsedAt: doc.lastUsedAt ?? null,
        scopes: grantedScopes(doc), declined: (doc.declined ?? []).filter((scope) => client.scopes.includes(scope)),
      }] : [];
    }));
  }

  const appMatch = path.match(/^\/api\/account\/apps\/([^/]+)$/);
  if (appMatch && method === "PATCH") {
    const registeredClientId = decodeURIComponent(appMatch[1]);
    const consent = await collections.consents.findOne({ registeredClientId, principalName: normalizeEmail(user.email) });
    const client = consent ? await collections.clients.findOne({ _id: registeredClientId }) : null;
    if (!consent || !client) throw new HttpError(404, "No existe un permiso para esa aplicación.");
    const { scopes } = await readJson(request);
    const before = grantedScopes(consent);
    // Only permissions the app asked for at some point: nobody can be granted something it never requested.
    const asked = new Set([...before, ...(consent.declined ?? [])].filter((scope) => client.scopes.includes(scope)));
    if (!Array.isArray(scopes) || !scopes.every((scope): scope is string => typeof scope === "string" && asked.has(scope))) {
      throw new HttpError(400, "Revisa los permisos elegidos.");
    }
    const granted = [...new Set(["openid", ...scopes])];
    await collections.consents.updateOne({ _id: consent._id }, { $set: {
      authorities: granted.map((scope) => `SCOPE_${scope}`), declined: [...asked].filter((scope) => !granted.includes(scope)), updatedAt: new Date(),
    } });
    // Tokens carry the permissions they were issued with, so taking one away has to end them.
    if (before.some((scope) => !granted.includes(scope))) {
      await collections.authorizations.deleteMany({ registeredClientId, principalName: normalizeEmail(user.email) });
    }
    await logAudit(user.email, "consent.changed", client.clientName, request);
    return empty();
  }
  if (appMatch && method === "DELETE") {
    const clientId = decodeURIComponent(appMatch[1]);
    const consent = await collections.consents.findOne({ registeredClientId: clientId, principalName: normalizeEmail(context.user.email) });
    if (!consent) throw new HttpError(404, "No existe un permiso para esa aplicación.");
    await removeGrantForClientAndPrincipal(clientId, context.user.email);
    await notifyClientOfUserLogout(context.user, clientId);
    const client = await collections.clients.findOne({ _id: clientId }, { projection: { clientName: 1 } });
    await logAudit(context.user.email, "consent.revoked", client?.clientName ?? "", request);
    return empty();
  }

  const sessionMatch = path.match(/^\/api\/account\/sessions\/([a-f0-9]{64})$/);
  if (sessionMatch && method === "DELETE") {
    const sessions = await collections.sessions.find({ email: normalizeEmail(user.email), ...activeSessionFilter() }).toArray();
    const selected = sessions.find((item) => sessionReference(item._id) === sessionMatch[1]);
    if (!selected) throw new HttpError(404, "La sesión ya no existe.");
    if (selected._id === context.session._id) throw new HttpError(409, "Usa Cerrar sesión para terminar la sesión actual.");
    await endIdentitySession(selected);
    await logAudit(user.email, "session.revoked", sessionMatch[1], request);
    return empty();
  }

  if (path === "/api/account/sessions/revoke-others" && method === "POST") {
    const others = await collections.sessions.find({ email: normalizeEmail(user.email), _id: { $ne: context.session._id } }).toArray();
    await Promise.all(others.map((session) => endIdentitySession(session)));
    await logAudit(user.email, "sessions.others_revoked", user.email, request);
    return json({ message: "Se cerraron las otras sesiones." });
  }

  if (path === "/api/account/data" && method === "GET") {
    const entries = await collections.accountData.find({ userId: user._id }).sort({ updatedAt: -1 }).toArray();
    const names = await clientNames(entries.map((entry) => entry.clientId));
    return json(entries.map((entry) => ({
      id: entry._id, app: names.get(entry.clientId) ?? "Aplicación retirada", key: entry.key, label: entry.label,
      value: entryValue(entry), bytes: entry.bytes, shared: entry.visibility === "shared", blocked: entry.blockedByUser, updatedAt: entry.updatedAt,
    })));
  }

  const dataMatch = path.match(/^\/api\/account\/data\/([a-f0-9]{64})$/);
  if (dataMatch && method === "PATCH") {
    const { blocked } = await readJson(request);
    if (typeof blocked !== "boolean") throw new HttpError(400, "Revisa los datos enviados.");
    const result = await collections.accountData.updateOne({ _id: dataMatch[1], userId: user._id }, { $set: { blockedByUser: blocked } });
    if (!result.matchedCount) throw new HttpError(404, "Ese dato ya no existe.");
    return empty();
  }
  if (dataMatch && method === "DELETE") {
    const result = await collections.accountData.deleteOne({ _id: dataMatch[1], userId: user._id });
    if (!result.deletedCount) throw new HttpError(404, "Ese dato ya no existe.");
    return empty();
  }

  if (path === "/api/account/export" && method === "POST") {
    requireRecentAuthentication(context);
    await logAudit(user.email, "account.exported", user.email, request);
    const principalName = normalizeEmail(user.email);
    const [entries, consents, passkeys, events] = await Promise.all([
      collections.accountData.find({ userId: user._id }).toArray(),
      collections.consents.find({ principalName }).toArray(),
      collections.passkeys.find({ userId: user._id }).toArray(),
      collections.audit.find({ actorEmail: principalName }).sort({ occurredAt: -1 }).limit(1000).toArray(),
    ]);
    const names = await clientNames([...entries.map((entry) => entry.clientId), ...consents.map((consent) => String(consent.registeredClientId))]);
    return json({
      exportedAt: new Date(), account: userResponse(user),
      applications: consents.map((consent) => ({ name: names.get(String(consent.registeredClientId)) ?? "", permissions: consent.authorities ?? [] })),
      passkeys: passkeys.map((passkey) => ({ name: passkey.name, createdAt: passkey.createdAt, lastUsedAt: passkey.lastUsedAt ?? null })),
      storedData: entries.map((entry) => ({ application: names.get(entry.clientId) ?? "", key: entry.key, label: entry.label, value: entryValue(entry), visibility: entry.visibility })),
      activity: events.map((event) => ({ action: event.action, occurredAt: event.occurredAt })),
    }, 200, { "Content-Disposition": 'attachment; filename="karmancos-id.json"' });
  }

  if (path === "/api/account" && method === "DELETE") {
    requireRecentAuthentication(context);
    const { confirmation } = await readJson(request);
    if (typeof confirmation !== "string" || normalizeIdentifier(confirmation) !== user.username) throw new HttpError(400, "Escribe tu nombre de usuario para confirmar.");
    if (user.role === "ADMIN") throw new HttpError(409, "Una cuenta administradora no se puede eliminar. Pide antes que te retiren ese rol.");
    await deleteAccount(user);
    const headers = new Headers();
    clearAuthCookies(headers);
    return empty(204, headers);
  }

  return developerEndpoint(request, path, user, () => requireRecentAuthentication(context));
}

/** Integrations this account asked for. The owner manages credentials; addresses and permissions stay under review. */
async function developerEndpoint(request: Request, path: string, user: IdentityUser, confirmIdentity: () => void): Promise<Response | null> {
  const { collections } = await getStore();
  if (path === "/api/account/integrations" && request.method === "GET") {
    const [applications, clients] = await Promise.all([
      collections.applications.find({ ownerId: user._id, status: { $ne: "APPROVED" } }).sort({ submittedAt: -1 }).limit(50).toArray(),
      collections.clients.find({ ownerId: user._id }).sort({ clientIdIssuedAt: -1 }).toArray(),
    ]);
    return json([
      ...applications.map((item) => ({ id: item._id, name: item.name, status: item.status, redirectUris: item.redirectUris ?? [], scopes: item.scopes ?? [], createdAt: item.submittedAt })),
      ...clients.map((client) => ({
        id: client._id, name: client.clientName, status: client.disabled ? "PAUSED" : "ACTIVE", clientId: client.clientId,
        clientType: client.clientAuthenticationMethods.includes("none") ? "public" : "confidential",
        redirectUris: client.redirectUris, scopes: client.scopes, createdAt: client.clientIdIssuedAt,
      })),
    ]);
  }
  const match = path.match(/^\/api\/account\/integrations\/([^/]+)\/secret$/);
  if (match && request.method === "POST") {
    confirmIdentity();
    const client = await collections.clients.findOne({ _id: decodeURIComponent(match[1]), ownerId: user._id });
    if (!client) throw new HttpError(404, "No se encontró esa integración.");
    if (client.clientAuthenticationMethods.includes("none")) throw new HttpError(409, "Las aplicaciones públicas no usan secreto.");
    const { rotate } = await readJson(request);
    const current = rotate === true ? null : await readClientSecret(client);
    if (current) {
      await logAudit(user.email, "client.secret_viewed", client.clientName, request);
      return json({ secret: current });
    }
    const { secret, fields } = await newClientSecret();
    await collections.clients.updateOne({ _id: client._id }, { $set: fields });
    await logAudit(user.email, "client.secret_rotated", client.clientName, request);
    return json({ secret });
  }
  return null;
}

async function deleteAccount(user: IdentityUser) {
  const { collections } = await getStore();
  // Block the account first: if a later step fails, nobody can keep using a half-deleted identity.
  await collections.users.updateOne({ _id: user._id }, { $set: { active: false } });
  await revokeIdentityAccess(user);
  await Promise.all([
    collections.passkeys.deleteMany({ userId: user._id }),
    collections.accountData.deleteMany({ userId: user._id }),
    collections.accountRecoveryTokens.deleteMany({ userId: user._id }),
    collections.audit.deleteMany({ actorEmail: normalizeEmail(user.email) }),
    collections.clients.updateMany({ ownerId: user._id }, { $unset: { ownerId: "" } }),
    collections.applications.deleteMany({ ownerId: user._id, status: { $ne: "APPROVED" } }),
    collections.applications.updateMany({ ownerId: user._id }, { $unset: { ownerId: "" } }),
  ]);
  await collections.users.deleteOne({ _id: user._id });
  await collections.uniqueKeys.deleteMany({ _id: { $in: [sha256(`email\0${user.email}`), sha256(`username\0${user.username}`)] }, ownerId: user._id });
}

async function clientNames(ids: string[]): Promise<Map<string, string>> {
  const { collections } = await getStore();
  const clients = await collections.clients.find({ _id: { $in: [...new Set(ids)] } }, { projection: { clientName: 1 } }).toArray();
  return new Map(clients.map((client) => [client._id, client.clientName]));
}

const grantedScopes = (consent: { authorities?: string[] }) => (consent.authorities ?? []).map((item) => item.replace(/^SCOPE_/, ""));

/** Where the app can be opened from the account: the page it declared or, failing that, its own site. */
function appAddress(client: OAuthClient): string {
  if (client.homepageUrl) return client.homepageUrl;
  try {
    const url = new URL(client.redirectUris[0] ?? "");
    return url.protocol === "https:" ? url.origin : "";
  } catch { return ""; }
}

function hostname(uri: string | undefined): string {
  try { return new URL(uri ?? "").hostname; } catch { return ""; }
}
