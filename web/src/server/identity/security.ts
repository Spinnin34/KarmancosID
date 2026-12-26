import { preserved, reference, subjectSector } from "./continuity";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { compactVerify, importPKCS8, importSPKI, SignJWT, jwtVerify, calculateJwkThumbprint } from "jose";
import { identityClaims } from "./claims";
import { passwordProblem } from "./password-policy";
import { HttpError, type IdentityUser, type OAuthClient } from "./types";

/** Many libraries end their own session when these tokens expire, so minutes here meant people signed out every few minutes. */
export const TOKEN_LIFETIME_SECONDS = 60 * 60;

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export const normalizeEmail = (value: string) => value.trim().toLowerCase();
export const normalizeIdentifier = (value: string) => value.trim().toLowerCase();
export const sessionReference = (sid: string) => sha256(`karmancos-session-reference\0${sid}`);

export function emailRegex(value: string): boolean {
  return value.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function validateIdentity(input: Record<string, unknown>, includePassword = true): string | null {
  const username = String(input.username ?? "").trim();
  const firstName = String(input.firstName ?? "").trim();
  const lastName = String(input.lastName ?? "").trim();
  const secondLastName = String(input.secondLastName ?? "").trim();
  const email = String(input.email ?? "").trim();
  const password = String(input.password ?? "");
  if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) return "El usuario debe tener entre 3 y 32 caracteres válidos.";
  if (!firstName || firstName.length > 80) return "Escribe un nombre de hasta 80 caracteres.";
  if (!lastName || lastName.length > 80) return "Escribe un primer apellido de hasta 80 caracteres.";
  if (secondLastName.length > 80) return "El segundo apellido debe tener 80 caracteres o menos.";
  if (!emailRegex(email)) return "Escribe un correo electrónico válido.";
  if (includePassword) return passwordProblem(password, { username, email });
  return null;
}

export function validateRedirectUris(values: unknown): string[] {
  if (!Array.isArray(values) || values.length < 1 || values.length > 10) {
    throw new HttpError(400, "Añade al menos una URL exacta.");
  }
  return normalizeUnique(values.map((item) => {
    const text = String(item ?? "").trim();
    let url: URL;
    try { url = new URL(text); } catch { throw new HttpError(400, "Cada URL de retorno debe ser HTTPS; HTTP solo se permite en localhost durante desarrollo."); }
    const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (!url.hostname || url.username || url.password || url.hash || text.includes("*") || text.includes(",") || (url.protocol !== "https:" && !localHttp)) {
      throw new HttpError(400, "Cada URL de retorno debe ser HTTPS; HTTP solo se permite en localhost durante desarrollo.");
    }
    return url.href;
  }));
}

export function validateBackchannelLogoutUri(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new HttpError(400, "Añade una URL HTTPS para el cierre de sesión.");
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new HttpError(400, "La URL de cierre de sesión debe ser HTTPS y pública."); }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const localHostname = hostname === "localhost"
    || hostname.endsWith(".localhost")
    || hostname.endsWith(".local")
    || hostname.endsWith(".internal")
    || hostname.endsWith(".home.arpa");
  if (url.protocol !== "https:" || !hostname.includes(".") || isIP(hostname) !== 0 || localHostname
    || url.username || url.password || url.hash) {
    throw new HttpError(400, "La URL de cierre de sesión debe ser HTTPS y pública.");
  }
  url.hostname = hostname;
  return url.href;
}

export function validateOrigins(values: unknown): string[] {
  if (values == null) return [];
  if (!Array.isArray(values) || values.length > 10) throw new HttpError(400, "Revisa los orígenes autorizados.");
  return normalizeUnique(values.map((item) => {
    let url: URL;
    try { url = new URL(String(item ?? "").trim()); } catch { throw new HttpError(400, "Cada origen autorizado debe ser HTTPS y no contener ruta, consulta ni fragmento."); }
    const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (!url.hostname || url.username || url.password || url.search || url.hash || url.pathname !== "/" || (url.protocol !== "https:" && !localHttp)) {
      throw new HttpError(400, "Cada origen autorizado debe ser HTTPS y no contener ruta, consulta ni fragmento.");
    }
    return url.origin;
  }));
}

/** Public pages shown on the consent screen. Empty means "not provided". */
export function validatePublicUrl(value: unknown): string | undefined {
  if (value == null || value === "") return undefined;
  try {
    const url = new URL(String(value).trim());
    if (url.protocol !== "https:" || url.username || url.password || url.href.length > 500) throw new Error("unsupported");
    return url.href;
  } catch { throw new HttpError(400, "Las páginas públicas del sitio deben empezar por https://."); }
}

function normalizeUnique(values: string[]): string[] {
  return [...new Set(values)];
}

export function safeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/cuenta";
  try {
    const url = new URL(value, "https://karmancos.invalid");
    return url.origin === "https://karmancos.invalid" ? url.pathname + url.search + url.hash : "/cuenta";
  } catch { return "/cuenta"; }
}

export function secureEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

let privateKeyPromise: ReturnType<typeof importPKCS8> | undefined;
let publicKeyPromise: ReturnType<typeof importSPKI> | undefined;
let publicJwkPromise: Promise<{ kty: string; n: string; e: string; use: string; alg: string; kid: string }> | undefined;

function getPrivateKey() {
  if (!privateKeyPromise) {
    const pem = decodePem(process.env.KARMANCOS_PRIVATE_KEY_PEM_B64, "KARMANCOS_PRIVATE_KEY_PEM_B64");
    privateKeyPromise = importPKCS8(pem, "RS256");
  }
  return privateKeyPromise;
}

function getPublicKey() {
  if (!publicKeyPromise) {
    const pem = decodePem(process.env.KARMANCOS_PUBLIC_KEY_PEM_B64, "KARMANCOS_PUBLIC_KEY_PEM_B64");
    publicKeyPromise = importSPKI(pem, "RS256");
  }
  return publicKeyPromise;
}

function decodePem(value: string | undefined, name: string): string {
  if (!value) throw new Error(`Required signing key is missing: ${name}`);
  const decoded = Buffer.from(value.trim(), "base64").toString("utf8");
  if (!decoded.includes("-----BEGIN") || !decoded.includes("-----END")) throw new Error(`Invalid signing key format: ${name}`);
  return decoded;
}

export async function signingJwks() {
  if (!publicJwkPromise) {
    publicJwkPromise = (async () => {
      const key = await getPublicKey();
      const jwk = await (await import("jose")).exportJWK(key) as { kty: string; n: string; e: string };
      const kid = await calculateJwkThumbprint(jwk, "sha256");
      return { kty: jwk.kty, n: jwk.n, e: jwk.e, use: "sig", alg: "RS256", kid };
    })();
  }
  return publicJwkPromise;
}

export async function signAccessToken(user: IdentityUser, client: OAuthClient, scopes: string[], now = new Date()) {
  const issuer = getIssuer();
  const subject = await pairwiseSubject(user, client);
  const jwk = await signingJwks();
  const key = await getPrivateKey();
  return new SignJWT({ scope: scopes.join(" "), client_id: client.clientId, email: scopes.includes("email") ? user.email : undefined })
    .setProtectedHeader({ alg: "RS256", kid: jwk.kid, typ: "at+jwt" })
    .setIssuer(issuer)
    .setSubject(subject)
    .setAudience(client.clientId)
    .setIssuedAt(Math.floor(now.getTime() / 1000))
    .setExpirationTime(Math.floor(now.getTime() / 1000) + TOKEN_LIFETIME_SECONDS)
    .setJti(randomToken(16))
    .sign(key);
}

export interface AuthenticationEvent { time?: Date; methods?: string[]; sessionPublicId?: string }

export async function signIdToken(
  user: IdentityUser, client: OAuthClient, scopes: string[], nonce?: string, authentication?: AuthenticationEvent, now = new Date(),
) {
  const jwk = await signingJwks();
  const key = await getPrivateKey();
  const timestamp = Math.floor(now.getTime() / 1000);
  const claims: Record<string, unknown> = {
    // When the person proved who they are, not when this token was issued: apps rely on it for sensitive steps.
    auth_time: Math.floor((authentication?.time ?? now).getTime() / 1000),
    ...(authentication?.methods?.length ? { amr: authentication.methods } : {}),
    ...(authentication?.sessionPublicId ? { sid: authentication.sessionPublicId } : {}),
    ...(nonce ? { nonce } : {}),
    ...identityClaims(user, client, scopes, getIssuer()),
  };
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: jwk.kid, typ: "JWT" })
    .setIssuer(getIssuer())
    .setSubject(await pairwiseSubject(user, client))
    .setAudience(client.clientId)
    .setIssuedAt(timestamp)
    .setExpirationTime(timestamp + TOKEN_LIFETIME_SECONDS)
    .sign(key);
}

/** With `sessionPublicId` only that device signed out; without it, every session of the person must end. */
export async function signBackchannelLogoutToken(user: IdentityUser, client: OAuthClient, sessionPublicId?: string, now = new Date()) {
  const jwk = await signingJwks();
  const key = await getPrivateKey();
  const timestamp = Math.floor(now.getTime() / 1000);
  return new SignJWT({
    sub: await pairwiseSubject(user, client),
    ...(sessionPublicId ? { sid: sessionPublicId } : {}),
    events: { "http://schemas.openid.net/event/backchannel-logout": {} },
  })
    .setProtectedHeader({ alg: "RS256", kid: jwk.kid, typ: "logout+jwt" })
    .setIssuer(getIssuer())
    .setAudience(client.clientId)
    .setIssuedAt(timestamp)
    .setExpirationTime(timestamp + 120)
    .setJti(randomToken(16))
    .sign(key);
}

export async function verifyAccessToken(token: string) {
  return jwtVerify(token, await getPublicKey(), { issuer: getIssuer(), algorithms: ["RS256"] });
}

export async function verifyIdTokenHint(token: string, clientId: string) {
  const verified = await compactVerify(token, await getPublicKey(), { algorithms: ["RS256"] });
  const payload = JSON.parse(Buffer.from(verified.payload).toString("utf8")) as Record<string, unknown>;
  const now = Math.floor(Date.now() / 1000);
  const audiences = typeof payload.aud === "string" ? [payload.aud]
    : Array.isArray(payload.aud) ? payload.aud.filter((value): value is string => typeof value === "string")
      : [];
  if (verified.protectedHeader.typ !== "JWT" || payload.iss !== getIssuer() || !audiences.includes(clientId)
    || typeof payload.sub !== "string" || typeof payload.auth_time !== "number"
    || typeof payload.iat !== "number" || typeof payload.exp !== "number"
    || payload.iat > now + 60 || payload.exp < payload.iat
    || (typeof payload.nbf === "number" && payload.nbf > now + 60)) {
    throw new Error("Invalid ID Token hint.");
  }
  return payload;
}

export function getIssuer(): string {
  const issuer = process.env.KARMANCOS_ISSUER ?? process.env.PUBLIC_IDENTITY_ISSUER;
  if (!issuer) throw new Error("Identity issuer is not configured.");
  const url = new URL(issuer);
  if (url.protocol !== "https:" && url.hostname !== "localhost") throw new Error("Identity issuer must use HTTPS.");
  return url.origin;
}

export async function pairwiseSubject(user: IdentityUser, client: OAuthClient) {
  const secret = process.env.KARMANCOS_SUBJECT_HMAC_SECRET;
  if (!secret || secret.length < 32) throw new Error("Identity subject signing secret is missing or too short.");
  const sector = subjectSector(client);
  const original = await preserved(reference("subject", user._id, sector));
  if (original) return original;
  return createHmac("sha256", secret).update(`${sector}\0${user._id}`).digest("base64url");
}
