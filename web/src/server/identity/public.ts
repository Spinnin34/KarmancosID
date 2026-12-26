import { randomUUID } from "node:crypto";
import { getStore } from "./storage";
import { consumeRateLimit } from "./operations";
import { rawPicture } from "./user-repository";
import { clientLogoUrl, rawClientLogo } from "./client-repository";
import { loadSession, requireCsrf } from "./session";
import { empty, json, readJson, requireString } from "./http";
import { userIdFromPictureToken } from "./data-crypto";
import { DEFAULT_CLIENT_SCOPES, validateScopes } from "./scopes";
import { emailRegex, normalizeEmail, validateBackchannelLogoutUri, validatePublicUrl } from "./security";
import { HttpError } from "./types";

export async function publicEndpoint(request: Request, path: string): Promise<Response | null> {
  const method = request.method.toUpperCase();
  const logoMatch = path.match(/^\/api\/public\/clients\/([^/]+)\/logo$/);
  if (method === "GET" && logoMatch) {
    const { collections } = await getStore();
    const client = await collections.clients.findOne({ clientId: decodeURIComponent(logoMatch[1]), disabled: { $ne: true } });
    const logo = client ? rawClientLogo(client) : null;
    if (!client || !logo || !client.logoContentType || !client.logoUpdatedAt) throw new HttpError(404, "No se encontró el logotipo.");
    return image(request, logo, client.logoContentType, new Date(client.logoUpdatedAt).getTime());
  }

  const clientMatch = path.match(/^\/api\/public\/clients\/([^/]+)$/);
  if (method === "GET" && clientMatch) {
    const { collections } = await getStore();
    const clientId = decodeURIComponent(clientMatch[1]);
    const client = await collections.clients.findOne({ clientId, disabled: { $ne: true } });
    if (!client) throw new HttpError(404, "No se encontró el servicio que solicita acceso.");
    let domain = "";
    try { domain = new URL(client.redirectUris?.[0] ?? "").hostname; } catch { /* invalid legacy URI */ }
    return json({ clientId: client.clientId, name: client.clientName, domain, logo: clientLogoUrl(client),
      description: client.description ?? "", homepageUrl: client.homepageUrl ?? "", privacyPolicyUrl: client.privacyPolicyUrl ?? "", termsUrl: client.termsUrl ?? "",
    });
  }

  // The first form hides the account id from apps; the second serves this site and links issued before it existed.
  const tokenMatch = path.match(/^\/api\/public\/pictures\/([A-Za-z0-9_-]+)$/);
  const pictureMatch = path.match(/^\/api\/public\/users\/([^/]+)\/picture$/);
  if (method === "GET" && (tokenMatch || pictureMatch)) {
    const { collections } = await getStore();
    const userId = tokenMatch ? userIdFromPictureToken(tokenMatch[1]) : decodeURIComponent(pictureMatch![1]);
    const user = userId ? await collections.users.findOne({ _id: userId, active: true }) : null;
    const picture = user ? rawPicture(user) : null;
    if (!user || !picture || !user.profilePictureContentType || !user.profilePictureUpdatedAt) throw new HttpError(404, "No se encontró la foto.");
    return image(request, picture, user.profilePictureContentType, new Date(user.profilePictureUpdatedAt).getTime());
  }

  if (method === "POST" && path === "/api/public/applications") {
    const session = await loadSession(request);
    requireCsrf(request, session);
    const input = await readJson(request);
    const name = requireString(input.name, "name", 100).trim();
    const contactEmail = normalizeEmail(requireString(input.contactEmail, "contactEmail", 320));
    const description = requireString(input.description, "description", 1000).trim();
    if (!emailRegex(contactEmail)) throw new HttpError(400, "Escribe un correo electrónico válido.");
    const type = requireString(input.clientType, "clientType", 20).toLowerCase();
    if (type !== "public" && type !== "confidential") throw new HttpError(400, "Elige el tipo público o confidencial.");
    const redirectUris = validateApplicationUris(input.redirectUris);
    const postLogoutRedirectUris = input.postLogoutRedirectUris == null ? [] : validateApplicationUris(input.postLogoutRedirectUris);
    const backchannelLogoutUri = typeof input.backchannelLogoutUri === "string" && input.backchannelLogoutUri.trim()
      ? validateBackchannelLogoutUri(input.backchannelLogoutUri)
      : undefined;
    const scopes = validateScopes(input.scopes, DEFAULT_CLIENT_SCOPES);
    const links = { homepageUrl: validatePublicUrl(input.homepageUrl), privacyPolicyUrl: validatePublicUrl(input.privacyPolicyUrl) };
    const ipRate = await consumeRateLimit(request, "client-application-ip", "all", 10, 24 * 60 * 60_000);
    if (!ipRate.allowed) throw new HttpError(429, "Has alcanzado el límite de solicitudes desde esta conexión. Prueba mañana.");
    const rate = await consumeRateLimit(request, "client-application", contactEmail, 3, 24 * 60 * 60_000);
    if (!rate.allowed) throw new HttpError(429, "Has alcanzado el límite de solicitudes. Prueba mañana.");
    const { collections } = await getStore();
    await collections.applications.insertOne({
      _id: randomUUID(), name, contactEmail, description, clientType: type, redirectUris, postLogoutRedirectUris,
      ...(backchannelLogoutUri ? { backchannelLogoutUri } : {}),
      scopes, ...Object.fromEntries(Object.entries(links).filter(([, value]) => value)),
      // A signed-in applicant can follow the request and manage the credentials from the account.
      ...(session.user ? { ownerId: session.user._id } : {}),
      status: "PENDING", submittedAt: new Date(), reviewedAt: null,
    });
    return json({ message: "Solicitud recibida. Revisaremos el dominio y las URL de retorno antes de activarla." }, 202);
  }

  if (path === "/api/health" && method === "GET") {
    try {
      const { db } = await getStore();
      await db.command({ ping: 1 });
      return json({ status: "ok", service: "karmancos-identity", database: "reachable" });
    } catch {
      return json({ status: "unavailable", service: "karmancos-identity", database: "unavailable" }, 503);
    }
  }

  return null;
}

/** One way of answering with a stored image: same caching, same headers, nothing sniffable. */
function image(request: Request, bytes: Buffer, contentType: string, version: number): Response {
  const etag = `"${version}"`;
  const cache = {
    "Cache-Control": "public, max-age=300",
    "Access-Control-Allow-Origin": "*",
    "Cross-Origin-Resource-Policy": "cross-origin",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
  };
  const incomingTag = request.headers.get("if-none-match");
  if (incomingTag === etag || incomingTag === `W/${etag}`) return empty(304, cache);
  const body = new Uint8Array(bytes.length);
  body.set(bytes);
  return new Response(body.buffer, { status: 200, headers: { ...cache, "Content-Type": contentType } });
}

function validateApplicationUris(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.length > 10) throw new HttpError(400, "Añade al menos una URL exacta.");
  const safe: string[] = [];
  for (const item of value) {
    const text = String(item ?? "").trim();
    let url: URL;
    try { url = new URL(text); } catch { throw new HttpError(400, "Las URL deben ser absolutas, HTTPS y sin credenciales ni fragmentos."); }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.protocol === "http:";
    if (!url.hostname || url.username || url.password || url.hash || (url.protocol !== "https:" && !local)) {
      throw new HttpError(400, "Las URL deben ser absolutas, HTTPS y sin credenciales ni fragmentos.");
    }
    safe.push(url.href);
  }
  return [...new Set(safe)];
}
