import { getStore } from "./storage";
import { sha256, verifyAccessToken } from "./security";
import { HttpError, type IdentityUser, type OAuthClient } from "./types";

export interface AccessGrant { user: IdentityUser; client: OAuthClient; scopes: string[]; subject: string }

/** A valid signature is not enough: the token must still be listed as active, so revoking it works at once. */
export async function authenticateAccessToken(request: Request): Promise<AccessGrant> {
  const header = request.headers.get("authorization") ?? "";
  const token = /^Bearer /i.test(header) ? header.slice(7).trim() : "";
  if (!token) throw new HttpError(401, "Falta el token de acceso.", "invalid_token");
  let subject: string;
  try {
    const { payload } = await verifyAccessToken(token);
    if (!payload.sub) throw new Error("missing subject");
    subject = payload.sub;
  } catch { throw new HttpError(401, "El token de acceso no es válido.", "invalid_token"); }
  const { collections } = await getStore();
  const record = await collections.authorizations.findOne({ _id: sha256(token), kind: "access_token", expiresAt: { $gt: new Date() } });
  if (!record) throw new HttpError(401, "El token de acceso ha caducado.", "invalid_token");
  const [user, client] = await Promise.all([
    collections.users.findOne({ _id: String(record.userId), active: true }, { projection: { profilePicture: 0 } }),
    collections.clients.findOne({ clientId: String(record.clientId), disabled: { $ne: true } }),
  ]);
  if (!user || !client) throw new HttpError(401, "El token de acceso ya no está activo.", "invalid_token");
  return { user, client, scopes: record.scopes ?? [], subject };
}

export function corsHeaders(origin: string | null, client: OAuthClient): Headers {
  const headers = new Headers({ Vary: "Origin" });
  if (origin && (client.allowedOrigins ?? []).includes(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}
