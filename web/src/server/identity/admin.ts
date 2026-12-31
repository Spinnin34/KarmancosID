import { getStore } from "./storage";
import { adminRecoveryEndpoint } from "./account-recovery";
import sharp, { type Metadata, type Sharp } from "sharp";
import { adoptSiteIcon } from "./site-icon";
import { LOGO_TYPE, clientLogoUrl, createClient, drawLogo, invalidateClientAuthorizations, newClientSecret, readClientSecret, removeGrantsForClient } from "./client-repository";
import { subjectSector } from "./continuity";
import { empty, json, readFormData, readJson, requireString } from "./http";
import { endIdentitySession, revokeIdentityAccess } from "./logout";
import { describeDevice, logAudit } from "./operations";
import { hashPassword } from "./password";
import { validateScopes } from "./scopes";
import { sessionReference, validateBackchannelLogoutUri, validateIdentity, validateOrigins, validatePublicUrl, validateRedirectUris } from "./security";
import { activeSessionFilter, loadSession, requireAdmin, requireCsrf, requireRecentAuthentication } from "./session";
import { HttpError, type IdentityUser, type OAuthClient } from "./types";
import { adminUserResponse, updateUserIdentity } from "./user-repository";

export async function adminEndpoint(request: Request, path: string): Promise<Response | null> {
  if (!path.startsWith("/api/admin/")) return null;
  const context = await loadSession(request);
  const method = request.method.toUpperCase();
  requireAdmin(context);
  // Sessions stay open for good, so a stolen one must not be enough to create administrators, read secrets or redirect
  // sign-ins. Checked here once so that a new action cannot forget it.
  if (method !== "GET" && method !== "HEAD") {
    requireCsrf(request, context);
    requireRecentAuthentication(context);
  }
  const recovery = await adminRecoveryEndpoint(request, path, context);
  if (recovery) return recovery;
  const { collections } = await getStore();

  if (method === "GET" && path === "/api/admin/overview") {
    const [accounts, clients, activeSessions, pendingApplications, passkeyAccounts, secondFactorAccounts] = await Promise.all([
      collections.users.countDocuments(), collections.clients.countDocuments(),
      collections.sessions.countDocuments({ $and: [activeSessionFilter(), { userId: { $ne: null } }] }),
      collections.applications.countDocuments({ status: "PENDING" }),
      collections.passkeys.distinct("userId").then((ids) => ids.length),
      collections.users.countDocuments({ mfaEnabledAt: { $exists: true } }),
    ]);
    return json({ accounts, clients, activeSessions, pendingApplications, passkeyAccounts, secondFactorAccounts });
  }

  if (method === "GET" && path === "/api/admin/clients") {
    const clients = await collections.clients.find({}, { projection: { logo: 0 } }).sort({ clientIdIssuedAt: -1 }).toArray();
    return json(clients.map(clientView));
  }

  if (method === "POST" && path === "/api/admin/clients") {
    requireCsrf(request, context);
    const input = await readJson(request);
    const clientType = typeof input.clientType === "string" ? input.clientType.toLowerCase() : "confidential";
    if (clientType !== "public" && clientType !== "confidential") throw new HttpError(400, "Elige un cliente público o confidencial.");
    const settings = clientSettings(input);
    const { client, secret } = await createClient({ ...settings, clientType, scopes: validateScopes(input.scopes) });
    void adoptSiteIcon(client);
    await logAudit(context.user.email, "client.created", client.clientName, request);
    return json({ id: client._id, clientId: client.clientId, clientSecret: secret }, 201);
  }

  const clientSecretMatch = path.match(/^\/api\/admin\/clients\/([^/]+)\/secret$/);
  if (method === "POST" && clientSecretMatch) {
    requireCsrf(request, context);
    const input = await readJson(request);
    const clientId = decodeURIComponent(clientSecretMatch[1]);
    const client = await collections.clients.findOne({ _id: clientId });
    if (!client) throw new HttpError(404, "No se encontró ese sitio.");
    if (client.clientAuthenticationMethods.includes("none")) throw new HttpError(409, "Los clientes públicos no usan secreto.");

    let secret = input.rotate === true ? null : await readClientSecret(client);
    if (!secret) {
      const renewed = await newClientSecret();
      secret = renewed.secret;
      await collections.clients.updateOne({ _id: client._id }, { $set: renewed.fields });
      await logAudit(context.user.email, "client.secret_rotated", client.clientName);
    } else {
      await logAudit(context.user.email, "client.secret_viewed", client.clientName);
    }
    return json({ secret });
  }

  const logoMatch = path.match(/^\/api\/admin\/clients\/([^/]+)\/logo$/);
  if ((method === "POST" || method === "DELETE") && logoMatch) {
    requireCsrf(request, context);
    const client = await collections.clients.findOne({ _id: decodeURIComponent(logoMatch[1]) });
    if (!client) throw new HttpError(404, "No se encontró ese sitio.");
    if (method === "DELETE") {
      await collections.clients.updateOne({ _id: client._id }, { $set: { logoSource: "none" }, $unset: { logo: "", logoContentType: "", logoUpdatedAt: "" } });
      if (client.logoContentType) await logAudit(context.user.email, "client.logo_removed", client.clientName, request);
      return json({ message: "Logotipo eliminado.", logo: null });
    }
    const { bytes, updatedAt } = await readClientLogo(request);
    await collections.clients.updateOne({ _id: client._id }, { $set: { logo: bytes, logoContentType: LOGO_TYPE, logoUpdatedAt: updatedAt, logoSource: "upload" } });
    await logAudit(context.user.email, "client.logo_changed", client.clientName, request);
    return json({ message: "Logotipo actualizado.", logo: clientLogoUrl({ ...client, logoContentType: LOGO_TYPE, logoUpdatedAt: updatedAt }) });
  }

  const iconMatch = path.match(/^\/api\/admin\/clients\/([^/]+)\/logo\/site$/);
  if (method === "POST" && iconMatch) {
    requireCsrf(request, context);
    const client = await collections.clients.findOne({ _id: decodeURIComponent(iconMatch[1]) });
    if (!client) throw new HttpError(404, "No se encontró ese sitio.");
    const logo = await adoptSiteIcon(client, { replace: true });
    if (!logo) throw new HttpError(422, "No se encontró un icono en el sitio. Revisa la página principal o sube el logotipo.");
    await logAudit(context.user.email, "client.logo_changed", client.clientName, request);
    return json({ message: "Icono del sitio guardado.", logo });
  }

  const editClient = path.match(/^\/api\/admin\/clients\/([^/]+)$/);
  if (method === "PATCH" && editClient) {
    requireCsrf(request, context);
    const input = await readJson(request);
    const clientId = decodeURIComponent(editClient[1]);
    const client = await collections.clients.findOne({ _id: clientId });
    if (!client) throw new HttpError(404, "No se encontró ese sitio.");
    const { name, backchannelLogoutUri, homepageUrl, privacyPolicyUrl, termsUrl, description, ...addresses } = clientSettings(input);
    const optional = { backchannelLogoutUri, homepageUrl, privacyPolicyUrl, termsUrl, description };
    const currentClientType = client.clientAuthenticationMethods.includes("none") ? "public" : "confidential";
    const nextClientType = input.clientType == null ? currentClientType : input.clientType;
    if (nextClientType !== "public" && nextClientType !== "confidential") {
      throw new HttpError(400, "Elige un cliente público o confidencial.");
    }
    const clientTypeChanged = nextClientType !== currentClientType;
    const credentials = clientTypeChanged && nextClientType === "confidential" ? await newClientSecret() : undefined;
    const scopes = validateScopes(input.scopes, client.scopes);
    const update = {
      clientName: name,
      ...addresses,
      scopes,
      sectorIdentifier: subjectSector(client),
      ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value)),
      ...(clientTypeChanged ? {
        clientAuthenticationMethods: nextClientType === "public" ? ["none"] : ["client_secret_basic"],
        authorizationGrantTypes: ["authorization_code", "refresh_token"],
        requireProofKey: true,
      } : {}),
      ...credentials?.fields,
    };
    const unset: Record<string, ""> = {};
    for (const [field, value] of Object.entries(optional)) if (!value) unset[field] = "";
    if (clientTypeChanged && nextClientType === "public") {
      unset.clientSecret = "";
      unset.clientSecretEncrypted = "";
    }
    await collections.clients.updateOne(
      { _id: client._id },
      { $set: update, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    );
    // A new home page may be the one that has the icon. A logo that is already there stays.
    if (homepageUrl && homepageUrl !== client.homepageUrl) void adoptSiteIcon({ ...client, homepageUrl });
    // Tokens already issued may carry a permission that was just removed.
    const lostScope = client.scopes.some((scope) => !scopes.includes(scope));
    if (clientTypeChanged || lostScope) await invalidateClientAuthorizations(client._id);
    await logAudit(context.user.email, clientTypeChanged ? "client.type_changed" : "client.updated", name);
    return json({ message: "Datos del sitio actualizados.", clientType: nextClientType, secretAvailable: nextClientType === "confidential" });
  }

  const statusMatch = path.match(/^\/api\/admin\/clients\/([^/]+)\/status$/);
  if (method === "PATCH" && statusMatch) {
    requireCsrf(request, context);
    const input = await readJson(request);
    if (typeof input.disabled !== "boolean") throw new HttpError(400, "Indica si el sitio queda en pausa.");
    const client = await collections.clients.findOne({ _id: decodeURIComponent(statusMatch[1]) });
    if (!client) throw new HttpError(404, "No se encontró ese sitio.");
    await collections.clients.updateOne({ _id: client._id }, { $set: { disabled: input.disabled } });
    if (input.disabled) await invalidateClientAuthorizations(client._id);
    await logAudit(context.user.email, input.disabled ? "client.paused" : "client.resumed", client.clientName, request);
    return empty();
  }

  const deleteClient = path.match(/^\/api\/admin\/clients\/([^/]+)$/);
  if (method === "DELETE" && deleteClient) {
    requireCsrf(request, context);
    const client = await collections.clients.findOne({ _id: decodeURIComponent(deleteClient[1]) });
    if (!client) throw new HttpError(404, "No se encontró ese cliente.");
    await removeGrantsForClient(client._id);
    await collections.clients.deleteOne({ _id: client._id });
    await logAudit(context.user.email, "client.deleted", client.clientName);
    return empty();
  }

  if (method === "GET" && path === "/api/admin/users") {
    const params = new URL(request.url).searchParams;
    const query = (params.get("q") ?? "").trim().slice(0, 100);
    const pattern = { $regex: query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    const users = await collections.users.find({
      ...(query ? { $or: [{ displayName: pattern }, { username: pattern }, { email: pattern }] } : {}),
    }, { projection: { profilePicture: 0 } }).sort({ createdAt: -1 }).limit(200).toArray();
    return json(users.map(adminUserResponse));
  }

  const accessMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/access$/);
  if (method === "PATCH" && accessMatch) {
    requireCsrf(request, context);
    const input = await readJson(request);
    const user = await collections.users.findOne({ _id: decodeURIComponent(accessMatch[1]) }, { projection: { profilePicture: 0 } });
    if (!user) throw new HttpError(404, "No se encontró esa cuenta.");
    if (input.active == null && input.role == null) throw new HttpError(400, "Elige un cambio de acceso.");
    const active = input.active == null ? user.active : Boolean(input.active);
    const role = input.role == null ? user.role : String(input.role).toUpperCase();
    if (role !== "USER" && role !== "ADMIN") throw new HttpError(400, "El rol debe ser USER o ADMIN.");
    if (user.email.toLowerCase() === context.user.email.toLowerCase() && (!active || role !== "ADMIN")) throw new HttpError(409, "No puedes quitarte tu propio acceso de administrador.");
    if (user.role === "ADMIN" && role !== "ADMIN" && await collections.users.countDocuments({ role: "ADMIN" }) <= 1) throw new HttpError(409, "Debe quedar al menos una cuenta administradora.");
    const accessChanged = active !== user.active || role !== user.role;
    await collections.users.updateOne({ _id: user._id }, { $set: { active, role } });
    if (accessChanged) await revokeIdentityAccess(user);
    await logAudit(context.user.email, "account.access_changed", user.email);
    return json(adminUserResponse({ ...user, active, role: role as IdentityUser["role"] }));
  }

  const profileMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/profile$/);
  if (method === "PATCH" && profileMatch) {
    requireCsrf(request, context);
    const input = await readJson(request);
    const validation = validateIdentity(input, false);
    if (validation) throw new HttpError(400, validation);
    const user = await collections.users.findOne({ _id: decodeURIComponent(profileMatch[1]) }, { projection: { profilePicture: 0 } });
    if (!user) throw new HttpError(404, "No se encontró esa cuenta.");
    if (user.email.toLowerCase() === context.user.email.toLowerCase()) throw new HttpError(409, "Edita tu propia identidad desde Mi cuenta para confirmar el cambio con tu contraseña.");
    const updated = await updateUserIdentity(user, {
      email: String(input.email), username: String(input.username), firstName: String(input.firstName),
      lastName: String(input.lastName), secondLastName: typeof input.secondLastName === "string" ? input.secondLastName : "",
    });
    if (!updated) throw new HttpError(404, "No se encontró esa cuenta.");
    await revokeIdentityAccess(user);
    await logAudit(context.user.email, "account.profile_admin_changed", updated.email);
    return json(adminUserResponse(updated));
  }

  const passwordMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/password$/);
  if (method === "POST" && passwordMatch) {
    requireCsrf(request, context);
    // Whoever administers decides the password, so the sign-up rules do not apply. It only has to be one the sign-in form accepts.
    const { password } = await readJson(request);
    if (typeof password !== "string" || !password.trim()) throw new HttpError(400, "Escribe la contraseña nueva.");
    if (password.length > 128) throw new HttpError(400, "La contraseña no puede superar 128 caracteres.");
    const user = await collections.users.findOne({ _id: decodeURIComponent(passwordMatch[1]) }, { projection: { profilePicture: 0 } });
    if (!user) throw new HttpError(404, "No se encontró esa cuenta.");
    if (user._id === context.user._id) throw new HttpError(409, "Cambia tu propia contraseña desde Mi cuenta.");
    await collections.users.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(password), passwordChangedAt: new Date() } });
    await Promise.all([revokeIdentityAccess(user), collections.accountRecoveryTokens.deleteMany({ userId: user._id })]);
    await logAudit(context.user.email, "account.password_set_by_admin", user.email, request);
    return empty();
  }

  if (method === "GET" && path === "/api/admin/sessions") {
    const sessions = await collections.sessions.find({ $and: [activeSessionFilter(), { userId: { $ne: null } }] }).sort({ lastAccessedAt: -1 }).limit(100).toArray();
    return json(sessions.map((session) => ({
      reference: sessionReference(session._id), email: session.email || "", device: describeDevice(session.userAgent), createdAt: session.createdAt, lastAccessedAt: session.lastAccessedAt,
    })));
  }

  const adminSessionMatch = path.match(/^\/api\/admin\/sessions\/([^/]+)$/);
  if (method === "DELETE" && adminSessionMatch) {
    requireCsrf(request, context);
    const reference = decodeURIComponent(adminSessionMatch[1]);
    const sessions = await collections.sessions.find(activeSessionFilter()).toArray();
    const target = sessions.find((session) => sessionReference(session._id) === reference);
    if (!target) throw new HttpError(404, "La sesión ya no existe.");
    await endIdentitySession(target);
    await logAudit(context.user.email, "session.revoked", target.email || reference);
    return empty();
  }

  if (method === "GET" && path === "/api/admin/activity") {
    const before = new Date(new URL(request.url).searchParams.get("before") ?? "");
    const events = await collections.audit.find(Number.isNaN(before.getTime()) ? {} : { occurredAt: { $lt: before } })
      .sort({ occurredAt: -1 }).limit(50).toArray();
    return json(events.map((event) => ({
      id: event._id, actor: event.actorEmail, action: event.action, subject: event.subject, device: event.device ?? "", occurredAt: event.occurredAt,
    })));
  }

  if (method === "GET" && path === "/api/admin/applications") {
    const applications = await collections.applications.find().sort({ submittedAt: -1 }).toArray();
    return json(applications.map(applicationView));
  }

  const reviewMatch = path.match(/^\/api\/admin\/applications\/([^/]+)$/);
  if (method === "PATCH" && reviewMatch) {
    requireCsrf(request, context);
    const input = await readJson(request);
    const status = String(input.status ?? "").toUpperCase();
    if (status !== "APPROVED" && status !== "REJECTED") throw new HttpError(400, "Estado inválido.");
    const application = await collections.applications.findOneAndUpdate(
      { _id: decodeURIComponent(reviewMatch[1]), status: "PENDING" },
      { $set: { status, reviewedAt: new Date() } },
      { returnDocument: "after" },
    );
    if (!application) {
      const exists = await collections.applications.findOne({ _id: decodeURIComponent(reviewMatch[1]) });
      if (!exists) throw new HttpError(404, "No se encontró la solicitud.");
      throw new HttpError(409, "La solicitud ya se revisó.");
    }
    if (status === "APPROVED") {
      // Approving is the decision to connect the app, so its credentials are ready in the same step.
      try {
        const redirectUris = validateRedirectUris(application.redirectUris);
        const { client } = await createClient({
          name: application.name ?? "Integración", clientType: application.clientType === "public" ? "public" : "confidential",
          redirectUris, allowedOrigins: [...new Set(redirectUris.map((uri) => new URL(uri).origin))],
          postLogoutRedirectUris: Array.isArray(application.postLogoutRedirectUris) ? application.postLogoutRedirectUris.map(String) : [],
          backchannelLogoutUri: optionalString(application.backchannelLogoutUri), scopes: validateScopes(application.scopes),
          homepageUrl: optionalString(application.homepageUrl), privacyPolicyUrl: optionalString(application.privacyPolicyUrl),
          ownerId: application.ownerId,
        });
        await collections.applications.updateOne({ _id: application._id }, { $set: { clientRecordId: client._id } });
        application.clientRecordId = client._id;
        void adoptSiteIcon(client);
        await logAudit(context.user.email, "client.created", client.clientName, request);
      } catch (error) {
        await collections.applications.updateOne({ _id: application._id }, { $set: { status: "PENDING", reviewedAt: null } });
        throw error;
      }
    }
    await logAudit(context.user.email, `client.application_${status.toLowerCase()}`, application.name ?? "Solicitud de integración", request);
    return json(applicationView(application));
  }

  return null;
}

const optionalString = (value: unknown) => typeof value === "string" && value ? value : undefined;

/**
 * Takes the picture an administrator chose and redraws it at a fixed size. Nothing of the original
 * file survives: the stored bytes are what sharp produced, so a crafted upload cannot be served back.
 */
async function readClientLogo(request: Request): Promise<{ bytes: Buffer; updatedAt: Date }> {
  const form = await readFormData(request, 1024 * 1024 + 64 * 1024);
  const file = form.get("file");
  if (!(file instanceof File) || file.size < 1) throw new HttpError(400, "Elige una imagen para el logotipo.");
  if (file.size > 1024 * 1024) throw new HttpError(413, "El logotipo no puede superar 1 MB.");
  let image: Sharp;
  try { image = sharp(Buffer.from(await file.arrayBuffer()), { failOn: "error", limitInputPixels: 12_000_000 }); }
  catch { throw new HttpError(400, "Usa una imagen PNG, JPG o WebP válida."); }
  let metadata: Metadata;
  try { metadata = await image.metadata(); } catch { throw new HttpError(400, "Usa una imagen PNG, JPG o WebP válida."); }
  if (metadata.format !== "png" && metadata.format !== "jpeg" && metadata.format !== "webp") {
    throw new HttpError(400, "Solo se admiten imágenes PNG, JPG o WebP.");
  }
  if (!metadata.width || !metadata.height || metadata.width > 4096 || metadata.height > 4096) {
    throw new HttpError(400, "El logotipo debe medir como máximo 4096 × 4096 píxeles.");
  }
  try {
    return { bytes: await drawLogo(image), updatedAt: new Date() };
  } catch { throw new HttpError(400, "No se pudo procesar el logotipo."); }
}

function clientSettings(input: Record<string, unknown>) {
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (description.length > 200) throw new HttpError(400, "La descripción debe tener 200 caracteres o menos.");
  const postLogout = input.postLogoutRedirectUris;
  return {
    name: requireString(input.name, "name", 100).trim(),
    redirectUris: validateRedirectUris(input.redirectUris),
    allowedOrigins: validateOrigins(input.allowedOrigins),
    postLogoutRedirectUris: postLogout == null || (Array.isArray(postLogout) && !postLogout.length) ? [] : validateRedirectUris(postLogout),
    backchannelLogoutUri: typeof input.backchannelLogoutUri === "string" && input.backchannelLogoutUri.trim()
      ? validateBackchannelLogoutUri(input.backchannelLogoutUri) : undefined,
    homepageUrl: validatePublicUrl(input.homepageUrl),
    privacyPolicyUrl: validatePublicUrl(input.privacyPolicyUrl),
    termsUrl: validatePublicUrl(input.termsUrl),
    description: description || undefined,
  };
}

function clientView(client: OAuthClient) {
  return {
    id: client._id,
    clientId: client.clientId,
    name: client.clientName,
    clientType: client.clientAuthenticationMethods.includes("none") ? "public" : "confidential",
    redirectUris: client.redirectUris ?? [],
    allowedOrigins: client.allowedOrigins ?? [],
    postLogoutRedirectUris: client.postLogoutRedirectUris ?? [],
    backchannelLogoutUri: client.backchannelLogoutUri ?? "",
    scopes: client.scopes ?? [],
    secretAvailable: Boolean(client.clientSecretEncrypted),
    disabled: Boolean(client.disabled),
    homepageUrl: client.homepageUrl ?? "",
    privacyPolicyUrl: client.privacyPolicyUrl ?? "",
    termsUrl: client.termsUrl ?? "",
    description: client.description ?? "",
    logo: clientLogoUrl(client),
    createdAt: client.clientIdIssuedAt,
  };
}

function applicationView(application: Record<string, unknown>) {
  return {
    id: application._id,
    name: application.name,
    contactEmail: application.contactEmail,
    description: application.description,
    clientType: application.clientType,
    redirectUris: application.redirectUris ?? [],
    postLogoutRedirectUris: application.postLogoutRedirectUris ?? [],
    backchannelLogoutUri: typeof application.backchannelLogoutUri === "string" ? application.backchannelLogoutUri : "",
    scopes: application.scopes ?? ["openid", "profile", "email"],
    status: application.status,
    submittedAt: application.submittedAt,
    reviewedAt: application.reviewedAt ?? null,
  };
}
